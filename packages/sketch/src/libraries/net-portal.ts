import { takes } from '../core.ts';
import { flashOf } from '../devices/store-files.ts';
import type { LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { HOME_PASSWORD, HOME_NAME } from '../net.ts';
import { readPairs, Reader, unescape_, writeMessage } from '../net-http.ts';
import type { Server, Socket } from '../net-way.ts';
import { chars, clock, hasWifi, hostOf, Ip, poll, tell } from './net-base.ts';
import { begin, openOwn, setMode } from './net-wifi.ts';

/** Answers questions for names, so that every address leads to the board. */
const NAMES: LibClass = {
  make: { '()': () => ({}) },
  methods: {
    'bool start()': (m: Machine) => names(m, '*', Ip.of(hostOf(m).own?.gateway ?? '')),
    'bool start(uint16_t port, text name, IPAddress ip)': (m: Machine, _d: unknown, port: number, name: string, ip: Ip) => {
      if (port !== 53) {
        m.world.note('dns port', `Telefonlar adları 53 numaralı kapıda sorar, ${port} kapısında kimse sormaz: dnsServer.start(53, "*", WiFi.softAPIP()); yaz.`, `Phones ask for names at port 53, nobody asks at port ${port}: write dnsServer.start(53, "*", WiFi.softAPIP());`);
        return 1;
      }
      return names(m, name, ip);
    },
    'void processNextRequest()': (m: Machine) => takes(m, 100, 15),
    'void stop()': (m: Machine) => void (hostOf(m).names = undefined),
    'void setTTL(uint32_t seconds)': () => 0,
    'void setErrorReplyCode(int code)': () => 0,
  },
};
function names(m: Machine, name: string, ip: Ip): number {
  if (!hostOf(m).own) m.world.note('dns alone', 'DNSServer yalnız kartın kendi ağına giren cihazlara cevap verir. Önce WiFi.softAP("ağ adı"); yaz.', 'DNSServer only answers devices in the network of the board itself. Write WiFi.softAP("name"); first.');
  hostOf(m).names = { name: name.toLowerCase().replace(/^www\./, ''), ip: ip.toText() };
  return 1;
}
export const DNS_SERVER: Library = {
  needs: ['IPAddress.h'],
  classes: { DNSServer: NAMES },
  code: 'enum class DNSReplyCode { NoError = 0, FormError = 1, ServerFailure = 2, NonExistentDomain = 3, NotImplemented = 4, Refused = 5, YXDomain = 6, YXRRSet = 7, NXRRSet = 8 };',
  instead: { avr: '' },
};

/** A field that the program adds to the page of the WiFiManager. */
class Field {
  readonly id: string;
  readonly label: string;
  readonly most: number;
  value: string;
  constructor(id: string, label: string, value: string, most: number) {
    [this.id, this.label, this.most] = [id, label, most];
    this.value = value.slice(0, most);
  }
}

const safe = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const utf8 = (text: string): string => String.fromCharCode(...new TextEncoder().encode(text));
const page = (title: string, body: string): string =>
  utf8(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font:16px sans-serif;max-width:340px;margin:24px auto;padding:0 16px}label{display:block;margin:12px 0}input{display:block;width:100%;box-sizing:border-box;padding:8px;font:inherit}button{padding:10px 20px;font:inherit}</style></head><body><h1>${title}</h1>${body}</body></html>`);

/** Seconds that the network of the board stays after the right password, so that the phone still gets its answer. */
const GOODBYE = 1;

/** Opens a network with a page on which people choose the WiFi, unless the board knows one already. */
class Manager {
  private readonly fields: Field[] = [];
  private title = '';
  private server: Server | undefined;
  private talk: { socket: Socket; reader: Reader } | undefined;
  private chosen: { name: string; password: string } | undefined;
  private leaves = Infinity;
  private ends = Infinity;
  blocking = true;
  /** Seconds. */
  timeout = 0;
  opened: unknown;
  saved: unknown;

  private memory = (m: Machine) => flashOf(m.world).groups;
  known(m: Machine): { name: string; password: string } | undefined {
    const group = this.memory(m).get('WiFi');
    const name = group?.get('ssid')?.value;
    return typeof name === 'string' ? { name, password: String(group?.get('psk')?.value ?? '') } : undefined;
  }
  private keep(m: Machine, { name, password }: { name: string; password: string }): void {
    this.memory(m).set('WiFi', new Map([['ssid', { type: 'STR', value: name, text: name }], ['psk', { type: 'STR', value: password, text: password }]]));
  }
  forget(m: Machine): void {
    this.memory(m).delete('WiFi');
  }
  add(m: Machine, field: Field): number {
    if (!/^\w+$/.test(field.id)) m.world.note(`field ${field.id}`, `"${field.id}" alan adı olamaz: yalnız İngilizce harf ve rakam kullan.`, `"${field.id}" cannot be the name of a field: use only letters from A to Z and digits.`);
    this.fields.push(field);
    return 1;
  }

  /** Tries the network it knows first. */
  connect(m: Machine, name: string, password: string): number {
    if (!hasWifi(m)) return 0;
    const known = this.known(m);
    if (!known) return this.open(m, name, password);
    begin(m, known.name, known.password);
    return poll(m, () => {
      const how = m.world.net.standing(hostOf(m), clock(m));
      if (how === 'trying') return undefined;
      if (how === 'joined') return 1;
      this.open(m, name, password);
      return this.blocking ? this.look(m) : 0;
    });
  }

  open(m: Machine, name: string, password: string): number {
    this.title = name || `ESP_${hostOf(m).mac.slice(9).replaceAll(':', '')}`;
    if (!openOwn(m, this.title, password)) return 0;
    const host = hostOf(m);
    const { gateway } = host.own!;
    host.names = { name: '*', ip: gateway };
    this.server = m.world.net.listen(host, 80);
    this.leaves = Infinity;
    this.chosen = undefined;
    this.ends = this.timeout ? clock(m) + this.timeout : Infinity;
    const lock = password ? { tr: `, parola "${password}"`, en: ` with the password "${password}"` } : { tr: '', en: '' };
    m.world.note('portal', `Kart hangi WiFi ağına gireceğini bilmiyor, bu yüzden kendi ağını açtı. Telefonda "${this.title}" ağına gir${lock.tr}, http://${gateway} sayfasını aç ve ev ağını seç: burada adı "${HOME_NAME}", parolası "${HOME_PASSWORD}".`, `The board does not know which WiFi to join, so it opened a network of its own. Join "${this.title}" with the phone${lock.en}, open http://${gateway} and choose the home network: here it is called "${HOME_NAME}" and its password is "${HOME_PASSWORD}".`);
    if (this.opened) tell(m, this.opened, new Ref([this], 0));
    return this.blocking ? poll(m, () => this.look(m)) : 0;
  }
  close(m: Machine): void {
    if (this.server) m.world.net.deaf(this.server, clock(m));
    this.server = this.talk = undefined;
    hostOf(m).names = undefined;
    m.world.net.shuts(hostOf(m), clock(m));
  }

  /** One look at everything. 1: the board is in the network, 0: the time is over. */
  look(m: Machine): 0 | 1 | undefined {
    const now = clock(m);
    if (!this.server) return m.world.net.standing(hostOf(m), now) === 'joined' ? 1 : 0;
    if (this.chosen && m.world.net.standing(hostOf(m), now) === 'joined') {
      if (this.leaves === Infinity) {
        this.leaves = now + GOODBYE;
        this.keep(m, this.chosen);
        if (this.saved) tell(m, this.saved);
      }
      if (now < this.leaves) return void this.serve(m, now);
      this.close(m);
      setMode(m, 1);
      return 1;
    }
    if (now >= this.ends && !hostOf(m).own?.guests.size) {
      this.close(m);
      return 0;
    }
    return void this.serve(m, now);
  }

  private serve(m: Machine, now: number): void {
    const socket = this.talk ? undefined : this.server!.accept(now);
    if (socket) this.talk = { socket, reader: new Reader(false) };
    if (!this.talk) return;
    const { reader, socket: line } = this.talk;
    reader.add(line.read(now));
    if (!reader.done && !line.over(now)) return;
    if (reader.done) line.write(now, this.answer(m, reader));
    line.close(now);
    this.talk = undefined;
  }

  private answer(m: Machine, { first, body }: Reader): string {
    const [, address = '/'] = (first ?? '').split(' ');
    const [path, query = ''] = address.split('?') as [string, string?];
    const give = (html: string): string => writeMessage('HTTP/1.1 200 OK', [['Content-Type', 'text/html; charset=utf-8'], ['Content-Length', String(html.length)], ['Connection', 'close']], html);
    const values = new Map([...readPairs(query), ...readPairs(body)].map(([k, v]) => [k, new TextDecoder().decode(Uint8Array.from(v, (c) => c.charCodeAt(0)))]));
    if (unescape_(path) === '/wifisave' && values.get('s')) {
      for (const f of this.fields) if (values.has(f.id)) f.value = values.get(f.id)!.slice(0, f.most);
      this.chosen = { name: values.get('s')!, password: values.get('p') ?? '' };
      begin(m, this.chosen.name, this.chosen.password);
      return give(page(safe(this.title), `<p>Kart şimdi "${safe(this.chosen.name)}" ağını deniyor. Bu ağ kapanırsa bağlandı demektir.</p><p>The board tries "${safe(this.chosen.name)}" now. If this network closes, it worked.</p><p><a href="/">Yeniden dene / Try again</a></p>`));
    }
    const near = m.world.net.points().filter((p) => p.host !== hostOf(m) && !p.hidden);
    const field = (name: string, label: string, value = '', more = ''): string => `<label>${label}<input name="${safe(name)}" value="${safe(value)}"${more}></label>`;
    return give(
      page(
        safe(this.title),
        `<form action="/wifisave" method="post"><datalist id="near">${near.map((p) => `<option value="${safe(p.name)}">`).join('')}</datalist>${field('s', 'WiFi ağı / Network', near[0]?.name, ' list="near" required')}${field('p', 'Parola / Password', '', ' type="password"')}${this.fields.map((f) => field(f.id, safe(f.label), f.value, ` maxlength="${f.most}"`)).join('')}<button>Kaydet / Save</button></form>`,
      ),
    );
  }
}

