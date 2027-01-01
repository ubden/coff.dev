import { func, script } from '../native.ts';
import type { Runner } from '../runner.ts';

/** What the library does without a word. */
const WORDS = {
  again: { tr: "Bu cihaza bağlanma denemesi başarısız olmuştu. aioble aynı nesnede connect() yeniden çağrılınca denemeden eski, kopuk bağlantıyı verir. Cihazı yeniden ara ya da yeni bir aioble.Device(tip, adres) yap.", en: 'The try to connect to this device had failed. When connect() is called again on the same object, aioble gives back the old broken connection without trying. Search for the device again, or make a new aioble.Device(type, address).' },
  loop: { tr: 'services() ya da characteristics() döngüsünden break ile çıkıldı. aioble bu döngünün sonuna kadar gitmesini ister: aradığını bir değişkende tut, döngüyü bitir.', en: 'A loop over services() or characteristics() was left with break. aioble needs that loop to run to its end: keep what you were looking for in a variable and let the loop finish.' },
  written: { tr: 'written() yazılamayan bir özellikte hemen None döndürür, yani beklemez. Characteristic(...) içine write=True ekle.', en: 'written() gives None at once for a characteristic that cannot be written, so it does not wait. Add write=True to Characteristic(...).' },
  l2cap: { tr: 'L2CAP kanalları burada yok, Pico W ve ESP32 için hazır MicroPython sürümlerinde de yok. Büyük veriyi notify ile parça parça gönder.', en: 'L2CAP channels are not here, and the ready made MicroPython for the Pico W and the ESP32 does not have them either. Send large data in pieces with notify.' },
};

