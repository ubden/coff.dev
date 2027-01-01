import { ACTS } from '../texts-links-code.ts';
import { doing, jobOn, type Act, type Kit, type Maker, type Names } from './links-kit.ts';

/** What a program on a Raspberry Pi can do with a part. Its Python has gpiozero, which knows most parts by their name. */

/** `sleep(…)`, or `time.sleep(…)` where the program has the whole module. */
const rest = ({ read }: Names, seconds: number): { code: string; include: string[] } => (/^\s*import\s+(?:[\w., ]*\b)?time\b(?!\s+as\b)/m.test(read.source) ? { code: `time.sleep(${seconds})`, include: ['time'] } : { code: `sleep(${seconds})`, include: ['time.sleep'] });

const servo: Maker = (part, names) => {
  const [x] = doing(part, 'servo');
  if (!x) return undefined;
  const arm = names.made(/^AngularServo$/, 'arm', [x.spot]);
  const { code, include } = rest(names, 0.02);
  return {
    include: ['gpiozero.AngularServo'],
    object: arm,
    // The widths that most small servos need for the whole half turn.
    top: `${arm.name} = AngularServo(${names.pin(x.spot, 'SERVO_PIN')}, min_angle=0, max_angle=180, min_pulse_width=0.0005, max_pulse_width=0.0025)`,
    acts: [{ say: ACTS.turnTo, code: `${arm.name}.angle = 90` }, { say: ACTS.sweep, code: `for angle in range(0, 181):\n    ${arm.name}.angle = angle\n    ${code}`, include }, { say: ACTS.angle, value: `${arm.name}.angle`, into: ['', names.local('angle')] }],
  };
};

const ranger: Maker = (part, names) => {
  const [trig, echo] = [doing(part, 'trigger')[0], doing(part, 'echo')[0]];
  if (!trig || !echo || trig.spot === echo.spot) return undefined;
  const it = names.made(/^DistanceSensor$/, 'sensor', [trig.spot, echo.spot]);
  const cm = `${it.name}.distance * 100`;
  return {
    include: ['gpiozero.DistanceSensor'],
    object: it,
    top: `${it.name} = DistanceSensor(echo=${names.pin(echo.spot, 'ECHO_PIN')}, trigger=${names.pin(trig.spot, 'TRIG_PIN')}, max_distance=4)`,
    acts: [{ say: ACTS.distance, value: cm, into: ['', names.local('distance')] }, { say: ACTS.near, code: `if ${cm} < 20:\n    print("${names.lang === 'tr' ? 'Yakın' : 'Close'}")$0` }],
  };
};

/** Two inputs make a motor turn forwards and backwards. */
const driver: Maker = (part, names) => {
  const works = part.item.works;
  if (works?.as !== 'h-bridges' && works?.as !== 'half-bridges') return undefined;
  const pins = (works.pins ?? {}) as Record<string, string | readonly string[]>;
  const spots = (job: string) => [pins[job] ?? []].flat().map((id) => part.on.find((x) => x.hang.pin.id === id)?.spot);
  const [inputs, on, speed] = [spots('in'), spots('on'), spots('speed')];
  const each = on.length === inputs.length && on.length > 2;
  const top: string[] = [];
  const acts: Act[] = [];
  for (let i = 0; i + 1 < inputs.length; i += 2) {
    const [a, b, power] = [inputs[i], inputs[i + 1], each ? on[i] : speed[i / 2]];
    if (!a || !b) continue;
    const it = names.made(/^Motor$/, 'motor', [a, b]);
    if (!it.there) top.push(`${it.name} = Motor(${names.pin(a, '')}, ${names.pin(b, '')}${power ? `, enable=${names.pin(power, '')}` : ''})`);
    const say = (act: (typeof ACTS)['stop']) => (inputs.length > 2 ? ACTS.pin(`Motor ${'AB'[i / 2] ?? i / 2 + 1}`, act) : act);
    acts.push({ say: say(ACTS.forward), code: `${it.name}.forward(0.8)` }, { say: say(ACTS.backward), code: `${it.name}.backward(0.8)` }, { say: say(ACTS.stop), code: `${it.name}.stop()` });
  }
  const wake = each ? [] : on.flatMap((x) => x ?? []);
  for (const spot of wake) if (!names.made(/^(?:Digital)?OutputDevice$/, '', [spot]).there) top.push(`${names.fresh('awake')} = OutputDevice(${names.pin(spot, '')}, initial_value=True)`);
  return acts.length ? { include: ['gpiozero.Motor', ...(wake.length ? ['gpiozero.OutputDevice'] : [])], ...(top.length && { top: top.join('\n') }), acts } : undefined;
};