const quiet = Object.fromEntries(
  ['void setDebugOutput(bool on)', 'void setMinimumSignalQuality(int percent = 8)', 'void setRemoveDuplicateAPs(bool on)', 'void setTitle(text title)', 'void setClass(text name)', 'void setShowInfoUpdate(bool on)', 'void setShowInfoErase(bool on)', 'void setConnectTimeout(unsigned long seconds)', 'void setConnectRetries(uint8_t times)', 'void setCustomHeadElement(text html)', 'void setBreakAfterConfig(bool on)', 'void setWiFiAutoReconnect(bool on)', 'void setDarkMode(bool on)'].map((text) => [text, () => 0]),
);
const MANAGER: LibClass = {
  make: {
    '()': () => new Manager(),
  },
  methods: {
    ...quiet,
    'bool autoConnect()': (m: Machine, w: Manager) => w.connect(m, '', ''),
    'bool autoConnect(text name, text password = "")': (m: Machine, w: Manager, name: string, password: string) => w.connect(m, name, password),
    'bool startConfigPortal()': (m: Machine, w: Manager) => (hasWifi(m) ? w.open(m, '', '') : 0),
    'bool startConfigPortal(text name, text password = "")': (m: Machine, w: Manager, name: string, password: string) => (hasWifi(m) ? w.open(m, name, password) : 0),
    'bool stopConfigPortal()': (m: Machine, w: Manager) => (w.close(m), 1),
    'bool process()': (m: Machine, w: Manager) => (takes(m, 100, 20), w.look(m) ?? 0),
    'void resetSettings()': (m: Machine, w: Manager) => w.forget(m),
    'bool erase()': (m: Machine, w: Manager) => (w.forget(m), 1),
    'bool getWiFiIsSaved()': (m: Machine, w: Manager) => Number(w.known(m) !== undefined),
    'String getWiFiSSID(bool stored = true)': (m: Machine, w: Manager) => w.known(m)?.name ?? '',
    'String getWiFiPass(bool stored = true)': (m: Machine, w: Manager) => w.known(m)?.password ?? '',
    'String getConfigPortalSSID()': (_m: Machine, w: Manager) => w['title'],
    'void setConfigPortalBlocking(bool on)': (_m: Machine, w: Manager, on: number) => void (w.blocking = on !== 0),
    'void setConfigPortalTimeout(unsigned long seconds)': (_m: Machine, w: Manager, s: number) => void (w.timeout = s),
    'void setTimeout(unsigned long seconds)': (_m: Machine, w: Manager, s: number) => void (w.timeout = s),
    'void setAPCallback(function run)': (_m: Machine, w: Manager, run: unknown) => void (w.opened = run),
    'void setSaveConfigCallback(function run)': (_m: Machine, w: Manager, run: unknown) => void (w.saved = run),
    'void setHostname(text name)': (m: Machine, _w: Manager, name: string) => void (hostOf(m).name = name),
    'bool addParameter(WiFiManagerParameter* field)': (m: Machine, w: Manager, field: Ref) => w.add(m, field.at[field.i] as Field),
  },
};
const FIELD: LibClass = {
  make: { '(text id, text label, text value, int length)': (_m: Machine, id: string, label: string, value: string, most: number) => new Field(id, label, value, most), '(text id, text label, text value, int length, text more)': (_m: Machine, id: string, label: string, value: string, most: number) => new Field(id, label, value, most) },
  methods: {
    'const char* getValue()': (_m: Machine, f: Field) => chars(f.value),
    'const char* getID()': (_m: Machine, f: Field) => chars(f.id),
    'const char* getLabel()': (_m: Machine, f: Field) => chars(f.label),
    'int getValueLength()': (_m: Machine, f: Field) => f.most,
    'void setValue(text value, int length)': (_m: Machine, f: Field, value: string, most: number) => void (f.value = value.slice(0, most)),
  },
};
/** WiFiManager by tzapu. */
export const WIFI_MANAGER: Library = { needs: ['WiFi.h'], classes: { WiFiManagerParameter: FIELD, WiFiManager: MANAGER }, instead: { avr: '', rp2040: '', other: '' } };
