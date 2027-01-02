import { itemLights, type Item, type Text } from '@coff/catalog';
import { ACTS } from '../texts-links-code.ts';
import { ABOARD, SCHOOL } from '../texts-links-microbit.ts';
import type { Desk, Hang, Spot } from './links-desk.ts';
import { doing, fill, hex, type Act, type Maker, type Names, type Part } from './links-kit.ts';

/** What a program in the Python of a micro:bit can do with a part, and with what the board itself has. There each pin is an object of its own. */

type Key = keyof typeof ABOARD;
const PINS: Partial<Record<Key, number>> = { a: 5, b: 11, logo: 26 };

/** The display, the buttons and the sensors on the board. Those that a program reaches by a pin show it in the drawing. */
export function partsAboard({ place, spots }: Desk): Part[] {
  const { board, item } = place;
  return (Object.keys(ABOARD) as Key[]).map((key) => {
    const spot = spots.get(PINS[key] ?? -1);
    const hang = (at: Spot): Hang => ({ placed: board, item: { ...item, category: 'switch' } as Item, pin: at.pin, job: '', does: ['button'], low: true });
    return { uid: `${board.uid} ${key}`, placed: board, item, name: ABOARD[key].name, about: ABOARD[key].about, key, on: spot ? [{ spot, hang: hang(spot) }] : [], own: 'aboard' };
  });
}

/** `display.show(…)`, or `microbit.display.show(…)` where the program has the whole module. */
const from = ({ read }: Names): { of: string; include: string[] } => (/^\s*import\s+(?:[\w., ]*\b)?microbit\b/m.test(read.source) && !/^\s*from\s+microbit\s+import\b/m.test(read.source) ? { of: 'microbit.', include: ['microbit'] } : { of: '', include: ['microbit.*'] });
const pinOf = (names: Names, spot: Spot): string => (names.pin(spot, '') === spot.word ? from(names).of + spot.word : names.pin(spot, ''));
/** Every line needs the module, and some need one more. */
const kit = (names: Names, acts: Act[], more: string[] = [], setup = '') => ({ acts: acts.map((a) => ({ ...a, include: [...from(names).include, ...more, ...(a.include ?? [])] })), ...(setup && { setup }) });
const into = (names: Names, name: string): { into: [string, string] } => ({ into: ['', names.local(name)] });

