# CoffLink for MicroPython: shows the pins of your board live in the drawing of Coff.dev.
# Coff.dev sends this to the board when you connect, and starts your own main.py after it. Nothing is stored on the board.
# It only looks at the pins, about 16 times a second. What goes over the line is described in ../coff-link/PROTOCOL.md.
# The places of the registers come from the papers of Espressif and Raspberry Pi about their chips.
#
# Coff.dev leaves out the comments, and the parts between "# [" and "# ]" that are for another chip. Do not change these marks.
# MIT or Apache-2.0, whichever you like better.


def coff_link():
    import machine
    import sys

    reg = machine.mem32
    said = getattr(sys.implementation, '_machine', None) or __import__('os').uname()[4]
    name, _, chip = said.rpartition(' with ')
    chip = chip.replace('-', '').upper()

    # A servo gets a pulse of about 0.5 to 2.5 ms, 50 times a second. `step`: microseconds of one count, 0 where nobody knows.
    def share(on, every, step):
        if 16000 < every * step < 25000 and 300 < on * step < 2700:
            return 'S%04X' % int(on * step + 0.5)
        return 'P%02X' % min(255, (on * 255 + every // 2) // every)

    # [RP2
    if chip.startswith('RP2'):
        new = chip != 'RP2040'
        io, pads, pwm = (0x40028000, 0x40038000, 0x400A8000) if new else (0x40014000, 0x4001C000, 0x40050000)
        levels = (0xD0000004, 0xD0000008)
        outputs = (0xD0000030, 0xD0000034) if new else (0xD0000020, 0xD0000040)
        # Where the board has WiFi, its chip hangs on four pins.
        where = '0-22,26-28' if name.endswith('W') else '0-29'
        measures = 26
        if new:
            try:
                # The large one has more pins. Without a mode this changes nothing.
                machine.Pin(47)
                where += ',30-47'
                measures = 40
            except ValueError:
                pass

        def look(n):
            use = reg[io + 4 + 8 * n] & 31
            pad = reg[pads + 4 + 4 * n]
            if use == 31:
                # A pin that is measured has its input and its resistors switched off.
                if n >= measures and not pad & 0x4C:
                    return 'A%03X' % (machine.ADC(n - measures).read_u16() >> 4)
                return 'N'
            if use == 4:
                part = pwm + 20 * (8 + (n >> 1 & 3) if n > 31 else n >> 1 & 7)
                every = (reg[part + 16] & 0xFFFF) + 1
                on = min(every, reg[part + 12] >> 16 * (n & 1) & 0xFFFF)
                if reg[part] >> 2 + (n & 1) & 1:
                    on = every - on
                return share(on, every, (reg[part + 4] & 0xFFF) * 62500 / machine.freq())
            high = reg[levels[n > 31]] >> (n & 31) & 1
            if use != 5:
                return 'xX'[high]
            if reg[outputs[n > 31]] >> (n & 31) & 1:
                return 'oO'[high]
            return 'uU'[high] if pad & 8 else 'iI'[high]
    # ]

    # [ESP32
    if chip.startswith('ESP32'):
        old = chip == 'ESP32'
        # Its pins without those of the flash memory, of USB and of the first serial line. Then places of registers: pins, what goes out of
        # them, what they are used for and which use is a program; PWM and its timers, its first signal and how many; the signal of a plain pin;
        # bits for the resolution of a timer.
        where, gpio, choice, mux, plain, pwm, timers, first, many, none, wide = {
            'ESP32': ('0,2,4-5,12-19,21-23,25-27,32-39', 0x3FF44000, 0x530, 0x3FF49000, 2, 0x3FF59000, 0x140, 71, 16, 256, 5),
            'ESP32S2': ('0-18,21,33-42,45-46', 0x3F404000, 0x554, 0x3F409000, 1, 0x3F419000, 0xA0, 79, 8, 256, 4),
            'ESP32S3': ('0-18,21,33-42,45-48', 0x60004000, 0x554, 0x60009000, 1, 0x60019000, 0xA0, 73, 8, 256, 4),
            'ESP32C3': ('0-10', 0x60004000, 0x554, 0x60009000, 1, 0x60019000, 0xA0, 45, 6, 128, 4),
            'ESP32C6': ('0-11,14-15,18-23', 0x60091000, 0x554, 0x60090000, 1, 0x60007000, 0xA0, 0, 6, 128, 5),
        }[chip]
        # More memory hangs on some pins.
        if old and 'SPIRAM' in name:
            where = where.replace('12-19', '12-15,18-19')
        if 'Octal' in name:
            where = where.replace('33-42', '38-42')
        order = b'\x44\x88\x40\x84\x48\x6c\x60\x64\x68\x54\x58\x5c\x34\x38\x30\x3c\x4c\x50\x70\x74\x78\x7c\x80\x8c\x90\x24\x28\x2c\0\0\0\0\x1c\x20\x14\x18\x04\x08\x0c\x10'

        # Pins that can also measure have a second switch: register, its bit, and the bit of the resistor to plus.
        pads = {}
        if old:
            for n, at, bit in ((0, 0x98, 19), (2, 0x9C, 19), (4, 0x94, 19), (12, 0xA8, 19), (13, 0xA4, 19), (14, 0xAC, 19), (15, 0xA0, 19), (25, 0x84, 17), (26, 0x88, 17),
                               (27, 0xB0, 19), (32, 0x8C, 17), (33, 0x8C, 18), (34, 0x80, 29), (35, 0x80, 28), (36, 0x7C, 27), (37, 0x7C, 26), (38, 0x7C, 25), (39, 0x7C, 24)):
                pads[n] = (0x3FF48400 + at, bit, 22 if n == 32 else 27)
        elif chip[5] == 'S':
            for n in range(1, 21):
                pads[n] = ((0x3F408400 if chip[6] == '2' else 0x60008400) + 0x84 + 4 * n, 19, 27)

        # Two things that no register tells: measuring would disturb a pin that feels a finger, and a C3 or C6 does not
        # know which of its pins are measured. So this looks into the programs on the board.
        measured = set()

        def read():
            import os
            import re

            number = re.compile('ADC\\([A-Za-z.]*\\(?([0-9]+)[,)]')
            touch = False
            for file in os.listdir():
                if file.endswith('.py'):
                    with open(file) as lines:
                        for line in lines:
                            touch = touch or 'TouchPad' in line
                            found = number.search(line)
                            if found and not pads:
                                measured.add(int(found.group(1)))
            return touch

        finger = read()

        def volts(n):
            try:
                return 'V%04X' % (machine.ADC(machine.Pin(n)).read_uv() // 1000)
            except Exception:
                return 'N'

        # Millions of ticks a second of a timer, 0 where the source is not exact.
        def clock(conf, slow):
            if conf >> wide + 20 & 1 and not old:
                return 1
            if old:
                return 1 if not conf >> 25 & 1 else 80 if not slow or reg[pwm + 0x190] & 1 else 0
            return (0, 80, 0, 40)[reg[0x60096038] >> 20 & 3 if chip == 'ESP32C6' else reg[pwm + 0xD0] & 3]

        def look(n):
            pad = pads.get(n)
            if pad:
                pad = (reg[pad[0]], pad[1], pad[2])
                if pad[0] >> pad[1] & 1:
                    if old and n in (25, 26) and pad[0] >> 18 & 1:
                        return 'V%04X' % ((pad[0] >> 19 & 255) * 3300 // 255)
                    return 'N' if finger else volts(n)
            elif n in measured:
                return volts(n)
            use = reg[mux + (order[n] if old else 4 + 4 * n)]
            if use >> 12 & 7 != plain:
                return 'N'
            far = n > 31
            high = reg[gpio + (0x40 if far else 0x3C)] >> (n & 31) & 1
            signal = reg[gpio + choice + 4 * n] & 2 * none - 1
            if signal != none:
                part = signal - first
                if not 0 <= part < many:
                    return 'xX'[high]
                slow = part >> 3
                part = pwm + 0xA0 * slow + 20 * (part & 7)
                conf = reg[pwm + timers + 0x20 * slow + 8 * (reg[part] & 3)]
                every = 1 << (conf & (1 << wide) - 1)
                speed = clock(conf, slow)
                return share(min(every, (reg[part + 16] & 0x1FFFFFF) >> 4), every, (conf >> wide & 0x3FFFF) / 256 / speed if speed else 0)
            if reg[gpio + (0x2C if far else 0x20)] >> (n & 31) & 1:
                return 'oO'[high]
            # On an ESP32 the resistors of these pins are in the second switch.
            plus = pad[0] >> pad[2] & 1 if old and pad and n < 34 else use >> 8 & 1
            return 'uU'[high] if plus else 'iI'[high]
    # ]

    # [ESP8266
    if chip == 'ESP8266':
        # 17 is the pin that measures. Without 1 and 3 for the serial line and 6 to 11 for the flash memory.
        where = '0,2,4-5,12-17'
        measured = [0, 'N']

        def look(n):
            if n == 17:
                # Many readings in a short time disturb the WiFi of this chip.
                if measured[0] % 5 == 0:
                    measured[1] = 'A%03X' % (machine.ADC(0).read_u16() >> 4)
                measured[0] += 1
                return measured[1]
            if n == 16:
                high, out = reg[0x6000078C] & 1, reg[0x60000774] & 1
            else:
                high, out = reg[0x60000318] >> n & 1, reg[0x6000030C] >> n & 1
            return ('oO' if out else 'iI')[high]
    # ]

    pins = []
    for piece in where.split(','):
        ends = piece.split('-')
        pins.extend(range(int(ends[0]), int(ends[-1]) + 1))

    told = {}
    state = [0, 0]
    write = (sys.stdout.buffer if hasattr(sys.stdout, 'buffer') else sys.stdout).write

    def frame(kind, words):
        line = ('1%s%02X%s' % (kind, state[0], words)).encode()
        state[0] = state[0] + 1 & 255
        check = 0xFFFF
        for b in line:
            check = (check << 4 ^ (check >> 12 ^ b >> 4) * 0x1021) & 0xFFFF
            check = (check << 4 ^ (check >> 12 ^ b & 15) * 0x1021) & 0xFFFF
        write(b'\x02' + line + ('*%04X\n' % check).encode())

    def hello():
        frame('h', 'l=0.1.0;n=g;v=3300;c=' + chip)
        frame('h', 'b=' + ''.join(c for c in name if ' ' <= c <= '~' and c not in '*;')[:48])
        frame('h', 'p=' + where + ';e')

    def tick(_=None):
        turn = state[1]
        state[1] = turn + 1
        try:
            if turn % 160 == 0:
                hello()
            for kind in 'sv':
                words = ''
                for i, n in enumerate(pins):
                    if kind == 's':
                        now = look(n)
                        before = told.get(n, 'N')
                        # Noise is no news.
                        if now[0] in 'AV' and now[0] == before[0] and abs(int(now[1:], 16) - int(before[1:], 16)) < 12:
                            now = before
                        fresh[i] = now != before or turn % 30 == i % 30 and now != 'N'
                        told[n] = now
                    now = told[n]
                    if fresh[i] and (now[0] in 'AV') == (kind == 'v'):
                        if len(words) > 44:
                            frame(kind, words)
                            words = ''
                        words += str(n) + now
                if words:
                    frame(kind, words)
        except Exception as e:
            timer.deinit()
            state[1] = -1
            print('CoffLink:', repr(e))

    fresh = [False] * len(pins)
    if chip.startswith('RP2'):
        timer = machine.Timer()
    elif chip == 'ESP8266':
        timer = machine.Timer(-1)
    else:
        # The last timer of the chip: programs begin with the first.
        for n in (3, 1, 0):
            try:
                timer = machine.Timer(n)
                break
            except ValueError:
                pass
    tick()
    # Something has to hold on to the timer, or it is swept away with the rest.
    sys.modules['coff_link'] = timer
    if state[1] > 0:
        timer.init(period=150 if chip == 'ESP8266' else 60, mode=machine.Timer.PERIODIC, callback=tick)


coff_link()
