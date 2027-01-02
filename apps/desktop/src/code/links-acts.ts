import { itemLights, type Text } from '@coff/catalog';
import { ACTS, COMMENTS } from '../texts-links-code.ts';
import { aboard } from './links-aboard.ts';
import { canvas, chip, radio, shifts, stranger } from './links-chips.ts';
import type { Does, Hang, Spot } from './links-desk.ts';
import { busPython, snake } from './links-python.ts';
import { doing, fill, header, hex, jobOn, Names, upper, wire, type Act, type Kit, type Maker, type Part } from './links-kit.ts';
import { makersSchool } from './links-microbit.ts';
import { makersPi } from './links-pi.ts';
import type { Read } from './links-read.ts';

/** What a program can do with each kind of part: the lines that make it ready, and those that use it. */

/** What constants for the pins of a part are called. */
const CALLED: [RegExp, string][] = [
  [/relay/, 'RELAY'], [/mosfet|aod4184/, 'POWER'], [/joystick/, 'STICK'], [/potentiometer|3296|rotary-angle|pta4543/, 'KNOB'], [/ldr|photo|light-sensor|temt|bpw|alspt/, 'LIGHT'], [/soil|moisture|sen0193/, 'SOIL'], [/gp2y0/, 'DISTANCE'], [/e18-d80nk|fc-51|obstacle/, 'OBSTACLE'], [/sr501|pir|rcwl|motion/, 'MOTION'], [/flame/, 'FLAME'], [/mq-|gas/, 'GAS'],
  [/water-level/, 'WATER'], [/pump/, 'PUMP'], [/fan/, 'FAN'], [/ttp223|touch/, 'TOUCH'], [/hall|a3144|reed|magnet/, 'MAGNET'], [/tilt|vibration|sw-420/, 'SHAKE'], [/sound-sensor|microphone|max4466|max9814/, 'NOISE'], [/tcrt5000|line/, 'LINE'], [/lm35|tmp36|thermistor|ntc/, 'TEMP'], [/laser/, 'LASER'],
];
const BY_WORK: Partial<Record<Does, string>> = { servo: 'SERVO', light: 'LED', sound: 'BUZZER', motor: 'MOTOR', gate: 'SWITCH', drive: 'OUT', pixels: 'LIGHTS', button: 'BUTTON', sense: 'SENSOR', analog: 'SENSOR', dht: 'DHT', onewire: 'THERMO', ir: 'IR' };
function baseFor(hang: Hang, several: boolean): string {
  const item = (hang.load ?? hang).item;
  if (item.category === 'led') return several ? `${upper(hang.pin.functions?.[0] ?? hang.pin.label ?? hang.pin.id)}_PIN` : 'LED_PIN';
  const found = item.category === 'sound' ? 'BUZZER' : item.category === 'motor' && hang.does[0] !== 'servo' && !/pump|fan/.test(item.id) ? 'MOTOR' : CALLED.find(([re]) => re.test(item.id))?.[1] ?? BY_WORK[hang.does[0]!] ?? 'PART';
  return several ? `${upper(hang.pin.label ?? hang.pin.id)}_PIN` : `${found}_PIN`;
}

/** `time.sleep(…)`, or `sleep(…)` where the program took that name out of the module. */
const rest = ({ read }: Names, seconds: number): { code: string; include: string[] } => (/^\s*from\s+time\s+import\b[^\n]*\bsleep\b/m.test(read.source) ? { code: `sleep(${seconds})`, include: [] } : { code: `time.sleep(${seconds})`, include: ['time'] });

