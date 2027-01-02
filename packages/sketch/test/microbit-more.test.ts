import { describe, expect, it } from 'vitest';
import { load } from '../../project/test/desk.ts';
import { build } from '../src/rig.ts';
import { A, B, fails, prints, School } from './microbit.ts';

/** The other modules of the micro:bit: music, radio, the lines to other chips, the log, sleep and files. */

describe('files beside the program', () => {
  it('brings modules, and does not start a boot.py', () => {
    const t = new School('from microbit import *\nimport faces\ndisplay.show(faces.WINK)\nprint(open("notes.txt").read())', {}, [], {
      'boot.py': 'print("boot")',
      'faces.py': 'from microbit import Image\nWINK = Image("00000:09000:00000:90009:09990")',
      'notes.txt': 'c4:4',
    }).run(0.5);
    expect(t.lines).toEqual(['c4:4']);
    expect(t.lights()[3]).toBe('90009');
  });
});

describe('what is seen before the program runs', () => {
  const told = (source: string) => build(source, load('bbc/microbit-v2'), 'python').program!.warnings.map((w) => `${w.line}: ${w.text.en}`);
  it('knows the names that the star brings', () => {
    expect(told('from microbit import *\nimport radio\nradio.on()\ndisplay.show(Image.HEART)\nsleep(20)\n')).toEqual([]);
    expect(told('from microbit import *\ndisplya.clear()')).toEqual([expect.stringMatching(/2: .*Did you mean display\?/)]);
    expect(told('from microbit import *\nmusic.play(music.ODE)')).toEqual([expect.stringMatching(/2: .*import music$/)]);
    expect(told('sleep(100)')).toEqual([expect.stringMatching(/from microbit import \*$/)]);
  });
  it('sees a question without its brackets', () => {
    expect(told('from microbit import *\nwhile True:\n    if button_a.is_pressed and not pin_logo.is_touched:\n        display.show(1)')).toEqual([expect.stringMatching(/^3: .*button_a\.is_pressed\(\)$/), expect.stringMatching(/^3: .*pin_logo\.is_touched\(\)$/)]);
    expect(told('from microbit import *\nask = button_a.is_pressed\nif ask():\n    print(1)')).toEqual([]);
  });
});

describe('music and sounds', () => {
  it('plays notes and a tone', () => {
    const t = new School("import music\nfrom microbit import *\nmusic.play(['a4:4', 'r:4', 'a5:4'])\nprint(running_time())\nmusic.pitch(1000, 200, wait=False)\nprint('now')\n").run(0.2);
    expect(t.hertz).toBeCloseTo(440, 0);
    t.run(0.5);
    expect(t.hertz).toBeUndefined();
    t.run(0.5);
    expect(t.hertz).toBeCloseTo(880, 0);
    // Three notes of four ticks at 120 beats a minute take half a second each.
    t.run(0.35);
    expect(Number(t.lines[0])).toBeGreaterThan(1480);
    expect(Number(t.lines[0])).toBeLessThan(1520);
    expect(t.lines[1]).toBe('now');
    expect(t.hertz).toBeCloseTo(1000, 0);
    expect(t.run(0.3).hertz).toBeUndefined();
  });
  it('knows every melody of the documents', () => {
    const names = 'DADADADUM ENTERTAINER PRELUDE ODE NYAN RINGTONE FUNK BLUES BIRTHDAY WEDDING FUNERAL PUNCHLINE PYTHON BADDY CHASE BA_DING WAWAWAWAA JUMP_UP JUMP_DOWN POWER_UP POWER_DOWN';
    expect(prints(`import music\nfor t in (${names.split(' ').map((n) => `music.${n}`).join(', ')}):\n    print(len(t) > 1)`)).toEqual(names.split(' ').map(() => 'True'));
    const t = new School('import music\nmusic.play(music.DADADADUM, loop=True, wait=False)\nprint(music.get_tempo())').run(0.35);
    expect(t.lines).toEqual(['(120, 4)']);
    expect(t.hertz).toBeCloseTo(392, 0);
  });
  it('makes sounds of its own and built-in ones', () => {
    const t = new School('from microbit import *\nimport audio\naudio.play(Sound.HAPPY)\nprint(running_time() > 300)\neffect = audio.SoundEffect(freq_start=400, freq_end=2000, duration=500)\naudio.play(effect, wait=False)\nprint(audio.is_playing())').run(0.2);
    expect(t.hertz).toBeGreaterThan(100);
    t.run(5);
    expect(t.lines).toEqual(['True', 'True']);
  });
  it('becomes silent with the speaker off, and louder with set_volume', () => {
    const t = new School('from microbit import *\nimport music\nset_volume(64)\nmusic.pitch(440, wait=False)\nsleep(500)\nspeaker.off()\n').run(0.3);
    expect(t.rig.bench.sound('u')!.volume).toBeGreaterThan(0);
    expect(t.run(0.5).hertz).toBeUndefined();
  });
  it('says what it would speak', () => {
    const t = new School('import speech\nspeech.say("hello")\nprint("end")').run(0.1);
    expect(t.notes.some((n) => n.startsWith('microbit speech') || n.includes('speech'))).toBe(true);
    expect(t.run(3).lines).toEqual(['end']);
  });
});