const aboard: Maker = (part, names) => {
  if (part.own !== 'aboard') return undefined;
  const { of } = from(names);
  const show = (what: string) => `\n    ${of}display.show(${what})$0`;
  const press = (b: string) => kit(names, [{ say: SCHOOL.wasPressed, code: `if ${of}button_${b}.was_pressed():${show(`"${b.toUpperCase()}"`)}` }, { say: ACTS.pressed, value: `${of}button_${b}.is_pressed()`, ...into(names, 'pressed') }, { say: SCHOOL.presses, value: `${of}button_${b}.get_presses()`, ...into(names, 'presses') }]);
  const hello = names.lang === 'tr' ? 'Merhaba' : 'Hello';
  switch (part.key as Key) {
    case 'display':
      return kit(names, [
        { say: SCHOOL.picture, code: `${of}display.show(${of}Image.HEART)` },
        { say: SCHOOL.scroll, code: `${of}display.scroll("${hello}")` },
        { say: SCHOOL.digit, code: `${of}display.show(7)` },
        { say: SCHOOL.dot, code: `${of}display.set_pixel(2, 2, 9)` },
        { say: ACTS.clear, code: `${of}display.clear()` },
      ]);
    case 'a': return press('a');
    case 'b': return press('b');
    case 'logo': return kit(names, [{ say: SCHOOL.touched, code: `if ${of}pin_logo.is_touched():${show(`${of}Image.HAPPY`)}` }, { say: SCHOOL.isTouched, value: `${of}pin_logo.is_touched()`, ...into(names, 'touched') }]);
    case 'motion':
      return kit(names, [
        { say: SCHOOL.shake, code: `if ${of}accelerometer.was_gesture("shake"):${show(`${of}Image.SURPRISED`)}` },
        { say: SCHOOL.tilt, value: `${of}accelerometer.get_x()`, ...into(names, 'tilt') },
        { say: SCHOOL.gesture, value: `${of}accelerometer.current_gesture()`, ...into(names, 'gesture') },
      ]);
    case 'compass': return kit(names, [{ say: ACTS.heading, value: `${of}compass.heading()`, ...into(names, 'heading') }, { say: SCHOOL.calibrate, code: `${of}compass.calibrate()` }]);
    case 'microphone': return kit(names, [{ say: SCHOOL.loud, code: `if ${of}microphone.was_event(${of}SoundEvent.LOUD):${show(`${of}Image.SURPRISED`)}` }, { say: SCHOOL.level, value: `${of}microphone.sound_level()`, ...into(names, 'level') }]);
    case 'speaker':
      return kit(names, [
        { say: SCHOOL.tune, code: 'music.play(["c4:4", "e4:4", "g4:4"])', include: ['music'] },
        { say: ACTS.toneTime, code: 'music.pitch(440, 200)', include: ['music'] },
        { say: SCHOOL.sound, code: `${of}audio.play(${of}Sound.HAPPY)` },
        { say: SCHOOL.volume, code: `${of}set_volume(128)` },
      ]);
    case 'light': return kit(names, [{ say: SCHOOL.brightness, value: `${of}display.read_light_level()`, ...into(names, 'light') }]);
    case 'temperature': return kit(names, [{ say: ACTS.temperature, value: `${of}temperature()`, ...into(names, 'degrees') }]);
    case 'radio': {
      const message = names.local('message');
      return kit(names, [{ say: ACTS.send, code: `radio.send("${hello}")` }, { say: SCHOOL.receive, code: `${message} = radio.receive()\nif ${message}:\n    ${of}display.scroll(${message})$0` }], ['radio'], 'radio.config(group=7)\nradio.on()');
    }
  }
};

const servo: Maker = (part, names) => {
  const [x] = doing(part, 'servo');
  if (!x) return undefined;
  const [pin, { of }, duty] = [pinOf(names, x.spot), from(names), names.local('duty')];
  // 20 ms from pulse to pulse: 26 of 1023 is half a millisecond, 128 is two and a half.
  return kit(names, [{ say: ACTS.turnTo, code: `${pin}.write_analog(77)` }, { say: ACTS.sweep, code: `for ${duty} in range(26, 129):\n    ${pin}.write_analog(${duty})\n    ${of}sleep(20)` }], [], `${pin}.set_analog_period(20)`);
};

const ranger: Maker = (part, names) => {
  const [trig, echo] = [doing(part, 'trigger')[0], doing(part, 'echo')[0]];
  if (!trig || !echo || trig.spot === echo.spot) return undefined;
  const pin = pinOf(names, trig.spot);
  return kit(names, [{ say: ACTS.distance, code: `${pin}.write_digital(1)\n${pin}.write_digital(0)\n${names.local('distance')} = time_pulse_us(${pinOf(names, echo.spot)}, 1) / 58` }], ['machine.time_pulse_us']);
};

const pixels: Maker = (part, names) => {
  const [x] = doing(part, 'pixels');
  if (!x) return undefined;
  const it = names.made(/NeoPixel$/, 'pixels', [x.spot]);
  const top = `${it.name} = NeoPixel(${pinOf(names, x.spot)}, ${itemLights(part.item, part.placed.props).length || 8})`;
  const whole = [...from(names).include, 'neopixel.NeoPixel'];
  return { include: whole, object: it, top, acts: [{ say: ACTS.pixel, code: `${it.name}[0] = (0, 40, 0)\n${it.name}.show()` }, { say: ACTS.dark, code: `${it.name}.clear()` }] };
};