const servo: Maker = (part, names) => {
  const [x] = doing(part, 'servo');
  if (!x) return undefined;
  if (names.read.python) {
    const arm = names.made(/^PWM/, 'arm', [x.spot]);
    const pin = names.pin(x.spot, 'SERVO_PIN');
    const turn = names.read.source.match(/^def (\w+)\(\w+, \w+\):[^\n]*\n(?:[ \t][^\n]*\n)*?[ \t][^\n]*\.duty_(?:ns|u16)\(/m)?.[1];
    const name = turn ?? names.fresh('turn');
    const { code, include } = rest(names, 0.02);
    return {
      include: ['machine.Pin', 'machine.PWM'], object: arm, top: `${arm.name} = PWM(Pin(${pin}), freq=50)`,
      ...(!turn && { below: `def ${name}(motor, angle):  # ${COMMENTS.angle[names.lang]}\n    motor.duty_ns(500000 + angle * 2000000 // 180)` }),
      acts: [{ say: ACTS.turnTo, code: `${name}(${arm.name}, 90)` }, { say: ACTS.sweep, code: `for angle in range(0, 181):\n    ${name}(${arm.name}, angle)\n    ${code}`, include }],
    };
  }
  const arm = names.object('Servo', 'arm', [x.spot]);
  const pin = names.pin(x.spot, 'SERVO_PIN');
  const angle = names.local('angle');
  return {
    include: [header('Servo.h', names.read.desk.board.chip.family)], object: arm, top: `Servo ${arm.name};`, setup: `${arm.name}.attach(${pin});`,
    acts: [{ say: ACTS.turnTo, code: `${arm.name}.write(90);` }, { say: ACTS.sweep, code: `for (int ${angle} = 0; ${angle} <= 180; ${angle}++) {\n  ${arm.name}.write(${angle});\n  delay(15);\n}` }, { say: ACTS.angle, value: `${arm.name}.read()`, into: ['int', names.local('angle')] }],
  };
};

/** Parts that want more than a 0 or a 1 on their pins. */
const speaks = (part: Part): boolean => part.on.some((x) => /^(?:mosi|miso|sck|sda|scl|tx|rx|trigger|echo|pixels|dht|onewire|ir|servo)$/.test(x.hang.does[0]!) || /^(?:shift-|step-driver|h-bridges|half-bridges|tm1637|hx711|hd44780|encoder|mfrc522|sd-card)/.test(x.hang.job));

/** Things that are switched: lights, relays, motors behind a transistor, buzzers that sound by themselves. */
function switched(part: Part, names: Names): Kit | undefined {
  const outs = part.on.filter((x) => /^(?:light|sound|gate|motor|drive|select)$/.test(x.hang.does[0]!) && !/\.(?:reset|off|mode|protect)$/.test(x.hang.job));
  if (!outs.length || outs.length > 8 || speaks(part)) return undefined;
  const several = outs.length > 1;
  const { python, desk } = names.read;
  const kit: Kit = { acts: [] };
  const [top, setup]: [string[], string[]] = [[], []];
  const words: string[] = [];
  for (const { spot, hang } of outs) {
    const item = (hang.load ?? hang).item;
    const light = hang.does[0] === 'light' || item.category === 'led';
    const tones = item.category === 'sound' && !/active/.test(item.id);
    const lights = [...desk.spots.values()].filter((s) => s.hangs.some((h) => h.does[0] === 'light')).length;
    const base = light && !several && lights > 1 ? `${upper(desk.names.get((hang.load ?? hang).placed.uid)?.en ?? 'LED').replace(/_?LED_?/, '_').replace(/^_|_$/g, '') || 'LED2'}_PIN` : baseFor(hang, several);
    const [on, off] = hang.low ? ['LOW', 'HIGH'] : ['HIGH', 'LOW'];
    const pin = names.pin(spot, base);
    words.push(pin);
    const label = (say: Text) => (several ? ACTS.pin(hang.pin.label ?? hang.pin.id, say) : say);
    const pwm = desk.board.chip.pins.get(spot.n)?.pwm ?? false;
    if (python) {
      const sound = tones ? names.made(/^PWM/, 'buzzer', [spot]) : undefined;
      if (sound) {
        kit.include = ['machine.Pin', 'machine.PWM'];
        top.push(...(sound.there ? [] : [`${sound.name} = PWM(Pin(${pin}), freq=1000, duty_u16=0)`]));
        const { code, include } = rest(names, 0.2);
        kit.acts.push({ say: ACTS.toneTime, code: `${sound.name}.freq(1000)\n${sound.name}.duty_u16(32768)\n${code}\n${sound.name}.duty_u16(0)`, include }, { say: ACTS.tone, code: `${sound.name}.freq(1000)\n${sound.name}.duty_u16(32768)` }, { say: ACTS.silence, code: `${sound.name}.duty_u16(0)` });
        continue;
      }
      const dim = names.made(/^PWM/, '', [spot]);
      if (dim.there) {
        kit.acts.push({ say: label(ACTS.halfPower), code: `${dim.name}.duty_u16(32768)` }, { say: label(light ? ACTS.off : ACTS.close), code: `${dim.name}.duty_u16(${hang.low ? 65535 : 0})` });
        continue;
      }
      const it = names.made(/^Pin$/, several ? base.replace(/_PIN$/, '').toLowerCase() : light ? 'led' : base.replace(/_PIN$/, '').toLowerCase(), [spot]);
      kit.include = ['machine.Pin'];
      top.push(...(it.there ? [] : [`${it.name} = Pin(${pin}, Pin.OUT${hang.low ? ', value=1' : ''})`]));
      const { code, include } = rest(names, 0.5);
      const [up, down] = hang.low ? ['off', 'on'] : ['on', 'off'];
      kit.acts.push({ say: label(light ? ACTS.on : ACTS.open), code: `${it.name}.${up}()` }, { say: label(light ? ACTS.off : ACTS.close), code: `${it.name}.${down}()` });
      if (!several) kit.acts.push(...(light ? [{ say: ACTS.blink, code: `${it.name}.${up}()\n${code}\n${it.name}.${down}()\n${code}`, include }] : []), { say: light ? ACTS.toggle : ACTS.change, code: `${it.name}.value(not ${it.name}.value())` });
      continue;
    }
    // tone() makes the pin an output itself.
    if (!tones) setup.push(`pinMode(${pin}, OUTPUT);`);
    if (tones) kit.acts.push({ say: ACTS.toneTime, code: `tone(${pin}, 1000, 200);` }, { say: ACTS.tone, code: `tone(${pin}, 1000);` }, { say: ACTS.silence, code: `noTone(${pin});` });
    else {
      kit.acts.push({ say: label(light ? ACTS.on : item.category === 'sound' ? ACTS.sound : ACTS.open), code: `digitalWrite(${pin}, ${on});` }, { say: label(light ? ACTS.off : item.category === 'sound' ? ACTS.silence : ACTS.close), code: `digitalWrite(${pin}, ${off});` });
      if (several) continue;
      const wait = item.category === 'sound' ? 100 : 500;
      if (light || item.category === 'sound') kit.acts.push({ say: light ? ACTS.blink : ACTS.beep, code: `digitalWrite(${pin}, ${on});\ndelay(${wait});\ndigitalWrite(${pin}, ${off});${light ? `\ndelay(${wait});` : ''}` });
      if (pwm && (light || hang.does[0] === 'gate' || hang.does[0] === 'motor' || /mosfet|aod4184/.test(item.id)) && item.category !== 'sound') kit.acts.push({ say: light ? ACTS.half : ACTS.halfPower, code: `analogWrite(${pin}, 128);` });
      if (item.category !== 'sound') kit.acts.push({ say: light ? ACTS.toggle : ACTS.change, code: `digitalWrite(${pin}, !digitalRead(${pin}));` });
    }
  }
  if (!python && several && words.length === 3 && outs.every((x) => x.hang.does[0] === 'light' && /^(?:Red|Green|Blue)$/.test(x.hang.pin.functions?.[0] ?? '') && desk.board.chip.pins.get(x.spot.n)?.pwm)) {
    const way = (c: string, n: number) => outs.flatMap((x, i) => (x.hang.pin.functions?.[0] === c ? [`analogWrite(${words[i]}, ${x.hang.low ? 255 - n : n});`] : []));
    kit.acts.unshift({ say: ACTS.color, code: [...way('Red', 255), ...way('Green', 80), ...way('Blue', 0)].join('\n') });
  }
  return { ...kit, ...(top.length && { top: top.join('\n') }), ...(setup.length && { setup: setup.join('\n') }) };
}

const button: Maker = (part, names) => {
  const [x] = doing(part, 'button');
  if (!x || part.on.some((o) => /^(?:sense|analog|light)$/.test(o.hang.does[0]!))) return undefined;
  const { python, desk } = names.read;
  const pin = names.pin(x.spot, 'BUTTON_PIN');
  const { low } = x.hang;
  const held = low ? x.spot.up : x.spot.down;
  if (python) {
    const key = names.made(/^Pin$/, 'button', [x.spot]);
    const pull = held || x.spot.pin.kind !== 'io' ? '' : `, Pin.PULL_${low ? 'UP' : 'DOWN'}`;
    return { include: ['machine.Pin'], object: key, top: `${key.name} = Pin(${pin}, Pin.IN${pull})`, acts: [{ say: ACTS.whenPressed, code: `if ${key.name}.value() == ${low ? 0 : 1}:\n    print("${names.lang === 'tr' ? 'Basıldı' : 'Pressed'}")$0` }, { say: ACTS.pressed, value: `${key.name}.value() == ${low ? 0 : 1}`, into: ['', names.local('pressed')] }] };
  }
  const pull = held || x.spot.pin.kind !== 'io' ? 'INPUT' : low ? 'INPUT_PULLUP' : /^(?:esp32|rp2040)$/.test(desk.board.chip.family) ? 'INPUT_PULLDOWN' : 'INPUT';
  const pressed = `digitalRead(${pin}) == ${low ? 'LOW' : 'HIGH'}`;
  return { setup: `pinMode(${pin}, ${pull});`, acts: [{ say: ACTS.whenPressed, code: `if (${pressed}) {\n  $0\n}` }, { say: ACTS.pressed, value: pressed, into: ['bool', names.local('pressed')] }] };
};

/** Sensors with a 0 or 1, and those that give a voltage. A module may have both, and a button too. */
const senses: Maker = (part, names) => {
  // What a driver gives out is not for the program.
  const all = part.on.filter((x) => /^(?:sense|analog|button)$/.test(x.hang.does[0]!) && !/^(?:pull-|relays|h-bridges|half-bridges).*\.out/.test(x.hang.job));
  if (!all.length || all.length > 8 || speaks(part)) return undefined;
  const { python, desk } = names.read;
  const kit: Kit = { acts: [] };
  const [top, setup]: [string[], string[]] = [[], []];
  const most = python ? 65535 : 2 ** desk.board.chip.adcBits - 1;
  for (const { spot, hang } of all.sort((a, b) => Number(b.hang.does[0] === 'analog') - Number(a.hang.does[0] === 'analog'))) {
    const several = all.length > 1;
    const base = baseFor(hang, several);
    const label = (say: Text) => (several ? ACTS.pin(hang.pin.label ?? hang.pin.id, say) : say);
    const pin = names.pin(spot, base);
    const own = base.replace(/_PIN$/, '').toLowerCase();
    if (hang.does[0] === 'analog') {
      const into = names.local('reading');
      if (python) {
        const it = names.made(/^ADC/, own, [spot]);
        kit.include = ['machine.Pin', 'machine.ADC'];
        if (!it.there) top.push(`${it.name} = ADC(Pin(${pin}))`);
        kit.acts.push({ say: label(fill(ACTS.readValue, most)), value: `${it.name}.read_u16()`, into: ['', into] }, { say: label(ACTS.percent), value: `${it.name}.read_u16() * 100 // 65535`, into: ['', names.local('percent')] });
      } else kit.acts.push({ say: label(fill(ACTS.readValue, most)), value: `analogRead(${pin})`, into: ['int', into] }, { say: label(ACTS.percent), value: `map(analogRead(${pin}), 0, ${most}, 0, 100)`, into: ['int', names.local('percent')] });
      continue;
    }
    const pressed = hang.does[0] === 'button' || /button/i.test(hang.pin.functions?.join() ?? '');
    const on = hang.low || pressed ? 0 : 1;
    const [when, is] = pressed ? [ACTS.whenPressed, ACTS.pressed] : [ACTS.whenSensed, ACTS.sensed];
    if (python) {
      const it = names.made(/^Pin$/, own, [spot]);
      kit.include = [...(kit.include ?? []), 'machine.Pin'];
      if (!it.there) top.push(`${it.name} = Pin(${pin}, Pin.IN${pressed ? ', Pin.PULL_UP' : ''})`);
      kit.acts.push({ say: label(when), code: `if ${it.name}.value() == ${on}:\n    print("${names.lang === 'tr' ? 'Şimdi' : 'Now'}")$0` }, { say: label(is), value: `${it.name}.value() == ${on}`, into: ['', names.local('found')] });
      continue;
    }
    setup.push(`pinMode(${pin}, ${pressed && spot.pin.kind === 'io' ? 'INPUT_PULLUP' : 'INPUT'});`);
    const test = `digitalRead(${pin}) == ${on ? 'HIGH' : 'LOW'}`;
    kit.acts.push({ say: label(when), code: `if (${test}) {\n  $0\n}` }, { say: label(is), value: test, into: ['bool', names.local('found')] });
  }
  return { ...kit, ...(top.length && { top: top.join('\n') }), ...(setup.length && { setup: setup.join('\n') }) };
};

const ranger: Maker = (part, names) => {
  const [trig, echo] = [doing(part, 'trigger')[0]?.spot, doing(part, 'echo')[0]?.spot];
  if (!trig || !echo) return undefined;
  const into: [string, string] = [names.read.python ? '' : 'int', names.local('centimeters')];
  if (names.read.python) {
    const it = names.made(/^HCSR04/, 'ranger', [trig, echo]);
    return { include: ['hcsr04.HCSR04'], object: it, top: `${it.name} = HCSR04(trigger_pin=${names.pin(trig, 'TRIG_PIN')}, echo_pin=${names.pin(echo, 'ECHO_PIN')})`, acts: [{ say: ACTS.distance, value: `${it.name}.distance_cm()`, into }, { say: ACTS.near, code: `if ${it.name}.distance_cm() < 20:\n    print("${names.lang === 'tr' ? 'Yakın' : 'Close'}")$0` }] };
  }
  const there = names.measures(trig, echo);
  const measure = there ?? `${names.fresh('readDistance')}()`;
  const acts: Act[] = [{ say: ACTS.distance, value: measure, into }, { say: ACTS.near, code: `if (${measure} < 20) {\n  $0\n}` }];
  if (there) return { acts };
  const [a, b] = [names.pin(trig, 'TRIG_PIN'), names.pin(echo, 'ECHO_PIN')];
  return { setup: `pinMode(${a}, OUTPUT);\npinMode(${b}, INPUT);`, below: `int ${measure} {\n  digitalWrite(${a}, HIGH);\n  delayMicroseconds(10);\n  digitalWrite(${a}, LOW);\n  return pulseIn(${b}, HIGH, 30000) / 58;  // ${COMMENTS.sound[names.lang]}\n}`, acts };
};

const dht: Maker = (part, names) => {
  const [x] = doing(part, 'dht');
  if (!x) return undefined;
  const type = /dht11/.test(part.item.id) ? 'DHT11' : 'DHT22';
  if (names.read.python) {
    const it = names.made(/^DHT/, 'climate', [x.spot]);
    return { include: ['machine.Pin', `dht.${type}`], object: it, top: `${it.name} = ${type}(Pin(${names.pin(x.spot, 'DHT_PIN')}))`, acts: [{ say: ACTS.temperature, code: `${it.name}.measure()\n${names.local('degrees')} = ${it.name}.temperature()` }, { say: ACTS.humidity, code: `${it.name}.measure()\n${names.local('humidity')} = ${it.name}.humidity()` }] };
  }
  const it = names.object('DHT', 'climate', [x.spot]);
  return { include: ['DHT.h'], object: it, top: `DHT ${it.name}(${names.pin(x.spot, 'DHT_PIN')}, ${type});`, setup: `${it.name}.begin();`, acts: [{ say: ACTS.temperature, value: `${it.name}.readTemperature()`, into: ['float', names.local('temperature')] }, { say: ACTS.humidity, value: `${it.name}.readHumidity()`, into: ['float', names.local('humidity')] }] };
};

const onewire: Maker = (part, names) => {
  const [x] = doing(part, 'onewire');
  if (!x) return undefined;
  const pin = () => names.pin(x.spot, 'THERMO_PIN');
  const degrees = names.local('degrees');
  if (names.read.python) {
    const it = names.made(/^OneWire/, 'thermometer', [x.spot]);
    const { code, include } = rest(names, 0.75);
    return { include: ['machine.Pin', 'onewire.OneWire', 'ds18x20.DS18X20'], object: it, top: `${it.name} = DS18X20(OneWire(Pin(${pin()})))`, acts: [{ say: ACTS.temperature, code: `${it.name}.convert_temp()\n${code}\n${degrees} = ${it.name}.read_temp(${it.name}.scan()[0])`, include }] };
  }
  const line = names.object('OneWire', 'thermoLine', [x.spot]);
  const it = names.object('DallasTemperature', 'thermometer');
  return { include: ['OneWire.h', 'DallasTemperature.h'], object: it, top: `${line.there ? '' : `OneWire ${line.name}(${pin()});\n`}DallasTemperature ${it.name}(&${line.name});`, setup: `${it.name}.begin();`, acts: [{ say: ACTS.temperature, code: `${it.name}.requestTemperatures();\nfloat ${degrees} = ${it.name}.getTempCByIndex(0);` }] };
};

const ir: Maker = (part, names) => {
  const [x] = doing(part, 'ir');
  if (!x || names.read.python) return undefined;
  const key = names.local('key');
  return { include: ['IRremote.hpp'], setup: `IrReceiver.begin(${names.pin(x.spot, 'IR_PIN')});`, acts: [{ say: ACTS.remote, code: `if (IrReceiver.decode()) {\n  int ${key} = IrReceiver.decodedIRData.command;\n  $0\n  IrReceiver.resume();\n}` }] };
};

const pixels: Maker = (part, names) => {
  const spot = part.own === 'color' ? part.on[0]?.spot : doing(part, 'pixels')[0]?.spot;
  if (!spot) return undefined;
  const count = part.own ? 1 : itemLights(part.item, part.placed.props).length || 8;
  if (names.read.pins.asks.some((a) => a.by.startsWith('FastLED') && a.pins.some((p) => p.pin === spot.n))) return { object: { name: 'FastLED', of: 'FastLED', there: true }, acts: [{ say: ACTS.dark, code: 'FastLED.clear();\nFastLED.show();' }] };
  if (names.read.python) {
    const it = names.made(/^NeoPixel/, 'lights', [spot]);
    const paint = (color: string) => `${it.name}.fill((${color}))\n${it.name}.write()`;
    return { include: ['machine.Pin', 'neopixel.NeoPixel'], object: it, top: `${it.name} = NeoPixel(Pin(${names.pin(spot, 'LIGHTS_PIN')}), ${count})`, acts: [{ say: ACTS.color, code: paint('0, 60, 120') }, ...(count > 1 ? [{ say: ACTS.pixel, code: `${it.name}[0] = (120, 40, 0)\n${it.name}.write()` }] : []), { say: ACTS.dark, code: paint('0, 0, 0') }] };
  }
  const it = names.object('Adafruit_NeoPixel', 'lights', [spot]);
  const { name } = it;
  return {
    include: ['Adafruit_NeoPixel.h'], object: it, top: `Adafruit_NeoPixel ${name}(${count}, ${names.pin(spot, 'LIGHTS_PIN')}, NEO_GRB + NEO_KHZ800);`, setup: `${name}.begin();\n${name}.setBrightness(60);`,
    acts: [{ say: ACTS.color, code: `${name}.fill(${name}.Color(0, 120, 255));\n${name}.show();` }, ...(count > 1 ? [{ say: ACTS.pixel, code: `${name}.setPixelColor(0, ${name}.Color(255, 80, 0));\n${name}.show();` }] : []), { say: ACTS.dark, code: `${name}.clear();\n${name}.show();` }],
  };
};

const digits: Maker = (part, names) => {
  const [clock, data] = [jobOn(part, /^tm1637\.clock/), jobOn(part, /^tm1637\.data/)];
  if (!clock || !data) return undefined;
  if (names.read.python) {
    const it = names.made(/^TM1637/, 'digits', [clock, data]);
    return { include: ['machine.Pin', 'tm1637.TM1637'], object: it, top: `${it.name} = TM1637(clk=Pin(${names.pin(clock, 'CLK_PIN')}), dio=Pin(${names.pin(data, 'DIO_PIN')}))`, acts: [{ say: ACTS.writeNumber, code: `${it.name}.number(42)` }] };
  }
  const it = names.object('TM1637Display', 'digits', [clock, data]);
  return { include: ['TM1637Display.h'], object: it, top: `TM1637Display ${it.name}(${names.pin(clock, 'CLK_PIN')}, ${names.pin(data, 'DIO_PIN')});`, setup: `${it.name}.setBrightness(4);`, acts: [{ say: ACTS.writeNumber, code: `${it.name}.showNumberDec(42);` }, { say: ACTS.clear, code: `${it.name}.clear();` }] };
};

const matrix: Maker = (part, names) => {
  const [data, clock, select] = [jobOn(part, /^max7219\.data/), jobOn(part, /^max7219\.clock/), jobOn(part, /^max7219\.select/)];
  if (!data || !clock || !select || names.read.python) return undefined;
  const it = names.object('LedControl', 'matrix', [data, clock, select]);
  const numbers = /digit/.test(part.item.id);
  return {
    include: ['LedControl.h'], object: it, top: `LedControl ${it.name}(${names.pin(data, 'DIN_PIN')}, ${names.pin(clock, 'CLK_PIN')}, ${names.pin(select, 'CS_PIN')}, ${/4in1/.test(part.item.id) ? 4 : 1});`, setup: `${it.name}.shutdown(0, false);\n${it.name}.setIntensity(0, 4);\n${it.name}.clearDisplay(0);`,
    acts: [numbers ? { say: ACTS.writeNumber, code: `${it.name}.setDigit(0, 0, 7, false);` } : { say: ACTS.dot, code: `${it.name}.setLed(0, 2, 3, true);` }, { say: ACTS.clear, code: `${it.name}.clearDisplay(0);` }],
  };
};

const letters: Maker = (part, names) => {
  const { lang } = names;
  const hello = lang === 'tr' ? 'Merhaba' : 'Hello';
  const [, wide = '16', high = '2'] = /lcd(\d\d)(\d\d)/.exec(part.item.id) ?? [];
  const as = part.item.works?.as;
  const acts = (n: string): Act[] => [{ say: ACTS.write, code: `${n}.setCursor(0, 0);\n${n}.print("${hello}");` }, { say: ACTS.writeNumber, code: `${n}.setCursor(0, 1);\n${n}.print(42);` }, { say: ACTS.clear, code: `${n}.clear();` }];
  if (as === 'hd44780-i2c' && part.bus) {
    const address = hex(part.bus.address ?? 0x27);
    if (names.read.python) {
      const there = /^(\w+)\s*=\s*I2cLcd\(/m.exec(names.read.source)?.[1];
      const name = there ?? names.fresh('lcd');
      const i2c = there ? { name: '', line: '' } : busPython(names, part.bus);
      return { include: ['machine.Pin', 'machine.I2C', 'machine_i2c_lcd.I2cLcd'], object: { name, of: 'I2cLcd', there: !!there }, top: `${i2c.line}${name} = I2cLcd(${i2c.name}, ${address}, ${Number(high)}, ${Number(wide)})`, acts: [{ say: ACTS.write, code: `${name}.move_to(0, 0)\n${name}.putstr("${hello}")` }, { say: ACTS.writeNumber, code: `${name}.move_to(0, 1)\n${name}.putstr(str(42))` }, { say: ACTS.clear, code: `${name}.clear()` }] };
    }
    const it = names.object('LiquidCrystal_I2C', 'lcd', [], part.bus.address);
    return { include: ['Wire.h', 'LiquidCrystal_I2C.h'], object: it, top: `LiquidCrystal_I2C ${it.name}(${address}, ${Number(wide)}, ${Number(high)});`, setup: `${wire(names, part.bus)}\n${it.name}.init();\n${it.name}.backlight();`, acts: acts(it.name) };
  }
  if (as !== 'hd44780' || names.read.python) return undefined;
  const pins = [jobOn(part, /\.select$/), jobOn(part, /\.enable$/), ...['D4', 'D5', 'D6', 'D7'].map((d) => part.on.find((x) => x.hang.pin.id === d)?.spot)];
  if (pins.some((p) => !p)) return undefined;
  const it = names.object('LiquidCrystal', 'lcd', pins as Spot[]);
  return { include: ['LiquidCrystal.h'], object: it, top: `LiquidCrystal ${it.name}(${pins.map((p) => p!.word).join(', ')});  // RS, E, D4, D5, D6, D7`, setup: `${it.name}.begin(${Number(wide)}, ${Number(high)});`, acts: acts(it.name) };
};

const scale: Maker = (part, names) => {
  const [data, clock] = [jobOn(part, /^hx711\.data/), jobOn(part, /^hx711\.clock/)];
  if (!data || !clock || names.read.python) return undefined;
  const it = names.object('HX711', 'scale', [data, clock]);
  return { include: ['HX711.h'], object: it, top: `HX711 ${it.name};`, setup: `${it.name}.begin(${names.pin(data, 'DT_PIN')}, ${names.pin(clock, 'SCK_PIN')});`, acts: [{ say: ACTS.weight, value: `${it.name}.get_units(5)`, into: ['float', names.local('weight')] }] };
};

const reader: Maker = (part, names) => {
  const [select, reset] = [jobOn(part, /^mfrc522\.select/), jobOn(part, /^mfrc522\.reset/)];
  if (!select || names.read.python) return undefined;
  const it = names.object('MFRC522', 'reader', [select]);
  return { include: ['SPI.h', 'MFRC522.h'], object: it, top: `MFRC522 ${it.name}(${names.pin(select, 'SS_PIN')}, ${reset ? names.pin(reset, 'RST_PIN') : 'MFRC522::UNUSED_PIN'});`, setup: `SPI.begin();\n${it.name}.PCD_Init();`, acts: [{ say: ACTS.card, code: `if (${it.name}.PICC_IsNewCardPresent() && ${it.name}.PICC_ReadCardSerial()) {\n  $0\n}` }] };
};

const encoder: Maker = (part, names) => {
  const [a, b] = [jobOn(part, /^encoder\.a$/), jobOn(part, /^encoder\.b$/)];
  if (!a || !b || names.read.python) return undefined;
  const it = names.object('Encoder', 'knob', [a, b]);
  return { include: ['Encoder.h'], object: it, top: `Encoder ${it.name}(${names.pin(a, 'CLK_PIN')}, ${names.pin(b, 'DT_PIN')});`, acts: [{ say: ACTS.position, value: `${it.name}.read() / 4`, into: ['long', names.local('position')] }] };
};

const keypad: Maker = (part, names) => {
  if (!/keypad/.test(part.item.id) || names.read.python) return undefined;
  const line = (letter: string) => part.on.filter((x) => new RegExp(`^${letter}\\d$`).test(x.hang.pin.id)).sort((a, b) => a.hang.pin.id.localeCompare(b.hang.pin.id)).map((x) => x.spot);
  const [rows, columns] = [line('R'), line('C')];
  if (rows.length !== 4 || columns.length < 3) return undefined;
  const it = names.object('Keypad', 'pad', [...rows, ...columns]);
  const key = names.local('key');
  const signs = ['123A', '456B', '789C', '*0#D'].map((r) => `{${[...r.slice(0, columns.length)].map((c) => `'${c}'`).join(', ')}}`);
  const [keys, r, c] = [names.fresh('KEYS'), names.fresh('rowPins'), names.fresh('colPins')];
  return {
    include: ['Keypad.h'], object: it, top: `char ${keys}[4][${columns.length}] = {${signs.join(', ')}};\nbyte ${r}[4] = {${rows.map((s) => s.word).join(', ')}};\nbyte ${c}[${columns.length}] = {${columns.map((s) => s.word).join(', ')}};\nKeypad ${it.name}(makeKeymap(${keys}), ${r}, ${c}, 4, ${columns.length});`,
    acts: [{ say: ACTS.key, code: `char ${key} = ${it.name}.getKey();\nif (${key}) {\n  $0\n}` }],
  };
};

/** Two inputs make a motor turn forwards and backwards. Where the driver has a pin for the speed, it counts too. */
const driver: Maker = (part, names) => {
  const { item } = part;
  const as = item.works?.as;
  if (as !== 'h-bridges' && as !== 'half-bridges') return undefined;
  const { python } = names.read;
  const pins = (item.works!.pins ?? {}) as Record<string, string | readonly string[]>;
  const at = (id: string | undefined) => part.on.find((x) => x.hang.pin.id === id)?.spot;
  const [inputs, on, speed] = ['in', 'on', 'speed'].map((x) => [pins[x] ?? []].flat()) as [string[], string[], string[]];
  // Two half bridges that share one pin for the speed, or a pin that wakes the whole driver.
  const each = on.length === inputs.length && on.length > 2;
  const top: string[] = [];
  const setup: string[] = [];
  const made = new Map<string, string>();
  const word = (id: string, how: 'way' | 'speed' | 'wake'): string => {
    const spot = at(id)!;
    const known = made.get(spot.word);
    if (known) return known;
    let name = names.pin(spot, `${upper(id)}_PIN`);
    if (python) {
      const it = names.made(how === 'speed' ? /^PWM/ : /^Pin$/, upper(id).toLowerCase(), [spot]);
      if (!it.there) top.push(how === 'speed' ? `${it.name} = PWM(Pin(${name}), freq=1000)` : `${it.name} = Pin(${name}, Pin.OUT${how === 'wake' ? ', value=1' : ''})`);
      name = it.name;
    } else setup.push(`pinMode(${name}, OUTPUT);`, ...(how === 'wake' ? [`digitalWrite(${name}, HIGH);`] : []));
    made.set(spot.word, name);
    return name;
  };
  const acts: Act[] = [];
  for (let i = 0; i + 1 < inputs.length; i += 2) {
    const [a, b] = [inputs[i]!, inputs[i + 1]!];
    if (!at(a) || !at(b)) continue;
    const [one, two] = [word(a, 'way'), word(b, 'way')];
    const own = each ? on[i] : speed[i / 2];
    const power = own && at(own) ? word(own, 'speed') : undefined;
    const set = (pin: string, up: boolean) => (python ? `${pin}.${up ? 'on' : 'off'}()` : `digitalWrite(${pin}, ${up ? 'HIGH' : 'LOW'});`);
    const go = (first: boolean, second: boolean, full: number) => [set(one, first), set(two, second), ...(power ? [python ? `${power}.duty_u16(${full * 257})` : `analogWrite(${power}, ${full});`] : [])].join('\n');
    const say = (act: Text) => (inputs.length > 2 ? ACTS.pin(`Motor ${'AB'[i / 2] ?? i / 2 + 1}`, act) : act);
    acts.push({ say: say(ACTS.forward), code: go(true, false, 200) }, { say: say(ACTS.backward), code: go(false, true, 200) }, { say: say(ACTS.stop), code: go(false, false, 0) });
  }
  if (!acts.length) return undefined;
  if (!each) for (const x of on) if (at(x)) word(x, 'wake');
  return { ...(python && { include: ['machine.Pin', 'machine.PWM'], top: top.join('\n') }), ...(setup.length && { setup: setup.join('\n') }), acts };
};

const stepper: Maker = (part, names) => {
  const [step, way] = [jobOn(part, /^step-driver\.step$/), jobOn(part, /^step-driver\.direction$/)];
  if (names.read.python) {
    if (!step || !way) return undefined;
    const [one, turn] = [names.made(/^Pin$/, 'step', [step]), names.made(/^Pin$/, 'direction', [way])];
    const go = (to: string) => `${turn.name}.${to}()\nfor i in range(200):\n    ${one.name}.on()\n    ${one.name}.off()\n    time.sleep_ms(2)`;
    return { include: ['machine.Pin'], top: [...(one.there ? [] : [`${one.name} = Pin(${names.pin(step, 'STEP_PIN')}, Pin.OUT)`]), ...(turn.there ? [] : [`${turn.name} = Pin(${names.pin(way, 'DIR_PIN')}, Pin.OUT)`])].join('\n'), acts: [{ say: ACTS.steps, code: go('on'), include: ['time'] }, { say: ACTS.stepsBack, code: go('off'), include: ['time'] }] };
  }
  if (step && way) {
    const it = names.object('AccelStepper', 'stepper', [step, way]);
    return { include: ['AccelStepper.h'], object: it, top: `AccelStepper ${it.name}(AccelStepper::DRIVER, ${names.pin(step, 'STEP_PIN')}, ${names.pin(way, 'DIR_PIN')});`, setup: `${it.name}.setMaxSpeed(500);\n${it.name}.setAcceleration(400);`, acts: [{ say: ACTS.steps, code: `${it.name}.move(200);\n${it.name}.runToPosition();` }, { say: ACTS.stepsBack, code: `${it.name}.move(-200);\n${it.name}.runToPosition();` }] };
  }
  if (!/uln2003/.test(part.item.id)) return undefined;
  const coils = ['IN1', 'IN3', 'IN2', 'IN4'].map((id) => part.on.find((x) => x.hang.pin.id === id)?.spot);
  if (coils.some((c) => !c)) return undefined;
  const there = names.object('AccelStepper', '', coils as Spot[]);
  if (there.there) return { object: there, acts: [{ say: ACTS.turn, code: `${there.name}.move(512);\n${there.name}.runToPosition();` }, { say: ACTS.back, code: `${there.name}.move(-512);\n${there.name}.runToPosition();` }] };
  const it = names.object('Stepper', 'stepper', coils as Spot[]);
  return { include: ['Stepper.h'], object: it, top: `Stepper ${it.name}(2048, ${coils.map((c) => c!.word).join(', ')});  // IN1, IN3, IN2, IN4`, setup: `${it.name}.setSpeed(10);`, acts: [{ say: ACTS.turn, code: `${it.name}.step(512);` }, { say: ACTS.back, code: `${it.name}.step(-512);` }] };
};

const MAKERS: Maker[] = [aboard, servo, ranger, dht, onewire, ir, pixels, digits, matrix, letters, snake, canvas, chip, radio, shifts, scale, reader, encoder, keypad, driver, stepper, stranger, button, senses, switched];

/** What the program can do with a part, or undefined for those that only the ready blocks know. */
export function kitFor(part: Part, read: Read, lang: 'tr' | 'en'): Kit | undefined {
  for (const make of read.desk.board.chip.family === 'linux' ? makersPi(read.source) : read.desk.board.chip.family === 'microbit' ? makersSchool : MAKERS) {
    const names = new Names(read, lang);
    const kit = make(part, names);
    if (!kit?.acts.length) continue;
    const top = [...names.top, ...(kit.top && !kit.object?.there ? [kit.top] : [])].join('\n');
    const { top: _, ...rest } = kit;
    return { ...rest, ...(top && { top }) };
  }
  return undefined;
}