const wheel: Maker = (part, names) => {
  const [a, b] = [jobOn(part, /^encoder\.a$/), jobOn(part, /^encoder\.b$/)];
  if (!a || !b) return undefined;
  const it = names.made(/^RotaryEncoder$/, 'knob', [a, b]);
  return { include: ['gpiozero.RotaryEncoder'], object: it, top: `${it.name} = RotaryEncoder(${names.pin(a, '')}, ${names.pin(b, '')}, max_steps=0)`, acts: [{ say: ACTS.position, value: `${it.name}.steps`, into: ['', names.local('position')] }] };
};

const button: Maker = (part, names) => {
  const [x] = doing(part, 'button');
  if (!x || part.on.some((o) => /^(?:sense|analog|light)$/.test(o.hang.does[0]!))) return undefined;
  const { low } = x.hang;
  const it = names.made(/^Button$/, 'button', [x.spot]);
  // A resistor in the circuit holds the pin already, so the one inside is not needed.
  const held = low ? x.spot.up : x.spot.down;
  return {
    include: ['gpiozero.Button'],
    object: it,
    top: `${it.name} = Button(${names.pin(x.spot, 'BUTTON_PIN')}${held ? `, pull_up=None, active_state=${low ? 'False' : 'True'}` : low ? '' : ', pull_up=False'})`,
    acts: [{ say: ACTS.whenPressed, code: `if ${it.name}.is_pressed:\n    print("${names.lang === 'tr' ? 'Basıldı' : 'Pressed'}")$0` }, { say: ACTS.pressed, value: `${it.name}.is_pressed`, into: ['', names.local('pressed')] }],
  };
};

/** Things that are switched: lights, relays, motors behind a transistor, buzzers. */
const switched: Maker = (part, names) => {
  const outs = part.on.filter((x) => /^(?:light|sound|gate|motor|drive)$/.test(x.hang.does[0]!) && !/\./.test(x.hang.job.replace(/^\w+(?:-\w+)*\.(?:in|input|signal|gate|on)$/, '')));
  if (!outs.length || outs.length > 4 || outs.length < part.on.length) return undefined;
  const several = outs.length > 1;
  const kit: Kit = { acts: [], include: [] };
  const top: string[] = [];
  for (const { spot, hang } of outs) {
    const { item } = hang.load ?? hang;
    const label = (say: (typeof ACTS)['stop']) => (several ? ACTS.pin(hang.pin.label ?? hang.pin.id, say) : say);
    const pin = names.pin(spot, '');
    const make = (of: string, base: string, more = '') => {
      const it = names.made(new RegExp(`^${of}$`), base, [spot]);
      if (!it.there) top.push(`${it.name} = ${of}(${pin}${more})`);
      kit.include!.push(`gpiozero.${of}`);
      return it.name;
    };
    if (item.category === 'sound' && !/active/.test(item.id)) {
      const buzzer = make('TonalBuzzer', 'buzzer');
      const { code, include } = rest(names, 0.2);
      kit.acts.push({ say: label(ACTS.toneTime), code: `${buzzer}.play("A4")\n${code}\n${buzzer}.stop()`, include }, { say: label(ACTS.tone), code: `${buzzer}.play("A4")` }, { say: label(ACTS.silence), code: `${buzzer}.stop()` });
      continue;
    }
    const light = hang.does[0] === 'light' || item.category === 'led';
    const low = hang.low ? ', active_high=False' : '';
    const dim = light ? names.made(/^PWMLED$/, '', [spot]) : undefined;
    const it = dim?.there ? dim.name : light ? make('LED', several ? (hang.pin.functions?.[0] ?? hang.pin.id).toLowerCase().replace(/\W+/g, '_') : 'led', low) : item.category === 'sound' ? make('Buzzer', 'buzzer', low) : make('OutputDevice', /relay/.test(item.id) ? 'relay' : item.category === 'motor' ? 'motor' : 'power', low);
    kit.acts.push({ say: label(light ? ACTS.on : item.category === 'sound' ? ACTS.sound : ACTS.open), code: `${it}.on()` }, { say: label(light ? ACTS.off : item.category === 'sound' ? ACTS.silence : ACTS.close), code: `${it}.off()` });
    if (dim?.there) kit.acts.push({ say: label(ACTS.half), code: `${it}.value = 0.5` });
    if (several) continue;
    const { code, include } = rest(names, 0.5);
    if (light) kit.acts.push({ say: ACTS.blink, code: `${it}.on()\n${code}\n${it}.off()\n${code}`, include });
    kit.acts.push({ say: light ? ACTS.toggle : ACTS.change, code: `${it}.toggle()` });
  }
  return { ...kit, include: [...new Set(kit.include)], ...(top.length && { top: top.join('\n') }) };
};