describe('radio', () => {
  const SEND = `import radio
from microbit import *
radio.config(group=23)
while True:
    if button_a.was_pressed():
        radio.send('hello')
    sleep(20)
`;
  const GET = `import radio
from microbit import *
radio.config(group=23)
while True:
    message = radio.receive()
    if message:
        print(message)
        display.show(Image.HAPPY)
    sleep(20)
`;
  it('reaches the other boards of the same group', () => {
    const t = new School({ u: SEND, near: GET, far: GET.replace('23', '24') }).run(0.3).press([A]).run(0.3);
    expect(t.of('near').text.trim()).toBe('hello');
    expect(t.of('far').text.trim()).toBe('');
    expect(t.lights('near')[1]).toBe('09090');
  });
  it('helps when nobody hears it', () => {
    const t = new School({ u: 'import radio\nfrom microbit import *\nradio.config(group=5)\nwhile True:\n    radio.send("x")\n    sleep(100)', near: GET }).run(1);
    expect(t.notes).toContain('microbit radio alone');
  });
  it('gives the strength and the time, and bytes', () => {
    const t = new School({ u: 'import radio\nfrom microbit import *\nradio.config(power=7)\nsleep(100)\nradio.send_bytes(b"ab")\nradio.send_bytes(b"cd")', near: 'import radio\nfrom microbit import *\nsleep(300)\nd = radio.receive_full()\nprint(d[0], d[1], d[2] > 90000)\ntry:\n    radio.receive()\nexcept ValueError as e:\n    print(e)\nprint(radio.receive())' }).run(1);
    expect(t.of('near').text.replace(/\r/g, '').trim().split('\n').slice(0, 3)).toEqual(["b'ab' -41 True", 'received packet is not a string', 'None']);
  });
  it('loses what does not fit into the box', () => {
    // There is room for three messages of the full length, and for more short ones.
    const long = new School({ u: 'import radio\nfrom microbit import *\nsleep(100)\nfor i in range(6):\n    radio.send(str(i) * 29)\n', near: 'import radio\nfrom microbit import *\nsleep(500)\nwhile True:\n    m = radio.receive()\n    if m is None:\n        break\n    print(m[0])\nprint("end")' }).run(1);
    expect(long.of('near').text.replace(/\r/g, '').split('\n').slice(0, 4)).toEqual(['0', '1', '2', 'end']);
    const t = new School({ u: 'import radio\nfrom microbit import *\nsleep(100)\nfor i in range(20):\n    radio.send(str(i))\n', near: 'import radio\nfrom microbit import *\nsleep(500)\nwhile True:\n    m = radio.receive()\n    if m is None:\n        break\n    print(m)\nprint("end")' }).run(1);
    // A text of one letter takes 10 of the 114 bytes, one of two letters 11.
    expect(t.of('near').text.replace(/\r/g, '').split('\n').slice(0, 12)).toEqual([...Array(11).keys()].map(String).concat('end'));
  });
  it('says what the real board says about mistakes', () => {
    expect(fails('import radio\nradio.off()\nradio.send("x")').says).toBe('ValueError: radio is not enabled');
    expect(fails('import radio\nradio.config(channel=99)').says).toBe("ValueError: value out of range for argument 'channel'");
    expect(fails('import radio\nradio.config(chanel=9)').says).toBe("ValueError: unknown argument 'chanel'");
  });
});