/** aioble: Bluetooth LE for programs with asyncio. As on a real board it is a program in Python on top of the module bluetooth. */
script('aioble', `
import asyncio
import bluetooth
import struct

ADDR_PUBLIC = 0
ADDR_RANDOM = 1

_READ = 0x02
_WRITE_NO_RESPONSE = 0x04
_WRITE = 0x08
_NOTIFY = 0x10
_INDICATE = 0x20

_ble = bluetooth.BLE()
_connections = {}
_known = {}
_scanner = None
_calling = {}
_caller = None


class GattError(Exception):
    def __init__(self, status):
        super().__init__(status)
        self._status = status


class DeviceDisconnectedError(Exception):
    pass


def log_error(*args):
    print("[aioble] E:", *args)


# The library only prints errors until its log_level is raised.
def log_warn(*args):
    pass


def log_info(*args):
    pass


def ensure_active():
    if not _ble.active():
        _ble.active(True)


def config(*args, **kwargs):
    ensure_active()
    return _ble.config(*args, **kwargs)


def stop():
    _ble.active(False)
    for c in list(_connections.values()):
        c._gone()


class _Wait:
    # One thing that somebody waits for. It ends when the answer is there, or when the connection is gone.
    def __init__(self, connection=None):
        self.flag = asyncio.ThreadSafeFlag()
        self.connection = connection
        self.status = None
        self.items = []
        self.lost = False
        if connection:
            connection._waits.append(self)

    def done(self, status=0):
        self.status = status
        self.flag.set()

    async def get(self, timeout_ms):
        try:
            await asyncio.wait_for_ms(self.flag.wait(), timeout_ms)
        finally:
            if self.connection and self in self.connection._waits:
                self.connection._waits.remove(self)
        if self.lost:
            raise DeviceDisconnectedError
        return self.status


class DeviceTimeout:
    # The block under "with connection.timeout(ms)" ends when the time is up or the connection is gone.
    def __init__(self, connection, timeout_ms):
        self._wait = _Wait(connection) if connection else None
        self._ms = timeout_ms
        self._task = None
        self._late = False

    async def _watch(self, task):
        if self._wait:
            try:
                await self._wait.get(self._ms)
            except DeviceDisconnectedError:
                pass
            except asyncio.TimeoutError:
                self._late = True
        else:
            await asyncio.sleep_ms(self._ms)
            self._late = True
        self._task = None
        task.cancel()

    def __enter__(self):
        if self._wait or self._ms is not None:
            self._task = asyncio.create_task(self._watch(asyncio.current_task()))

    def __exit__(self, kind, value, trace):
        if self._task:
            self._task.cancel()
        if kind is asyncio.CancelledError:
            if self._late:
                raise asyncio.TimeoutError
            if self._wait and self._wait.lost:
                raise DeviceDisconnectedError


class Device:
    def __init__(self, addr_type, addr):
        self.addr_type = addr_type
        self.addr = bytes(int(x, 16) for x in addr.split(":")) if isinstance(addr, str) else bytes(addr)
        self._connection = None

    def __eq__(self, other):
        return self.addr_type == other.addr_type and self.addr == other.addr

    def __hash__(self):
        return hash((self.addr_type, self.addr))

    def __str__(self):
        return "Device({}, {}{})".format("ADDR_PUBLIC" if self.addr_type == ADDR_PUBLIC else "ADDR_RANDOM", self.addr_hex(), ", CONNECTED" if self._connection else "")

    def addr_hex(self):
        return ":".join("{:02x}".format(b) for b in self.addr)

    async def connect(self, timeout_ms=10000, scan_duration_ms=None, min_conn_interval_us=None, max_conn_interval_us=None):
        global _caller
        if self._connection:
            # As in the library: what is left of a try that failed is given back as well.
            if not self._connection.is_connected():
                _note("again")
            return self._connection
        connection = DeviceConnection(self, None)
        ensure_active()
        if _scanner:
            await _scanner.cancel()
        _caller = w = _Wait()
        w.connection_ = connection
        try:
            # Without scan_duration_ms the ESP32 looks for 2 seconds, however long timeout_ms is.
            _ble.gap_connect(self.addr_type, self.addr, scan_duration_ms, min_conn_interval_us, max_conn_interval_us)
            await w.get(timeout_ms)
        finally:
            _caller = None
        return connection


class DeviceConnection:
    def __init__(self, device, conn_handle):
        self.device = device
        self._conn_handle = conn_handle
        self.mtu = None
        self._waits = []
        self._ended = []
        self._heard = {}
        self.encrypted = False
        self.authenticated = False
        self.bonded = False
        self.key_size = False
        self._discover = None
        device._connection = self
        if conn_handle is not None:
            _connections[conn_handle] = self

    def _gone(self):
        _connections.pop(self._conn_handle, None)
        self._conn_handle = None
        self.device._connection = None
        for w in self._waits:
            w.lost = True
            w.flag.set()
        self._waits = []
        for w in self._ended:
            w.flag.set()
        self._ended = []

    def is_connected(self):
        return self._conn_handle is not None

    def timeout(self, timeout_ms):
        return DeviceTimeout(self, timeout_ms)

    async def disconnected(self, timeout_ms=None, disconnect=False):
        if not self.is_connected():
            return
        w = _Wait()
        self._ended.append(w)
        if disconnect:
            _ble.gap_disconnect(self._conn_handle)
        await w.get(timeout_ms)

    async def disconnect(self, timeout_ms=2000):
        await self.disconnected(timeout_ms, True)

    async def exchange_mtu(self, mtu=None, timeout_ms=1000):
        if not self.is_connected():
            raise ValueError("Not connected")
        if mtu:
            _ble.config(mtu=mtu)
        self._mtu_wait = w = _Wait(self)
        _ble.gattc_exchange_mtu(self._conn_handle)
        await w.get(timeout_ms)
        return self.mtu

    async def pair(self, bond=True, le_secure=True, mitm=False, io=3, timeout_ms=20000):
        _ble.gap_pair(self._conn_handle)

    async def l2cap_accept(self, psm, mtu, timeout_ms=None):
        _note("l2cap")
        raise NotImplementedError("l2cap")

    async def l2cap_connect(self, psm, mtu, timeout_ms=1000):
        _note("l2cap")
        raise NotImplementedError("l2cap")

    async def service(self, uuid, timeout_ms=2000):
        found = None
        async for s in self.services(uuid, timeout_ms):
            if not found and s.uuid == uuid:
                found = s
        return found

    def services(self, uuid=None, timeout_ms=2000):
        def ask():
            if uuid is None:
                _ble.gattc_discover_services(self._conn_handle)
            else:
                _ble.gattc_discover_services(self._conn_handle, uuid)
        return _Found(self, ask, timeout_ms, lambda data: ClientService(self, data[0], data[1], bluetooth.UUID(data[2])))

    async def __aenter__(self):
        return self

    async def __aexit__(self, kind, value, trace):
        await self.disconnect()


class _Found:
    # Goes through what the other side offers. Only one question at a time.
    def __init__(self, connection, ask, timeout_ms, make):
        self._connection = connection
        self._ask = ask
        self._ms = timeout_ms
        self._make = make
        self._list = None

    def __aiter__(self):
        return self

    async def __anext__(self):
        c = self._connection
        if self._list is None:
            # Somebody left the loop before its end. The library stays in that question for ever.
            if c._discover:
                _note("loop")
                raise ValueError("Discovery in progress")
            c._discover = self
            c._finding = w = _Wait(c)
            w.make = self._make
            self._ask()
            await w.get(self._ms)
            self._list = w.items
        if self._list:
            return self._list.pop(0)
        c._discover = None
        raise StopAsyncIteration


# ---- calling out

def _pack(adv_data, resp_data, kind, data):
    # The library counts the letters of a name, not its bytes, and leaves the last of the 31 bytes free.
    piece = bytes((len(data) + 1, kind)) + data
    if len(adv_data) + len(piece) < 31:
        adv_data.extend(piece)
    elif len(resp_data) + len(piece) < 31:
        resp_data.extend(piece)
    else:
        raise ValueError("Advertising payload too long")


async def advertise(interval_us, adv_data=None, resp_data=None, connectable=True, limited_disc=False, br_edr=False, name=None, services=None, appearance=0, manufacturer=None, timeout_ms=None):
    ensure_active()
    if not adv_data and not resp_data:
        adv_data = bytearray()
        resp_data = bytearray()
        _pack(adv_data, resp_data, 0x01, bytes(((0x01 if limited_disc else 0x02) + (0x18 if br_edr else 0x04),)))
        for size, kind in ((2, 0x03), (4, 0x05), (16, 0x07)):
            uuids = b"".join([b for b in [bytes(uuid) for uuid in services or ()] if len(b) == size])
            if uuids:
                _pack(adv_data, resp_data, kind, uuids)
        if name:
            _pack(adv_data, resp_data, 0x09, name)
        if appearance:
            _pack(adv_data, resp_data, 0x19, struct.pack("<H", appearance))
        if manufacturer:
            _pack(adv_data, resp_data, 0xFF, struct.pack("<H", manufacturer[0]) + manufacturer[1])
    w = _Wait()
    w.connection_ = None
    _calling["wait"] = w
    _ble.gap_advertise(interval_us, adv_data, resp_data=resp_data, connectable=connectable)
    try:
        await w.get(timeout_ms)
        return w.connection_
    except asyncio.CancelledError:
        # The library keeps this to itself and gives None.
        _ble.gap_advertise(None)
    except asyncio.TimeoutError:
        _ble.gap_advertise(None)
        raise
    finally:
        if _calling.get("wait") is w:
            _calling.pop("wait")


# ---- listening

class ScanResult:
    def __init__(self, device):
        self.device = device
        self.adv_data = None
        self.resp_data = None
        self.rssi = None
        self.connectable = False

    def _update(self, adv_type, rssi, data):
        changed = rssi != self.rssi
        self.rssi = rssi
        if adv_type == 4:
            if data and data != self.resp_data:
                self.resp_data = data
                changed = True
        elif data != self.adv_data:
            self.adv_data = data
            if adv_type == 2:
                # Whoever answers without being open for a connection counts only once the answer is there.
                changed = changed or bool(self.resp_data)
            else:
                self.connectable = adv_type == 0
                changed = True
        return changed

    def __str__(self):
        return "Scan result: {} {}".format(self.device, self.rssi)

    def _pieces(self, *kinds):
        for data in (self.adv_data, self.resp_data):
            i = 0
            while data and i + 1 < len(data):
                n = data[i]
                if n and data[i + 1] in kinds:
                    yield data[i + 1], data[i + 2:i + 1 + n]
                i += n + 1

    def name(self):
        for _, b in self._pieces(0x09, 0x08):
            return str(b, "utf-8") if b else ""

    def services(self):
        for kind, b in self._pieces(2, 3, 4, 5, 6, 7):
            size = 2 if kind < 4 else 4 if kind < 6 else 16
            for i in range(0, len(b), size):
                yield bluetooth.UUID(b[i:i + size])

    def manufacturer(self, filter=None):
        for _, b in self._pieces(0xFF):
            if len(b) >= 2:
                number = struct.unpack("<H", b[:2])[0]
                if filter is None or filter == number:
                    yield number, b[2:]


class scan:
    def __init__(self, duration_ms, interval_us=None, window_us=None, active=False):
        self._ms = duration_ms
        self._how = (interval_us or 1280000, window_us or 11250, active)
        self._flag = asyncio.ThreadSafeFlag()
        self._over = False
        self._all = {}
        self._new = []

    async def __aenter__(self):
        global _scanner
        ensure_active()
        if _scanner:
            await _scanner.cancel()
        _scanner = self
        _ble.gap_scan(self._ms, *self._how)
        return self

    async def __aexit__(self, kind, value, trace):
        await self.cancel()

    def __aiter__(self):
        if _scanner is not self:
            raise ValueError("Not scanning. Use: async with aioble.scan(...) as scanner")
        return self

    async def __anext__(self):
        # Somebody connected or searched again in the meantime.
        while _scanner is self:
            while self._new:
                # The library takes the newest one first.
                kind, addr, adv_type, rssi, data = self._new.pop()
                key = (kind, addr)
                if key not in self._all:
                    self._all[key] = ScanResult(Device(kind, addr))
                if self._all[key]._update(adv_type, rssi, data):
                    return self._all[key]
            if self._over:
                break
            await self._flag.wait()
        raise StopAsyncIteration

    def _heard(self, item):
        self._new.append(item)
        self._flag.set()

    async def cancel(self):
        global _scanner
        if _scanner is self:
            _scanner = None
            if not self._over:
                self._over = True
                _ble.gap_scan(None)
        self._flag.set()


# ---- what another device offers

class ClientService:
    def __init__(self, connection, start, end, uuid):
        self.connection = connection
        self._start = start
        self._end = end
        self.uuid = uuid

    def __str__(self):
        return "Service: {} {} {}".format(self._start, self._end, self.uuid)

    async def characteristic(self, uuid, timeout_ms=2000):
        found = None
        async for c in self.characteristics(uuid, timeout_ms):
            if not found and c.uuid == uuid:
                found = c
        return found

    def characteristics(self, uuid=None, timeout_ms=2000):
        def ask():
            if uuid is None:
                _ble.gattc_discover_characteristics(self.connection._conn_handle, self._start, self._end)
            else:
                _ble.gattc_discover_characteristics(self.connection._conn_handle, self._start, self._end, uuid)
        return _Found(self.connection, ask, timeout_ms, lambda data: ClientCharacteristic(self, data[0], data[1], data[2], bluetooth.UUID(data[3])))


class _Remote:
    def _connection(self):
        return self.service.connection

    def _check(self, flag):
        if not (self.properties & flag):
            raise ValueError("Unsupported")

    async def read(self, timeout_ms=1000):
        self._check(_READ)
        c = self._connection()
        self._listen()
        c._reading = (self._value_handle, w := _Wait(c))
        _ble.gattc_read(c._conn_handle, self._value_handle)
        status = await w.get(timeout_ms)
        if status:
            raise GattError(status)
        return w.items[0] if w.items else None

    # What comes for a value goes to the one that used it last.
    def _listen(self):
        self._connection()._heard[self._value_handle] = self

    async def write(self, data, response=None, timeout_ms=1000):
        self._check(_WRITE | _WRITE_NO_RESPONSE)
        c = self._connection()
        if response is None:
            response = bool(self.properties & _WRITE) and not (self.properties & _WRITE_NO_RESPONSE)
        if not response:
            _ble.gattc_write(c._conn_handle, self._value_handle, data, 0)
            return
        self._listen()
        c._writing = (self._value_handle, w := _Wait(c))
        _ble.gattc_write(c._conn_handle, self._value_handle, data, 1)
        status = await w.get(timeout_ms)
        if status:
            raise GattError(status)


class ClientCharacteristic(_Remote):
    def __init__(self, service, end, value_handle, properties, uuid):
        self.service = service
        self.connection = service.connection
        self._end = end
        self._value_handle = value_handle
        self.properties = properties
        self.uuid = uuid
        self._notified = []
        self._indicated = []
        self._heard = None

    def __str__(self):
        return "Characteristic: {} {} {} {}".format(self._end, self._value_handle, self.properties, self.uuid)

    async def _hear(self, queue, timeout_ms):
        # Only from now on does something that comes reach this characteristic.
        self._listen()
        while not queue:
            self._heard = w = _Wait(self.connection)
            await w.get(timeout_ms)
        return queue.pop(0)

    async def notified(self, timeout_ms=None):
        self._check(_NOTIFY)
        return await self._hear(self._notified, timeout_ms)

    async def indicated(self, timeout_ms=None):
        self._check(_INDICATE)
        return await self._hear(self._indicated, timeout_ms)

    async def descriptor(self, uuid, timeout_ms=2000):
        found = None
        async for d in self.descriptors(timeout_ms):
            if not found and d.uuid == uuid:
                found = d
        return found

    def descriptors(self, timeout_ms=2000):
        def ask():
            _ble.gattc_discover_descriptors(self.connection._conn_handle, self._value_handle, self._end)
        return _Found(self.connection, ask, timeout_ms, lambda data: ClientDescriptor(self, data[0], bluetooth.UUID(data[1])))

    async def subscribe(self, notify=True, indicate=False):
        self._listen()
        cccd = await self.descriptor(bluetooth.UUID(0x2902))
        if not cccd:
            raise ValueError("CCCD not found")
        await cccd.write(struct.pack("<H", (1 if notify else 0) + (2 if indicate else 0)), True)


class ClientDescriptor(_Remote):
    def __init__(self, characteristic, dsc_handle, uuid):
        self.characteristic = characteristic
        self.service = characteristic.service
        self._value_handle = dsc_handle
        self.uuid = uuid
        self.properties = _READ | _WRITE

    def __str__(self):
        return "Descriptor: {} {} {}".format(self._value_handle, self.properties, self.uuid)


# ---- what this board offers

class Service:
    def __init__(self, uuid):
        self.uuid = uuid
        self.characteristics = []

    def _tuple(self):
        return (self.uuid, tuple(c._tuple() for c in self.characteristics))


class _Own:
    def _begin(self, uuid, flags, initial):
        self.uuid = uuid
        self.flags = flags
        self._value_handle = None
        self._initial = initial
        self._writes = []
        self._writer = None

    def _register(self, value_handle):
        self._value_handle = value_handle
        _known[value_handle] = self
        if self._initial is not None:
            self.write(self._initial)
            self._initial = None

    def read(self):
        if self._value_handle is None:
            return self._initial or b""
        return _ble.gatts_read(self._value_handle)

    def write(self, data, send_update=False):
        if self._value_handle is None:
            self._initial = data
        elif send_update:
            _ble.gatts_write(self._value_handle, data, True)
        else:
            _ble.gatts_write(self._value_handle, data)

    async def written(self, timeout_ms=None):
        if not (self.flags & (_WRITE | _WRITE_NO_RESPONSE)):
            # The library gives None at once, so a loop around it never waits.
            _note("written")
            return
        while not self._writes:
            self._writer = w = _Wait()
            await w.get(timeout_ms)
        return self._writes.pop(0)

    def on_read(self, connection):
        return 0

    def _wrote(self, connection):
        if self._capture:
            # It keeps the last ten.
            self._writes = self._writes[-9:] + [(connection, self.read())]
        else:
            self._writes = [connection]
        if self._writer:
            self._writer.flag.set()


class Characteristic(_Own):
    def __init__(self, service, uuid, read=False, write=False, write_no_response=False, notify=False, indicate=False, initial=None, capture=False):
        service.characteristics.append(self)
        self.descriptors = []
        flags = (_READ if read else 0) | (_NOTIFY if notify else 0) | (_INDICATE if indicate else 0)
        flags |= (_WRITE if write else 0) | (_WRITE_NO_RESPONSE if write_no_response else 0)
        self._capture = capture
        self._confirms = {}
        self._begin(uuid, flags, initial)

    def _tuple(self):
        if self.descriptors:
            return (self.uuid, self.flags, tuple(d._tuple() for d in self.descriptors))
        return (self.uuid, self.flags)

    def notify(self, connection, data=None):
        if not (self.flags & _NOTIFY):
            raise ValueError("Not supported")
        _ble.gatts_notify(connection._conn_handle, self._value_handle, data)

    async def indicate(self, connection, data=None, timeout_ms=1000):
        if not (self.flags & _INDICATE):
            raise ValueError("Not supported")
        if connection._conn_handle in self._confirms:
            raise ValueError("In progress")
        if not connection.is_connected():
            raise ValueError("Not connected")
        handle = connection._conn_handle
        w = _Wait(connection)
        self._confirms[handle] = w
        try:
            _ble.gatts_indicate(handle, self._value_handle, data)
            status = await w.get(timeout_ms)
            if status:
                raise GattError(status)
        finally:
            self._confirms.pop(handle, None)


class BufferedCharacteristic(Characteristic):
    def __init__(self, *args, max_len=20, append=False, **kwargs):
        super().__init__(*args, **kwargs)
        self._max_len = max_len
        self._append = append

    def _register(self, value_handle):
        super()._register(value_handle)
        _ble.gatts_set_buffer(value_handle, self._max_len, self._append)


class Descriptor(_Own):
    def __init__(self, characteristic, uuid, read=False, write=False, initial=None):
        characteristic.descriptors.append(self)
        self._capture = False
        self._begin(uuid, (_READ if read else 0) | (_WRITE if write else 0), initial)

    def _tuple(self):
        return (self.uuid, self.flags)


def register_services(*services):
    ensure_active()
    _known.clear()
    handles = _ble.gatts_register_services(tuple(s._tuple() for s in services))
    for i, s in enumerate(services):
        n = 0
        for c in s.characteristics:
            c._register(handles[i][n])
            n += 1
            for d in c.descriptors:
                d._register(handles[i][n])
                n += 1


# ---- what the radio says

def _irq(event, data):
    if event == 1:
        conn_handle, addr_type, addr = data
        connection = DeviceConnection(Device(addr_type, bytes(addr)), conn_handle)
        w = _calling.get("wait")
        if w:
            w.connection_ = connection
            w.done()
    elif event == 2 or event == 8:
        connection = _connections.get(data[0])
        if connection:
            connection._gone()
    elif event == 3:
        own = _known.get(data[1])
        connection = _connections.get(data[0])
        if own and connection:
            own._wrote(connection)
    elif event == 5:
        if _scanner:
            _scanner._heard((data[0], bytes(data[1]), data[2], data[3], bytes(data[4])))
    elif event == 6:
        if _scanner:
            _scanner._over = True
            _scanner._flag.set()
    elif event == 7:
        if _caller:
            _caller.connection_._conn_handle = data[0]
            _connections[data[0]] = _caller.connection_
            _caller.done()
    elif event == 21:
        connection = _connections.get(data[0])
        if connection:
            connection.mtu = data[1]
            w = getattr(connection, "_mtu_wait", None)
            if w:
                w.done()
    else:
        connection = _connections.get(data[0])
        if not connection:
            return
        if event in (9, 11, 13):
            w = connection._finding
            w.items.append(w.make(data[1:]))
        elif event in (10, 12, 14):
            connection._finding.done(data[1])
        elif event == 15:
            if data[1] == connection._reading[0]:
                connection._reading[1].items.append(bytes(data[2]))
        elif event == 16:
            if data[1] == connection._reading[0]:
                connection._reading[1].done(data[2])
        elif event == 17:
            if data[1] == connection._writing[0]:
                connection._writing[1].done(data[2])
        elif event == 18 or event == 19:
            c = connection._heard.get(data[1])
            if c and hasattr(c, "_notified"):
                queue = c._notified if event == 18 else c._indicated
                queue[:] = [bytes(data[2])]
                if c._heard:
                    c._heard.flag.set()
        elif event == 20:
            own = _known.get(data[1])
            if own and data[0] in own._confirms:
                own._confirms[data[0]].done(data[2])


_ble.irq(_irq)
`, ['rp2040', 'esp32', 'esp8266'], {
  _note: func('_note(what)', (m: Runner, what) => {
    const { tr, en } = WORDS[what as keyof typeof WORDS];
    m.world.note(`aioble ${what as string}`, tr, en);
    return null;
  }),
});