const button: Maker = (part, names) => {
  const [x] = doing(part, 'button');
  if (!x || part.own || part.on.some((o) => /^(?:sense|analog|light)$/.test(o.hang.does[0]!))) return undefined;
  const [pin, { of }, { low }] = [pinOf(names, x.spot), from(names), x.hang];
  const found = `${pin}.read_digital() == ${low ? 0 : 1}`;
  // It pulls a pin down by itself, so only a button towards GND needs a word. A resistor on the desk holds the pin already.
  return kit(names, [{ say: ACTS.whenPressed, code: `if ${found}:\n    ${of}display.show(${of}Image.YES)$0` }, { say: ACTS.pressed, value: found, ...into(names, 'pressed') }], [], low && !x.spot.up ? `${pin}.set_pull(${pin}.PULL_UP)` : '');
};

const analog: Maker = (part, names) => {
  const x = part.on.find((o) => o.hang.does.includes('analog'));
  if (!x) return undefined;
  return kit(names, [{ say: fill(ACTS.readValue, 1023), value: `${pinOf(names, x.spot)}.read_analog()`, ...into(names, 'value') }]);
};

const senses: Maker = (part, names) => {
  const [x, ...more] = doing(part, 'sense');
  if (!x || more.length) return undefined;
  const found = `${pinOf(names, x.spot)}.read_digital() == ${x.hang.low ? 0 : 1}`;
  const { of } = from(names);
  return kit(names, [{ say: ACTS.whenSensed, code: `if ${found}:\n    ${of}display.show(${of}Image.YES)$0` }, { say: ACTS.sensed, value: found, ...into(names, 'found') }]);
};

/** Lights, relays, motors behind a transistor, buzzers. */
const switched: Maker = (part, names) => {
  const outs = part.on.filter((x) => /^(?:light|sound|gate|motor|drive)$/.test(x.hang.does[0]!));
  if (!outs.length || outs.length > 4 || outs.length < part.on.length) return undefined;
  const { of } = from(names);
  const acts = outs.flatMap(({ spot, hang }): Act[] => {
    const { item } = hang.load ?? hang;
    const pin = pinOf(names, spot);
    const label = (say: Text) => (outs.length > 1 ? ACTS.pin(hang.pin.label ?? hang.pin.id, say) : say);
    if (item.category === 'sound' && !/active/.test(item.id)) return [{ say: label(ACTS.toneTime), code: `music.pitch(440, 200, pin=${pin})`, include: ['music'] }, { say: label(SCHOOL.tune), code: `music.play(["c4:4", "e4:4", "g4:4"], pin=${pin})`, include: ['music'] }];
    const [light, sound] = [hang.does[0] === 'light' || item.category === 'led', item.category === 'sound'];
    const [on, off] = hang.low ? [0, 1] : [1, 0];
    const write = (v: number) => `${pin}.write_digital(${v})`;
    const both: Act[] = [{ say: label(light ? ACTS.on : sound ? ACTS.sound : ACTS.open), code: write(on) }, { say: label(light ? ACTS.off : sound ? ACTS.silence : ACTS.close), code: write(off) }];
    return light && outs.length === 1 ? [...both, { say: ACTS.half, code: `${pin}.write_analog(512)` }, { say: ACTS.blink, code: `${write(on)}\n${of}sleep(500)\n${write(off)}\n${of}sleep(500)` }] : both;
  });
  return kit(names, acts);
};

/** Chips on the I2C lines. Its MicroPython brings no modules for them, so a program speaks to them byte by byte. */
const bus: Maker = (part, names) => {
  if (!part.bus?.address) return undefined;
  const [{ of }, at] = [from(names), hex(part.bus.address)];
  return kit(names, [{ say: SCHOOL.address, value: `${of}i2c.read(${at}, 1)`, ...into(names, 'data') }, { say: SCHOOL.addressWrite, code: `${of}i2c.write(${at}, bytes([0]))` }]);
};

export const makersSchool: readonly Maker[] = [aboard, servo, ranger, pixels, bus, button, analog, senses, switched];