describe('the lines to other chips', () => {
  it('finds the chips on the two lines and reads them', () => {
    const t = new School('from microbit import *\nprint([hex(a) for a in i2c.scan()])\ni2c.write(0x68, bytes([0x75]))\nprint(i2c.read(0x68, 1))\ntry:\n    i2c.read(0x20, 1)\nexcept OSError as e:\n    print(e)', { c: 'generic/gy-521' }, ['c:SDA u:P20', 'c:SCL u:P19', 'c:GND u:GND', 'c:VCC u:3V']).run(0.5);
    expect(t.lines).toEqual(["['0x68']", "b'h'", '[Errno 19] ENODEV']);
  });
  it('needs spi.init first', () => {
    expect(fails('from microbit import *\nspi.write(b"1")').says).toBe('ValueError: SPI not initialised');
    expect(prints('from microbit import *\nspi.init()\nb = bytearray(2)\nspi.write_readinto(b"ab", b)\nprint(len(spi.read(3)), b)')).toHaveLength(1);
  });
  it('talks over the serial line', () => {
    const t = new School("from microbit import *\nuart.init(115200)\nuart.write('ready\\n')\nwhile True:\n    if uart.any():\n        print('got', uart.readline())\n    sleep(50)").run(0.2);
    t.board.send('hi');
    t.run(0.3);
    expect(t.lines).toEqual(['ready', "got b'hi\\n'"]);
  });
  it('talks to a second board over pins', () => {
    const t = new School({ u: 'from microbit import *\nuart.init(9600, tx=pin0, rx=pin1)\nsleep(200)\nprint("hello")\nsleep(5000)', two: 'from microbit import *\nuart.init(9600, tx=pin0, rx=pin1)\nsleep(500)\nd = uart.read()\nuart.init(115200)\nprint(d)' }, {}, ['u:P0 two:P1', 'u:P1 two:P0', 'u:GND two:GND']).run(1);
    expect(t.of('two').text).toContain("b'hello\\r\\n'");
  });
  it('shows colours on a strip of lights', () => {
    const t = new School('import neopixel\nfrom microbit import *\nnp = neopixel.NeoPixel(pin0, 8)\nnp[0] = (255, 0, 0)\nnp[-1] = (0, 0, 60)\nnp.show()\nprint(np[0], len(np))\nsleep(200)\nnp.clear()', { s: 'adafruit/neopixel-stick-8' }, ['s:DIN u:P0', 's:GND u:GND', 's:5V u:3V']).run(0.1);
    expect(t.lines).toEqual(['(255, 0, 0) 8']);
  });
});

describe('the log, sleep and files', () => {
  it('writes a table', () => {
    const t = new School(`from microbit import *
import log
log.set_mirroring(True)
log.set_labels('temp', 'light', timestamp=log.SECONDS)
for i in range(3):
    log.add(temp=20 + i, light=i)
    sleep(1000)
log.add({'sound': 7})
`).sense({ celsius: 20 }).run(3.5);
    expect(t.lines[0]).toBe('Time (seconds),temp,light');
    expect(t.lines[1]).toMatch(/^0\.0\d,20,0$/);
    expect(t.lines[3]).toMatch(/^2\.0\d,22,2$/);
    expect(t.lines[4]).toBe('Time (seconds),temp,light,sound');
    expect(t.lines[5]).toMatch(/^3\.0\d,,,7$/);
  });
  it('says where the rows are when nobody sees them', () => {
    expect(new School('import log\nlog.add(a=1)').run(0.2).notes).toContain('microbit log');
  });
  it('sleeps until a button is pressed', () => {
    const t = new School('from microbit import *\nimport power\ndisplay.show(Image.HEART)\npower.deep_sleep(wake_on=button_a)\nprint("awake")').run(0.5);
    expect(t.lights().join('')).toBe('0'.repeat(25));
    expect(t.lines).toEqual([]);
    t.press([B]).run(0.2);
    expect(t.lines).toEqual([]);
    t.press([A]).run(0.2);
    expect(t.lines).toEqual(['awake']);
    expect(t.lights()[1]).toBe('99999');
  });
  it('wakes up in time and calls what is due while it sleeps', () => {
    const t = new School(`from microbit import *
import power
n = 0
@run_every(s=1)
def count():
    global n
    n += 1
power.deep_sleep(ms=3500)
print(n, running_time() // 100)
power.deep_sleep(ms=3500, run_every=False)
print(n)
accelerometer.get_x()
`).run(8);
    expect(t.lines).toEqual(['3 35', '3']);
  });
  it('goes off for good', () => {
    const t = new School('import power\nprint("bye")\npower.off()\nprint("no")').run(1);
    expect(t.lines).toEqual(['bye']);
    expect(t.notes).toContain('microbit off');
  });
  it('keeps files without folders', () => {
    expect(prints(`import os
with open('story.txt', 'w') as f:
    f.write('once\\nupon\\n')
with open('story.txt') as f:
    print(f.readline(), end='')
    print(f.read(), end='')
    print(f.name(), f.writable())
print(os.size('story.txt'), 'story.txt' in os.listdir())
os.remove('story.txt')
print('story.txt' in os.listdir())
print(os.uname().sysname)
`)).toEqual(['once', 'upon', 'story.txt False', '10 True', 'False', 'microbit']);
    expect(fails("open('a.txt', 'a')").says).toBe('ValueError: illegal mode');
    expect(fails("open('a.txt')").says).toBe('OSError: [Errno 2] ENOENT');
    expect(fails("with open('a.txt', 'w') as f:\n    for i in range(400):\n        f.write('0123456789' * 10)").says).toBe('OSError: [Errno 28] ENOSPC');
  });
  it('has the modules of its MicroPython and no others', () => {
    expect(prints(`import machine, random, math, time, utime, sys, gc, array, struct, collections, errno, micropython
random.seed(3)
n = random.randint(1, 6)
print(1 <= n <= 6, sys.platform, len(machine.unique_id()), machine.freq())
t = time.ticks_ms()
time.sleep_ms(50)
print(time.ticks_diff(time.ticks_ms(), t), round(math.sqrt(16)))
`)).toEqual(['True microbit 8 64000000', '50 4']);
    const pin = fails('from machine import Pin');
    expect(pin.says).toBe("ImportError: can't import name Pin");
    expect(pin.en).toMatch(/microbit/);
    const json = fails('import json');
    expect(json.says).toBe("ImportError: no module named 'json'");
    expect(json.en).toMatch(/micro:bit/);
  });
});