/** Sensors that only say yes or no. A Raspberry Pi cannot measure a voltage by itself. */
const senses: Maker = (part, names) => {
  const [x, ...more] = part.on.filter((o) => /^(?:sense|button)$/.test(o.hang.does[0]!));
  if (!x || more.length) return undefined;
  const motion = /pir|sr501|sr505|rcwl|motion/.test(part.item.id);
  const of = motion ? 'MotionSensor' : 'DigitalInputDevice';
  const it = names.made(new RegExp(`^${of}$`), motion ? 'motion' : 'sensor', [x.spot]);
  const found = motion ? `${it.name}.motion_detected` : `${it.name}.is_active`;
  return {
    include: [`gpiozero.${of}`],
    object: it,
    top: `${it.name} = ${of}(${names.pin(x.spot, '')}${x.hang.low ? ', pull_up=True' : ''})`,
    acts: [{ say: ACTS.whenSensed, code: `if ${found}:\n    print("${names.lang === 'tr' ? 'Şimdi' : 'Now'}")$0` }, { say: ACTS.sensed, value: found, into: ['', names.local('found')] }],
  };
};

/** A program with RPi.GPIO stays with it: two libraries on one pin get in each other's way. */
const plain: Maker = (part, names) => {
  const [x, ...more] = part.on;
  const does = x?.hang.does[0];
  // The numbers of the header are not those of the chip.
  if (!x || more.length || /\bGPIO\.BOARD\b/.test(names.read.source)) return { acts: [] };
  const pin = names.pin(x.spot, '');
  const ready = names.read.pins.asks.some((a) => a.by === 'GPIO.setup' && a.pins.some((p) => p.pin === x.spot.n));
  const top = (how: string) => (ready ? {} : { top: `GPIO.setup(${pin}, ${how})` });
  const [on, off] = x.hang.low ? ['LOW', 'HIGH'] : ['HIGH', 'LOW'];
  if (/^(?:light|gate|motor|drive|sound)$/.test(does!)) {
    const light = does === 'light';
    return { ...top('GPIO.OUT'), acts: [{ say: light ? ACTS.on : ACTS.open, code: `GPIO.output(${pin}, GPIO.${on})` }, { say: light ? ACTS.off : ACTS.close, code: `GPIO.output(${pin}, GPIO.${off})` }, { say: light ? ACTS.toggle : ACTS.change, code: `GPIO.output(${pin}, not GPIO.input(${pin}))` }] };
  }
  if (!/^(?:button|sense)$/.test(does!)) return undefined;
  const key = does === 'button';
  const found = `GPIO.input(${pin}) == GPIO.${on}`;
  const pull = !key || (x.hang.low ? x.spot.up : x.spot.down) ? '' : `, pull_up_down=GPIO.PUD_${x.hang.low ? 'UP' : 'DOWN'}`;
  return { ...top(`GPIO.IN${pull}`), acts: [{ say: key ? ACTS.whenPressed : ACTS.whenSensed, code: `if ${found}:\n    print("${key ? (names.lang === 'tr' ? 'Basıldı' : 'Pressed') : names.lang === 'tr' ? 'Şimdi' : 'Now'}")$0` }, { say: key ? ACTS.pressed : ACTS.sensed, value: found, into: ['', names.local(key ? 'pressed' : 'found')] }] };
};

const ZERO: readonly Maker[] = [servo, ranger, driver, wheel, button, switched, senses];
export const makersPi = (source: string): readonly Maker[] => (/^\s*(?:import|from)\s+RPi\b/m.test(source) ? [plain] : ZERO);