describe('the documents', () => {
  /** Everything that the documents of MicroPython for the micro:bit V2 name, by the place where it is. */
  const NAMES: Record<string, string> = {
    'microbit.accelerometer': 'get_x get_y get_z get_values get_strength current_gesture is_gesture was_gesture get_gestures set_range',
    'microbit.button_a': 'is_pressed was_pressed get_presses',
    'microbit.compass': 'calibrate is_calibrated clear_calibration get_x get_y get_z heading get_field_strength',
    'microbit.display': 'get_pixel set_pixel clear show scroll on off is_on read_light_level',
    'microbit.i2c': 'init scan read write',
    'microbit.Image': 'width height set_pixel get_pixel shift_left shift_right shift_up shift_down crop copy invert fill blit HEART ALL_CLOCKS ALL_ARROWS',
    'microbit.microphone': 'current_event was_event is_event get_events set_threshold sound_level',
    'microbit.speaker': 'on off',
    'microbit.spi': 'init read write write_readinto',
    'microbit.uart': 'init any read readinto readline write ODD EVEN',
    'microbit.pin0': 'read_digital write_digital set_pull get_pull get_mode write_analog set_analog_period set_analog_period_microseconds get_analog_period_microseconds read_analog is_touched set_touch_mode PULL_UP PULL_DOWN NO_PULL CAPACITIVE RESISTIVE',
    'microbit.pin3': 'read_digital write_digital set_pull get_pull get_mode write_analog read_analog',
    'microbit.pin_logo': 'is_touched set_touch_mode CAPACITIVE',
    microbit: 'panic reset running_time scale set_volume sleep run_every temperature Sound SoundEvent audio pin_speaker pin19 pin20 pin16 ws2812_write',
    audio: 'play is_playing stop SoundEffect AudioFrame',
    'audio.SoundEffect()': 'copy freq_start freq_end duration vol_start vol_end waveform fx shape WAVEFORM_SINE WAVEFORM_SAWTOOTH WAVEFORM_TRIANGLE WAVEFORM_SQUARE WAVEFORM_NOISE FX_NONE FX_TREMOLO FX_VIBRATO FX_WARBLE SHAPE_LINEAR SHAPE_CURVE SHAPE_LOG',
    'audio.AudioFrame()': 'copyfrom',
    log: 'set_labels set_mirroring delete add MILLISECONDS SECONDS MINUTES HOURS DAYS',
    machine: 'unique_id reset freq disable_irq enable_irq time_pulse_us',
    micropython: 'const opt_level mem_info qstr_info stack_use heap_lock heap_unlock kbd_intr',
    music: 'set_tempo get_tempo play pitch stop reset',
    os: 'listdir remove size uname',
    power: 'off deep_sleep',
    radio: 'RATE_1MBIT RATE_2MBIT on off config reset send_bytes receive_bytes receive_bytes_into send receive receive_full',
    random: 'getrandbits seed randint randrange choice random uniform',
    speech: 'translate pronounce say sing',
    utime: 'sleep sleep_ms sleep_us ticks_ms ticks_us ticks_add ticks_diff',
  };
  it('has every name of them', () => {
    const rows = Object.entries(NAMES).map(([at, names]) => `for n in '${names}'.split():\n    if not hasattr(${at}, n):\n        print('${at}', n)`);
    expect(prints(`import microbit, audio, log, machine, micropython, music, os, power, radio, random, speech, utime\n${rows.join('\n')}`)).toEqual([]);
  });
});
