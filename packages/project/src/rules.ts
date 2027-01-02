import { jobOf, limitOf, listeners, propOf, suppliesOf, titleOf, type Item, type Led, type LimitName, type Pin, type Text } from '@coff/catalog';
import { Circuit, currentLimit, givesPower, diodesOf, isDiode, isSignal, ledLimit, ledsOf, sideOf, worst, type How, type Known, type Rail, type Stop } from './circuit.ts';
import { shopOhms } from './calc.ts';
import { feedersOf, feedOf } from './feed.ts';
import { isTwoFaced } from './lights.ts';
import { buildPieces, type Contact } from './nets.ts';
import { oneWireInputs } from './one-wire-input.ts';
import { usedHoles, type End, type Items, type Placed, type Project } from './project.ts';
import { max7219Milliamps } from './scan.ts';
import { signalsOf } from './signal.ts';
import { readSpice } from './spice-read.ts';
import { cutLine, emptyHalves } from './split.ts';

export interface Finding {
  rule: string;
  level: 'danger' | 'caution' | 'info';
  title: Text;
  text: Text;
  /** Pins to point at. */
  pins: End[];
}

export interface PowerUse {
  uid: string;
  name: Text;
  milliamps?: number;
  peak?: number;
}

export interface PowerBudget {
  uid: string;
  pin: string;
  name: Text;
  volts: number;
  /** Known only when the maker states it. */
  max?: number;
  /** Milliampere hours of a battery. */
  capacity?: number;
  uses: PowerUse[];
  /** While everything runs, and at most for a moment. */
  steady: number;
  total: number;
  /** The same without the motors that the program can hold back: their own supply only has to give what the program asks for. `least`: while only half of the servos turn, as in a robot that lifts one leg after the other. */
  sure: { steady: number; total: number; least: number };
  /** Items whose current the catalogue does not know. */
  unknown: number;
}

const t = (tr: string, en: string): Text => ({ tr, en });
const v = (n: number, lang: 'tr' | 'en'): string => (Math.round(n * 100) / 100).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US');
const end = (c: Contact): End => [c.placed.uid, c.pin.id];
/** What the user calls it, or else the everyday name. */
export const nameOf = (p: Placed, item: Item): Text => (p.name === undefined ? titleOf(item) : { tr: p.name, en: p.name });
const name = (c: Contact): Text => nameOf(c.placed, c.item);
const has = (c: Contact, f: string): boolean => c.pin.functions?.includes(f) ?? false;
const canMeasure = (c: Contact): boolean => c.pin.functions?.some((f) => f.startsWith('ADC')) ?? false;

/** Current a part takes from its supply while it works, if the catalogue knows it. */
const feedsOn = (item: Item): number | undefined => (item.limits.supplyMilliamps ?? item.limits.supplyMilliampsPeak)?.value;
const isI2C = (c: Contact): boolean => has(c, 'I2C SDA') || has(c, 'I2C SCL');

/** A pin that can push and pull a wire. An open output only pulls. */
const canDrive = (c: Contact): boolean => (c.pin.kind === 'io' && (c.item.kind === 'board' || (c.item.category === 'chip' && !isI2C(c)))) || (c.pin.kind === 'output' && !has(c, 'SINK'));
/** Opens the sentence when the fault only shows while something is pressed or turned. */
const WHEN: Record<How, Text> = {
  wire: t('', ''),
  closed: t('Düğme ya da anahtar kapanınca: ', 'When the button or switch closes: '),
  turned: t('Potansiyometre sonuna kadar çevrilince: ', 'With the potentiometer turned to its end: '),
};
/** The legs that matter when something has only two ends. */
const endsOf = (item: Item): [Pin, Pin] | undefined => {
  if (item.pins.length === 2) return item.pins as [Pin, Pin];
  // One of the two may lead to a place inside that has no pin.
  const pair = item.contacts?.length === 1 ? item.contacts[0]!.flatMap((id) => item.pins.find((p) => p.id === id) ?? []) : [];
  return pair.length === 2 ? (pair as [Pin, Pin]) : undefined;
};

/** Notes about measuring while WiFi is on. They say nothing about a pin that only switches. */
const WHILE_WIFI = /^(?:Analog reading|While WiFi is on, measuring)/;
/** Notes about a pin that a resistor on its board holds at 1, and about one of a board that has none inside. */
const HELD_UP = /resistor on the board holds it at 1|(?:has|is|carries) an? [\d.]+ kΩ (?:pull-up )?resistor|resistors? (?:for this line )?(?:is|are) (?:already )?on the board|ties this pin to 3\.3 V|connects this pin to 5 V/;
const NO_PULL_UP = /no built-in pull-up|INPUT_PULLUP does not work/;
const notes = (c: Contact, about: RegExp): boolean => c.pin.notes?.some((n) => about.test(n.text.en)) ?? false;
/** Parts that the circuit follows from one end to the other. */
const LINKS = new Set(['passive', 'led', 'switch']);
/** A pin of a part that knows on and off only. */
const switches = (c: Contact): boolean => c.pin.kind === 'input' || ((c.pin.kind === 'io' || c.pin.kind === 'output') && !c.pin.functions?.includes('ANALOG OUT'));

/** Holds the current of the lights on this pin by itself, as the segment pins of a display driver do. They need no resistor. */
const holdsCurrent = (c: Contact): boolean => !!c.item.works && jobOf(c.item.works, 'segments').includes(c.pin.id);

/** The supply pin that a line of a level shifter is pulled up to: each side has its own. */
const shifts = ({ item: { works }, pin }: Contact): string | undefined =>
  works?.as !== 'level-shifter' ? undefined : jobOf(works, 'low').includes(pin.id) ? jobOf(works, 'below')[0] : jobOf(works, 'high').includes(pin.id) ? jobOf(works, 'above')[0] : undefined;

/** Checks the wiring. Works without any program: it only looks at how things are connected. */
export function checkProject(project: Project, items: Items): Finding[] {
  const circuit = new Circuit(project, items);
  const { nets, known, all } = circuit;
  const found: Finding[] = [];
  const add = (rule: string, level: Finding['level'], title: Text, text: Text, pins: End[]) => found.push({ rule, level, title, text, pins });
  const netOf = (p: Placed, pin: string): Known | undefined => circuit.at(p, pin);

  /** Where a pin gets its voltage from, also through a closed switch. */
  const feed = (p: Placed, pin: string): Rail | undefined => {
    const k = netOf(p, pin);
    return k && circuit.near(k).find((s) => s.k.rails.length)?.k.rails[0];
  };
  /** What the supply pin of a part gets. */
  const fedWith = (c: Contact): number | undefined => {
    const side = shifts(c);
    if (side) return feed(c.placed, side)?.volts;
    // A driver counts its signals by the supply of the chip, not by that of the motors.
    const supplies = c.item.pins.filter((p) => p.kind === 'supply');
    const supply = supplies.find((p) => !p.ownSupply && !(c.item.works && jobOf(c.item.works, 'power').includes(p.id))) ?? supplies[0];
    return supply && feed(c.placed, supply.id)?.volts;
  };
  /** The supply that a driver passes on at this output. */
  const passedOn = (c: Contact): Rail | undefined => {
    const power = c.pin.kind === 'output' && c.item.works && ['pull-ups', 'half-bridges', 'h-bridges'].includes(c.item.works.as) && jobOf(c.item.works, 'out').includes(c.pin.id) ? jobOf(c.item.works, 'power')[0] : undefined;
    return power === undefined ? undefined : feed(c.placed, power);
  };
  /** Limit of a pin, for the supply the part really has. */
  const limitAt = (c: Contact, which: LimitName): number | undefined => limitOf(c.item, which, { ...c, volts: fedWith(c) })?.value;
  /** Two resistors in the part that let only a share of the supply out at the pin. */
  const divided = (c: Contact, fed: number | undefined): number | undefined => {
    const ends = (c.item.resistors ?? []).flatMap(([a, b, ohms]) => (a === c.pin.id ? [[b, ohms] as const] : b === c.pin.id ? [[a, ohms] as const] : []));
    const through = (kind: Pin['kind']) => ends.filter(([id]) => c.item.pins.find((p) => p.id === id)?.kind === kind).reduce((sum, [, ohms]) => sum + 1 / ohms, 0);
    const [up, down] = [through('supply'), through('ground')];
    return fed !== undefined && up && down ? (fed * up) / (up + down) : fed;
  };
  /** Voltage at which an item drives its signals. */
  const level = (c: Contact): number | undefined => {
    const signal = signalsOf(c.item, c.placed).find((s) => s.pin === c.pin.id);
    if (signal) return signal.middle + signal.reach;
    const own = limitOf(c.item, 'outputVoltsMax', c) ?? limitOf(c.item, 'logicVolts', c);
    if (own) return own.value;
    if (c.item.kind === 'board') return undefined;
    const fed = fedWith(c);
    // A sensor never shows more than its highest value.
    const shows = c.item.works?.gives?.[c.pin.id];
    if (shows && !shows.share && fed !== undefined) return Math.min(fed, Math.max(...shows.at.map(([, volts]) => volts)) + (shows.swings ? Math.abs(shows.at.at(-1)![1] - shows.at[0]![1]) : 0));
    return divided(c, fed);
  };
  /** Everything on a net that can put a voltage on the pin. A board cannot hurt itself with its own signals, but with its 5 V pin it can. */
  const driversOf = (k: Known, to: Contact): { c: Contact; volts: number }[] =>
    [
      ...k.rails.map((c) => ({ c: c as Contact, volts: c.volts })),
      // Nothing lifts a net that lies on ground.
      ...(k.grounds.length ? [] : k.real).flatMap((c) => {
        const volts = c.placed.uid !== to.placed.uid && (shifts(c) || (isSignal(c) && c.pin.kind !== 'input' && !has(c, 'SINK'))) ? level(c) : undefined;
        return volts === undefined ? [] : [{ c, volts }];
      }),
    ].sort((a, b) => b.volts - a.volts);

  // What is drawn from signal pins, added up at the end.
  // A pin that is 1 pushes current out, one that is 0 takes it in; never both at a time.
  const loads = new Map<string, { pin: Contact; up: boolean; parts: Map<string, { milliamps: number; me: Text; light: boolean; at: End }> }>();
  const load = (pin: Contact, up: boolean, by: string, milliamps: number, me: Text, light: boolean, at: End) => {
    const key = `${end(pin).join(' ')} ${up}`;
    const entry = loads.get(key) ?? { pin, up, parts: new Map() };
    loads.set(key, entry);
    // Two lights behind one resistor share its current.
    if (milliamps > (entry.parts.get(by)?.milliamps ?? 0)) entry.parts.set(by, { milliamps, me, light, at });
  };
  /** What the rows of a breadboard join, without any wire. Null: there is none. */
  let pieces: ReturnType<typeof buildPieces> | null | undefined;
  /** Parts whose plus and minus are swapped, and pins that were already mentioned. */
  const swapped = new Set<string>();
  const told = new Set<string>();
  const sides = new Set<string>();
  /** Where the current can go from the legs of lights. In a field of them many lights share a leg. */
  const ways = new Map<string, Stop[]>();

  for (const k of known.values()) {
    // Supply touches ground
    if (k.rails.length && k.grounds.length) {
      const r = k.rails[0]!;
      add(
        'short',
        'danger',
        t('Kısa devre', 'Short circuit'),
        t(
          `${name(r).tr} üzerindeki ${r.pin.id} doğrudan GND'ye bağlı. Kartı takma; önce bu bağlantıyı ayır.`,
          `${r.pin.id} of ${name(r).en} is connected straight to GND. Do not plug the board in; take this connection apart first.`,
        ),
        [end(r), end(k.grounds[0]!)],
      );
      continue;
    }
    // Supply on the ground pin of a part
    if (k.rails.length)
      for (const c of k.minus) {
        const plus = c.item.pins.find((p) => p.kind === 'supply');
        swapped.add(c.placed.uid);
        // Buttons and resistors do not care which way round they get their power: some people turn such a module on purpose.
        if (plus && c.item.category === 'switch' && c.item.contacts && !c.item.works && !c.item.leds && !c.item.diodes && netOf(c.placed, plus.id)?.grounds.length) {
          add(
            'turned-switch',
            'info',
            t('Düğme modülü ters beslenmiş', 'The button module is fed the other way round'),
            t(
              `${name(c).tr} için ${plus.label ?? plus.id} GND'ye, ${c.pin.label ?? c.pin.id} ise ${k.rails[0]!.pin.id} pinine bağlı. İçinde yalnız düğme ve direnç var, bu yüzden bozulmaz. Ama ters çalışır: basınca 0, bırakınca 1 okursun. İstediğin bu değilse iki kabloyu değiştir.`,
              `${plus.label ?? plus.id} of ${name(c).en} is connected to GND and ${c.pin.label ?? c.pin.id} to ${k.rails[0]!.pin.id}. There are only buttons and resistors in it, so nothing breaks. But it works the other way round: you read 0 while it is pressed and 1 when it is not. If you do not want that, swap the two wires.`,
            ),
            [end(c), [c.placed.uid, plus.id]],
          );
          continue;
        }
        add(
          'swapped-supply',
          'danger',
          t('Artı ile eksi yer değiştirmiş', 'Plus and minus are swapped'),
          t(
            `${name(c).tr} için ${c.pin.label ?? c.pin.id} ucu ${k.rails[0]!.pin.id} pinine bağlı. Ters beslenen parça bozulabilir. ${c.pin.label ?? c.pin.id} GND'ye${plus ? `, ${plus.label ?? plus.id} güç pinine` : ''} gitmeli.`,
            `${c.pin.label ?? c.pin.id} of ${name(c).en} is connected to ${k.rails[0]!.pin.id}. A part that is fed the wrong way round can be damaged. ${c.pin.label ?? c.pin.id} belongs to GND${plus ? `, ${plus.label ?? plus.id} to a power pin` : ''}.`,
          ),
          [end(c), end(k.rails[0]!)],
        );
      }
    // A switch or a knob that joins supply and ground
    if (k.rails.length) {
      const hit = circuit.near(k, true).find((s) => s.k !== k && s.k.grounds.length);
      if (hit)
        add(
          hit.how === 'wire' ? 'short' : 'short-closed',
          'danger',
          hit.how === 'wire' ? t('Kısa devre', 'Short circuit') : hit.how === 'turned' ? t('Potansiyometre kısa devre yapabilir', 'The potentiometer can make a short circuit') : t('Anahtar kapanınca kısa devre olur', 'Closing the switch makes a short circuit'),
          t(`${WHEN[hit.how].tr}${name(k.rails[0]!).tr} ${k.rails[0]!.pin.id} doğrudan GND'ye bağlanır. Araya akımı sınırlayan bir parça koy ya da bir ucu başka yere bağla.`, `${WHEN[hit.how].en}${k.rails[0]!.pin.id} of ${name(k.rails[0]!).en} is joined straight with GND. Put something in between that limits the current, or connect one end elsewhere.`),
          [end(k.rails[0]!), end(hit.k.grounds[0]!)],
        );
    }
    // Two different supplies on one wire
    const other = k.rails.find((c) => c.volts !== k.rails[0]?.volts);
    if (other) {
      const a = k.rails[0]!;
      add(
        'two-supplies',
        'danger',
        t('İki farklı gerilim birbirine bağlı', 'Two different voltages are connected'),
        t(
          `${a.pin.id} (${v(a.volts, 'tr')} V) ile ${other.pin.id} (${v(other.volts, 'tr')} V) aynı hatta. İkisini ayır.`,
          `${a.pin.id} (${v(a.volts, 'en')} V) and ${other.pin.id} (${v(other.volts, 'en')} V) are on the same wire. Separate them.`,
        ),
        [end(a), end(other)],
      );
    }
    checkRegulators(k);
    // A signal generator that gives a chip less than zero volts
    for (const c of k.real)
      for (const signal of signalsOf(c.item, c.placed)) {
        const lowest = signal.middle - signal.reach;
        if (signal.pin !== c.pin.id) continue;
        if (signal.tooMuch)
          add(
            'signal-range',
            'caution',
            t('Üreteç bu kadar gerilim veremez', 'The generator cannot give that many volts'),
            t(
              `${name(c).tr} ${c.pin.id} en çok ${v(c.item.works!.volts!, 'tr')} V ile −${v(c.item.works!.volts!, 'tr')} V arasında kalır. Ortası ${v(signal.middle, 'tr')} V iken tepeden tepeye en çok ${v(signal.reach * 2, 'tr')} V verir. Gerilimi küçült ya da ortasını sıfıra yaklaştır.`,
              `${c.pin.id} of ${name(c).en} stays between ${v(c.item.works!.volts!, 'en')} V and −${v(c.item.works!.volts!, 'en')} V. With its middle at ${v(signal.middle, 'en')} V it gives ${v(signal.reach * 2, 'en')} V from peak to peak at most. Lower the voltage or move the middle closer to zero.`,
            ),
            [end(c)],
          );
        // Most chips allow about 0.3 V below their ground.
        const to = lowest < -0.3 ? k.real.find((o) => isSignal(o) && o.placed.uid !== c.placed.uid && (o.item.kind === 'board' || (o.item.category === 'chip' && limitAt(o, 'ioVoltsMax') !== undefined))) : undefined;
        if (to)
          add(
            'below-zero',
            'danger',
            t('Sinyal sıfırın altına iniyor', 'The signal goes below zero'),
            t(
              `${name(c).tr} ${c.pin.id} en düşük ${v(lowest, 'tr')} V veriyor. ${name(to).tr} ${to.pin.id} pini eksi gerilime dayanmaz. Sinyalin ortasını en az ${v(signal.reach, 'tr')} V yap ya da araya direnç ve koruma diyodu koy.`,
              `${c.pin.id} of ${name(c).en} goes down to ${v(lowest, 'en')} V. Pin ${to.pin.id} of ${name(to).en} does not survive a voltage below zero. Set the middle of the signal to ${v(signal.reach, 'en')} V or more, or put a resistor and a protection diode in between.`,
            ),
            [end(c), end(to)],
          );
      }
    // Voltage on signal pins
    const seen = new Set<string>();
    for (const to of k.real) {
      if (!isSignal(to) || to.pin.kind === 'output') continue;
      const max = limitAt(to, 'ioVoltsMax');
      const drivers = driversOf(k, to);
      const worst = drivers[0];
      if (max !== undefined && !(worst && worst.volts > max + 0.001) && k.ways.length && !k.grounds.length && !seen.has(to.placed.uid + to.pin.id)) hidden(k, to, max);
      if (!worst || seen.has(to.placed.uid)) continue;
      const fromSignal = isSignal(worst.c);
      if (max !== undefined && worst.volts > max + 0.001) {
        seen.add(to.placed.uid);
        // The resistors of a level shifter pull each side up to the supply of that side.
        const side = shifts(worst.c);
        if (side) {
          // Both lines of a bus hang on the same supply, so one of them says it all.
          const key = `${worst.c.placed.uid} ${side} ${to.placed.uid}`;
          if (sides.has(key)) continue;
          sides.add(key);
          add(
            'shifter-side',
            'caution',
            t('Seviye çeviricinin bu yanı fazla gerilimli', 'This side of the level shifter has too many volts'),
            t(
              `${name(worst.c).tr} için ${side} pini ${v(worst.volts, 'tr')} V'a bağlı, bu yüzden ${worst.c.pin.id} hattı ${v(worst.volts, 'tr')} V'a çekilir. ${name(to).tr} ${to.pin.id} en çok ${v(max, 'tr')} V'a dayanır. ${side} pinini bu parçanın gerilimine bağla.`,
              `${side} of ${name(worst.c).en} is connected to ${v(worst.volts, 'en')} V, so the line at ${worst.c.pin.id} is pulled up to ${v(worst.volts, 'en')} V. ${to.pin.id} of ${name(to).en} survives ${v(max, 'en')} V at most. Connect ${side} to the voltage of that part.`,
            ),
            [end(worst.c), end(to)],
          );
          continue;
        }
        // Nothing drives an I2C line high; resistors pull it up, so only a small current flows.
        if (fromSignal && isI2C(to) && isI2C(worst.c)) {
          add(
            'bus-volts',
            'caution',
            t('I2C hattının gerilimi fazla', 'The I2C line has too many volts'),
            t(
              `${name(worst.c).tr} hattı ${v(worst.volts, 'tr')} V'a çeker, ${name(to).tr} en çok ${v(max, 'tr')} V'a dayanır. Akım küçük kaldığı için çoğu zaman çalışır, ama sınırın dışındadır. Güvenli yol, araya iki yönlü seviye çevirici koymaktır.`,
              `${name(worst.c).en} pulls the line up to ${v(worst.volts, 'en')} V, ${name(to).en} survives ${v(max, 'en')} V at most. The current is small, so it mostly works, but it is outside the limit. The safe way is a two-way level shifter.`,
            ),
            [end(worst.c), end(to)],
          );
          continue;
        }
        add(
          'too-many-volts',
          'danger',
          t('Pine fazla gerilim geliyor', 'Too much voltage on a pin'),
          t(
            `${name(worst.c).tr} ${worst.c.pin.id} pininden ${v(worst.volts, 'tr')} V geliyor. ${name(to).tr} ${to.pin.id} en çok ${v(max, 'tr')} V'a dayanır. ${fromSignal ? 'Araya seviye çevirici ya da iki dirençli gerilim bölücü koy.' : 'Bu pini daha düşük gerilime bağla.'}`,
            `${worst.c.pin.id} of ${name(worst.c).en} gives ${v(worst.volts, 'en')} V. ${to.pin.id} of ${name(to).en} survives ${v(max, 'en')} V at most. ${fromSignal ? 'Put a level shifter or a divider made of two resistors in between.' : 'Connect this pin to a lower voltage.'}`,
          ),
          [end(worst.c), end(to)],
        );
        continue;
      }
      const high = limitAt(to, 'inputHighVoltsMin');
      // A voltage that is measured does not have to reach "1".
      const best = drivers.filter(({ c }) => isSignal(c) && !has(c, 'ANALOG OUT'))[0];
      if (high !== undefined && best && best.volts < high - 0.001) {
        seen.add(to.placed.uid);
        add(
          'weak-signal',
          'caution',
          t('Sinyal zayıf kalabilir', 'The signal may be too weak'),
          t(
            `${name(best.c).tr} ${v(best.volts, 'tr')} V verir, ${name(to).tr} ise ancak ${v(high, 'tr')} V'tan sonrasını kesin olarak "1" sayar. Bazen çalışır, bazen çalışmaz.`,
            `${name(best.c).en} gives ${v(best.volts, 'en')} V, but ${name(to).en} only counts ${v(high, 'en')} V and more as "1" for certain. It may work one day and fail the next.`,
          ),
          [end(best.c), end(to)],
        );
      }
    }
    // Control leg of a transistor
    const control = k.real.find((c) => has(c, 'BASE') || has(c, 'GATE'));
    const driver = control && circuit.near(k).flatMap((s) => s.k.real).find((c) => c.placed.uid !== control.placed.uid && (c.pin.kind === 'io' || c.pin.kind === 'output' || (has(control, 'BASE') && c.pin.kind === 'rail')));
    if (control && driver && has(control, 'BASE'))
      add(
        'base-no-resistor',
        'danger',
        t('Transistörün tabanında direnç yok', 'The transistor has no base resistor'),
        t(`${name(control).tr} ${control.pin.id} bacağı doğrudan ${driver.pin.id} pinine bağlı. Akımı sınırlayan bir şey olmadığı için pin ya da transistör yanabilir. Araya 1 kΩ koy.`, `Leg ${control.pin.id} of ${name(control).en} is connected straight to ${driver.pin.id}. Nothing limits the current, so the pin or the transistor can burn out. Add 1 kΩ.`),
        [end(control), end(driver)],
      );
    const opens = control && has(control, 'GATE') ? control.item.limits.turnOnVolts?.value : undefined;
    const push = opens !== undefined && driver ? level(driver) : undefined;
    if (opens !== undefined && push !== undefined && push < opens - 0.001)
      add(
        'gate-weak',
        'caution',
        t('MOSFET tam açılmaz', 'The MOSFET does not open fully'),
        t(`${name(control!).tr} tam açılmak için ${v(opens, 'tr')} V ister, ${driver!.pin.id} pini ${v(push, 'tr')} V verir. Yarım açılır ve ısınır; düşük gerilimle açılan bir MOSFET seç.`, `${name(control!).en} needs ${v(opens, 'en')} V to open fully, ${driver!.pin.id} gives ${v(push, 'en')} V. It opens half way and gets hot; choose a MOSFET that opens at a lower voltage.`),
        [end(control!), end(driver!)],
      );
    // Buses
    const boards = k.real.filter((c) => c.item.kind === 'board' && isSignal(c));
    const parts = k.real.filter((c) => c.item.kind === 'part');
    for (const part of parts) {
      for (const [a, b] of [['I2C SDA', 'I2C SCL'], ['I2C SCL', 'I2C SDA']] as const) {
        const wrong = has(part, a) && boards.find((c) => has(c, b) && !has(c, a));
        if (wrong)
          add(
            'swapped-i2c',
            'caution',
            t('SDA ile SCL yer değiştirmiş', 'SDA and SCL are swapped'),
            t(`${name(part).tr} ${part.pin.id}, kartın ${b.slice(4)} pinine gidiyor. İki kabloyu yer değiştir.`, `${part.pin.id} of ${name(part).en} goes to the ${b.slice(4)} pin of the board. Swap the two wires.`),
            [end(part), end(wrong)],
          );
      }
      for (const f of ['UART TX', 'UART RX'] as const) {
        const other = f === 'UART TX' ? 'UART RX' : 'UART TX';
        const same = has(part, f) && boards.find((c) => has(c, f) && !has(c, other));
        if (same)
          add(
            'swapped-uart',
            'caution',
            t('TX ile RX çapraz bağlanmalı', 'TX and RX must cross over'),
            t(`${name(part).tr} ${part.pin.id}, kartın aynı adlı pinine gidiyor. TX karşı tarafın RX'ine, RX de TX'ine bağlanır.`, `${part.pin.id} of ${name(part).en} goes to the pin with the same name. TX belongs to the RX of the other side and the other way round.`),
            [end(part), end(same)],
          );
      }
      const digital = has(part, 'ANALOG OUT') && boards.length > 0 && !boards.some(canMeasure) && boards[0]!;
      // A Raspberry Pi has no analog input at all, so there is no better pin to choose.
      const none = digital && !digital.item.pins.some((p) => p.functions?.some((f) => f.startsWith('ADC')));
      if (digital)
        add(
          'not-analog',
          'caution',
          t('Bu pin gerilim ölçemez', 'This pin cannot measure a voltage'),
          t(`${name(part).tr} bir gerilim veriyor, ama ${digital.pin.id} yalnız 0 ve 1 okur. ${none ? 'Bu kartın analog pini yok. Araya MCP3008 gibi bir ADC çipi koy: gerilimi o ölçer, sayıyı karta gönderir.' : 'Analog bir pin seç.'}`, `${name(part).en} gives a voltage, but ${digital.pin.id} only reads 0 and 1. ${none ? 'This board has no analog pin. Put an ADC chip such as the MCP3008 in between: it measures the voltage and sends the number to the board.' : 'Choose an analog pin.'}`),
          [end(part), end(digital)],
        );
    }
    checkOpenOutput(k);
    checkTwoWires(k);
    // Two parts with one address
    // A module may offer the bus on both of its edges; it is still one part.
    // One with two chips answers at two addresses.
    const bus = parts.filter((c) => has(c, 'I2C SDA')).filter((c, i, all) => all.findIndex((o) => o.placed.uid === c.placed.uid) === i).flatMap((c) => listeners(c.item).map((item) => ({ ...c, item })));
    const addressOf = (c: Contact) => circuit.addressOf(c.placed, c.item);
    // Small memories answer at several addresses in a row.
    const addressesOf = (c: Contact): string[] => {
      const from = addressOf(c);
      return from === undefined ? [] : Array.from({ length: c.item.works?.stores?.addresses ?? 1 }, (_, i) => (i ? `0x${(Number(from) + i).toString(16)}` : from));
    };
    const taken = new Set(bus.flatMap(addressesOf));
    const told = new Set<string>();
    const sleepPin = (c: Contact): Pin | undefined => c.item.pins.find((p) => p.functions?.some((f) => /^shutdown$/i.test(f)));
    /** The pin of a board that can put a sensor to sleep; empty for one that is always awake. */
    const wakes = (c: Contact): string => {
      const pin = sleepPin(c);
      const at = pin && netOf(c.placed, pin.id);
      const by = at && circuit.near(at).flatMap((n) => n.k.real).find((o) => o.item.kind === 'board' && isSignal(o));
      return by ? `${by.placed.uid}.${by.pin.id}` : '';
    };
    for (const address of taken) {
      const [first, ...others] = bus.filter((c) => addressesOf(c).includes(address)) as [Contact, ...Contact[]];
      if (!others.length) continue;
      // Two chips that share several addresses are told once. A part can have more than one chip.
      const both = [first, ...others].map((c) => `${c.placed.uid} ${c.item.works?.as}`).join();
      if (told.has(both)) continue;
      told.add(both);
      // While the others sleep, the program gives one of them another address. So no two of them may wake at the same time.
      const alarms = new Set([first, ...others].map(wakes));
      if (alarms.size > others.length) {
        const awake = alarms.has('');
        add(
          'wake-in-turn',
          'info',
          t('Sensörleri sırayla uyandır', 'Wake the sensors one after the other'),
          t(
            `Bu hatta aynı adresle (${address}) açılan ${alarms.size} parça var. ${awake ? 'Biri hep uyanık, öbürlerinin uyku pini karta bağlı. Bu yüzden sorun değil: program önce öbürlerini uyutsun ve uyanık olana başka bir adres versin, sonra onları birer birer uyandırsın.' : 'Uyku pinleri karta bağlı olduğu için bu sorun değil: program önce hepsini uyutsun, sonra birer birer uyandırıp her birine başka bir adres versin.'}`,
            `${alarms.size} parts on this bus start with the same address (${address}). ${awake ? 'One is always awake, and the shutdown pins of the others go to the board. So this is fine: let the program put the others to sleep and give the awake one another address, then wake the others one by one.' : 'That is fine here, because their shutdown pins go to the board: let the program put all of them to sleep first, then wake them one by one and give each another address.'}`,
          ),
          [first, ...others].map(end),
        );
        continue;
      }
      for (const c of others) {
        const free = c.item.works?.stores?.addresses ? undefined : c.item.i2c!.addresses.find((a) => !taken.has(a));
        const { legs: several, leg } = c.item.i2c!;
        const legs = several?.join(', ') ?? leg?.pin;
        const sleep = !free && sleepPin(c);
        add(
          'same-address',
          'caution',
          t('İki parçanın adresi aynı', 'Two parts have the same address'),
          t(
            `${name(first).tr} ile ${name(c).tr} aynı hatta ${address} adresini kullanıyor; kart ikisini ayırt edemez.${free ? ` ${legs ? `${legs} ${several && several.length > 1 ? 'bacaklarını' : 'bacağını'} başka türlü bağlayarak birinin` : 'Birinin'} adresini ${free} yap.` : sleep ? ` Her birinin ${sleep.id} pinini kartın ayrı bir pinine bağla; program onları sırayla uyandırıp başka adresler verebilir.` : ''}`,
            `${name(first).en} and ${name(c).en} both use the address ${address} on this bus, so the board cannot tell them apart.${free ? ` Set one of them to ${free}${legs ? ` by connecting its ${several && several.length > 1 ? 'legs' : 'leg'} ${legs} in another way` : ''}.` : sleep ? ` Connect the ${sleep.id} pin of each to a pin of its own on the board; then the program can wake them one after the other and give them other addresses.` : ''}`,
          ),
          [end(first), end(c)],
        );
      }
    }
    // Nobody on an I2C line makes it 1 by itself: a resistor has to do that.
    const [bare] = bus;
    if (bare && boards.length && bus.every((c) => c.item.i2c!.bare) && parts.every((c) => listeners(c.item).length || c.item.kind === 'board' || c.item.category === 'passive') && !k.ways.some((w) => w.kind === 'resistor' && w.to.rails.length))
      add(
        'no-pull-up',
        'caution',
        t('I2C hattında direnç yok', 'The I2C lines have no resistors'),
        t(
          `SDA ve SCL hatlarını 1'e birer direnç çeker. ${name(bare).tr} bu dirençleri yanında getirmez, kartların çoğunda da yoktur. SDA ile besleme ve SCL ile besleme arasına birer 4,7 kΩ koy; yoksa bağlantı bazen çalışır, bazen çalışmaz.`,
          `A resistor pulls each of the lines SDA and SCL up to 1. ${name(bare).en} does not bring these resistors along, and most boards do not either. Put 4.7 kΩ between SDA and the supply and 4.7 kΩ between SCL and the supply; without them it may work one day and fail the next.`,
        ),
        [end(bare), end(boards[0]!)],
      );
    // What the maker says about the pins in use
    if (k.real.length > 1 && !k.rails.length && !k.grounds.length)
      for (const c of boards)
        for (const note of c.pin.notes ?? [])
          if (note.level !== 'info' && !(WHILE_WIFI.test(note.text.en) && k.real.every((o) => o === c || switches(o)))) add('pin-note', note.level === 'danger' ? 'caution' : 'info', t(`${c.pin.id} hakkında`, `About ${c.pin.id}`), note.text, [end(c)]);
  }

  /** Halves of breadboard lines that wait for power. What hangs there is told once. */
  const empty = emptyHalves(project, items, circuit);
  for (const { placed, item } of all) {
    const wired = item.pins.filter((p) => nets.of(placed.uid, p.id));
    if (!wired.length) continue;
    const me = nameOf(placed, item);

    // Supply of the part
    const supplies = item.pins.filter((p) => p.kind === 'supply');
    const { needed, spare } = suppliesOf(item);
    // One that can also be fed over another pin does not miss this one.
    const aided = needed.length < 2 && spare.some((p) => !p.limits && feed(placed, p.id));
    /** Nothing works without this pin. A part with several says which one is missing. */
    const needs = (p: Pin): boolean => supplies.length === 1 || (needed.includes(p) && !aided) || (item.works?.as === 'relays' && jobOf(item.works, 'power').includes(p.id)) || (!!p.ownSupply && !p.optional && !supplies.some((o) => o !== p && o.ownSupply && netOf(placed, o.id)));
    /** Light makes the power of this circuit, and nobody knows how much. */
    const sunny = (stops: Stop[]): boolean => stops.some((s) => s.k.real.some((c) => c.item.works?.as === 'solar'));
    for (const p of supplies) {
      if (p.cut && propOf(item, placed.props, p.cut.prop) === p.cut.at) {
        add('switched-off', 'info', t('Düğmesi kapalı', 'Its button is off'), t(`${me.tr} elektrik vermez, çünkü üstündeki düğme kapalı. Parçayı seç ve ayarlarından aç.`, `${me.en} gives no power because its own button is off. Select the part and switch it on in its settings.`), [[placed.uid, p.id]]);
        continue;
      }
      // The range of a board is about its main supply. The coin cell of a clock lies far below it.
      const aside = item.kind === 'board' && p.volts !== undefined && p.volts < (item.limits.supplyVoltsMin?.value ?? 0);
      const min = p.limits?.supplyVoltsMin?.value ?? (aside ? undefined : item.limits.supplyVoltsMin?.value);
      const max = limitOf(item, 'supplyVoltsMax', { pin: p })?.value;
      const k = netOf(placed, p.id);
      const near = k ? circuit.near(k) : [];
      const rail = near.find((s) => s.k.rails.length)?.k.rails[0] ?? near.flatMap((s) => s.k.real).flatMap((c) => (c.placed.uid === placed.uid ? [] : (passedOn(c) ?? [])))[0];
      const volts = rail?.volts;
      // A board can live on its USB cable, so only a wrong voltage matters there.
      if (swapped.has(placed.uid) || (item.kind === 'board' && !rail)) continue;
      const powers = near.flatMap((s) => s.k.rails);
      // An adapter on the same line feeds the board and the motors.
      const fromBoard = p.ownSupply && powers.every((c) => c.item.kind === 'board') && powers[0];
      if (fromBoard)
        add(
          'own-supply',
          'danger',
          t('Bu besleme karttan alınmaz', 'This supply must not come from the board'),
          t(`${me.tr} için ${p.label ?? p.id} motorların akımını taşır. Kart bu akımı veremez; pil ya da adaptör bağla ve GND'leri birleştir.`, `${p.label ?? p.id} of ${me.en} carries the current of the motors. The board cannot supply it; connect a battery or an adapter and join the grounds.`),
          [[placed.uid, p.id], end(fromBoard)],
        );
      else if (volts === undefined) {
        const onSignal = near.flatMap((s) => s.k.real).find((c) => c.item.kind === 'board' && isSignal(c));
        if (onSignal && item.category === 'motor')
          add(
            'motor-on-pin',
            'danger',
            t('Motor pinden beslenmez', 'A pin cannot feed a motor'),
            t(`${me.tr} ${onSignal.pin.id} pininden besleniyor. Motor pinin verebileceğinden çok akım çeker; ayrı besleme kullan ve GND'leri birleştir.`, `${me.en} is fed from ${onSignal.pin.id}. A motor draws far more than a pin can give; use a separate supply and connect the grounds.`),
            [[placed.uid, p.id], end(onSignal)],
          );
        // Small parts such as a buzzer may hang on a pin if they draw little enough.
        else if (onSignal && feedsOn(item)) load(onSignal, true, placed.uid, feedsOn(item)!, me, false, [placed.uid, p.id]);
        // A part that holds a voltage by itself wants a resistor on the way.
        else if (k && (item.works?.as === 'shunt' || item.works?.as === 'heat-diode') && circuit.walk(k, placed.uid, 'up').some((s) => s.k.rails.length)) continue;
        // A buzzer with a coil may also hang on the pin through a resistor.
        else if (k && item.limits.coilOhms && pick(circuit.walk(k, placed.uid, 'up'), (other) => other.rails.length > 0, placed.uid)?.pin) continue;
        // A transistor or a diode on the way hides the supply, and nobody wrote down what some sensors take from a pin.
        else if (needs(p) && !onSignal && !sunny(near) && !near.some((s) => s.k.real.some((c) => c.item.category === 'semiconductor' || c.pin.kind === 'rail')))
        {
          const cut = cutLine(nets, k?.net, (net) => !!circuit.known.get(net)?.rails.length);
          add('no-supply', 'caution', t('Beslemesi eksik', 'No supply'), t(`${me.tr} için ${p.label ?? p.id} pini bir güç pinine bağlı değil.${cut?.text.tr ?? ''}`, `${p.label ?? p.id} of ${me.en} is not connected to a power pin.${cut?.text.en ?? ''}`), [[placed.uid, p.id], ...(cut?.ends ?? [])]);
        }
      } else if (max !== undefined && volts > max + 0.001)
        add(
          'supply-high',
          'danger',
          t('Besleme gerilimi fazla', 'Supply voltage too high'),
          t(`${me.tr} en çok ${v(max, 'tr')} V ister, ${v(volts, 'tr')} V geliyor.`, `${me.en} takes ${v(max, 'en')} V at most, but gets ${v(volts, 'en')} V.`),
          [[placed.uid, p.id], end(rail!)],
        );
      else if (min !== undefined && volts < min - 0.001)
        add(
          'supply-low',
          'caution',
          t('Besleme gerilimi az', 'Supply voltage too low'),
          t(`${me.tr} en az ${v(min, 'tr')} V ister, ${v(volts, 'tr')} V geliyor. Hiç çalışmayabilir ya da yanlış ölçebilir.`, `${me.en} needs ${v(min, 'en')} V at least, but gets ${v(volts, 'en')} V. It may not start or may measure wrongly.`),
          [[placed.uid, p.id], end(rail!)],
        );
    }

    // Ground of the part
    const grounds = item.pins.filter((p) => p.kind === 'ground');
    const reaches = (p: Pin): boolean => {
      const k = netOf(placed, p.id);
      return !!k && circuit.near(k).some((s) => s.k.grounds.length || sunny([s]) || s.k.real.some((c) => c.item.category === 'semiconductor' || (c.placed.uid !== placed.uid && has(c, 'SINK'))));
    };
    if (grounds.length && !givesPower(item) && !swapped.has(placed.uid) && !grounds.some(reaches)) {
      const cut = grounds.map((p) => cutLine(nets, nets.of(placed.uid, p.id), (net) => !!circuit.known.get(net)?.grounds.length)).find((found) => found);
      add('no-ground', 'caution', t('GND bağlı değil', 'GND is not connected'), t(`${me.tr} için GND pini kartın GND'sine gitmiyor. GND olmadan akım geri dönemez.${cut?.text.tr ?? ''}`, `The GND pin of ${me.en} does not reach the GND of the board. Without it the current has no way back.${cut?.text.en ?? ''}`), [[placed.uid, grounds[0]!.id], ...(cut?.ends ?? [])]);
    }

    // Small motor straight on a pin
    if (item.category === 'motor' && !supplies.length) {
      const on = item.pins
        .flatMap((p) => netOf(placed, p.id) ?? [])
        // Behind a button that lies on the same ground there is another circuit.
        .filter((k) => !k.rails.length && !k.grounds.length)
        .flatMap((k) => circuit.near(k))
        .flatMap((s) => s.k.real)
        .find((c) => c.item.kind === 'board' && isSignal(c));
      if (on)
        add(
          'motor-on-pin',
          'danger',
          t('Motor pinden beslenmez', 'A pin cannot feed a motor'),
          t(`${me.tr} doğrudan ${on.pin.id} pinine bağlı. Pin bozulabilir; araya motor sürücü ya da transistör koy.`, `${me.en} is connected straight to ${on.pin.id}. The pin can be damaged; put a motor driver or a transistor in between.`),
          [end(on)],
        );
    }

    // Two ends: the current has to come in at one and leave at the other
    const both = givesPower(item) ? undefined : endsOf(item);
    if (both) {
      const [first, second] = both;
      const [a, b] = [netOf(placed, first.id), netOf(placed, second.id)];
      const alone = (k: Known | undefined): boolean => !k?.real.some((c) => c.placed.uid !== placed.uid);
      if (a && a === b)
        add(
          'same-row',
          'caution',
          t('İki bacak birbirine bağlı', 'Both legs are joined'),
          item.contacts
            ? t(`${me.tr} hep basılı gibi durur, çünkü iki ucu aynı yere bağlı. Parçayı 90 derece çevir ya da bir ucunu başka bir sıraya tak.`, `${me.en} always looks pressed, because both ends are connected to the same place. Turn it by 90 degrees or move one end to another row.`)
            : t(`${me.tr} için iki bacak da aynı yere bağlı, bu yüzden akım parçanın içinden geçmez. Bir bacağı breadboard'da başka bir sıraya tak.`, `Both legs of ${me.en} are connected to the same place, so no current flows through it. Move one leg to another row of the breadboard.`),
          [[placed.uid, first.id], [placed.uid, second.id]],
        );
      else if (alone(a) !== alone(b) && !supplies.length && !grounds.length && !empty.some(({ ends: [[uid, hole]] }) => nets.of(uid, hole) === (alone(a) ? a : b)?.net)) {
        const loose = alone(a) ? first : second;
        add('loose-end', 'info', t('Bir bacak boşta', 'One leg is loose'), t(`${me.tr}: ${loose.label ?? loose.id} ucu bir yere bağlı değil, bu yüzden akım geçmez.`, `${me.en}: end ${loose.label ?? loose.id} is not connected to anything, so no current flows.`), [[placed.uid, loose.id]]);
      }
    } else if (item.contacts) {
      const pair = item.contacts.find(([x, y]) => netOf(placed, x) && netOf(placed, x) === netOf(placed, y));
      // Tying the wiper of a knob to one end is a common way to use it.
      if (pair && !item.props?.ohms)
        add('same-row', 'caution', t('Anahtarın bacakları birbirine bağlı', 'The legs of the switch are joined'), t(`${me.tr} bir işe yaramaz, çünkü ${pair[0]} ve ${pair[1]} bacakları aynı yere bağlı. Parçayı çevir ya da bir bacağı başka bir sıraya tak.`, `${me.en} does nothing, because legs ${pair[0]} and ${pair[1]} are connected to the same place. Turn it or move one leg to another row.`), pair.map((id): End => [placed.uid, id]));
    }

    if (!both && item.category !== 'breadboard') checkRows(placed, item, me);
    // One that blinks by itself has a chip that holds the current.
    if (!item.works?.blinks) for (const light of ledsOf(item)) checkLed(placed, item, me, light);
    if (item.category === 'passive') checkCapacitor(placed, item, me);
    for (const [from, to] of diodesOf(item)) {
      const [a, k] = [netOf(placed, from), netOf(placed, to)];
      if (a?.rails.length && k?.grounds.length)
        add('diode-short', 'danger', t('Diyot kısa devre yapıyor', 'The diode makes a short circuit'), t(`${me.tr} artı ile GND arasında ve akımı geçiren yönde duruyor. Diyodu çevir: çizgili ucu (${to}) artı tarafa gelmeli.`, `${me.en} sits between plus and GND in the direction that lets current through. Turn it round: the end with the ring (${to}) belongs to the plus side.`), [[placed.uid, from], [placed.uid, to]]);
    }
    if ((item.category === 'motor' && !supplies.length && item.pins.length === 2) || (both && item.limits.coilOhms)) checkCoil(placed, item, me);
    if (both && item.limits.coilOhms) checkWinding(placed, item, me, both, item.limits.coilOhms.value);
    if (item.limits.zenerVolts) checkZener(placed, item, me, item.limits.zenerVolts.value);
    checkDropout(placed, item, me);
    checkInputs(placed, item, me);
  }

  /** A module whose pins all went into one half of a breadboard: its two sides then touch each other in the rows. */
  /** True if these parts alone make one wire of the two pins: the part itself, also through a jumper that is on, or the rows it stands in. */
  function joined(parts: Placed[], placed: Placed, a: Pin, b: Pin): boolean {
    const alone = buildPieces({ ...project, items: parts }, items);
    const net = alone.of(placed.uid, a.id);
    return !!net && net === alone.of(placed.uid, b.id);
  }

  function checkRows(placed: Placed, item: Item, me: Text): void {
    pieces ??= project.items.some((p) => items.get(p.item)?.category === 'breadboard') ? buildPieces(project, items) : null;
    if (!pieces || item.contacts) return;
    const met = new Map<number, Pin>();
    for (const pin of item.pins) {
      const piece = pin.kind === 'nc' ? undefined : pieces.of(placed.uid, pin.id);
      if (!piece) continue;
      const first = met.get(piece.id);
      if (!first) met.set(piece.id, pin);
      else if (!(pin.kind === 'ground' && first.kind === 'ground') && !joined([placed], placed, first, pin) && joined([placed, ...project.items.filter((p) => items.get(p.item)?.category === 'breadboard')], placed, first, pin)) {
        const [a, b] = [first.label ?? first.id, pin.label ?? pin.id];
        add(
          'same-row',
          'caution',
          t("Breadboard iki ucu birbirine bağlıyor", 'The breadboard joins two pins'),
          t(`${me.tr} için ${a} ve ${b} aynı sırada, bu yüzden birbirine bağlı. Parçayı iki yanındaki uçlar orta boşluğun iki yanında kalacak biçimde tak ya da çevir.`, `${a} and ${b} of ${me.en} are in the same row, so they are joined. Push the part in so that its two sides stand on both sides of the gap in the middle, or turn it.`),
          [[placed.uid, first.id], [placed.uid, pin.id]],
        );
        return;
      }
    }
  }

  /** A capacitor with a plus leg must not be turned round, and none may see more volts than it survives. */
  function checkCapacitor(placed: Placed, item: Item, me: Text): void {
    if (item.pins.length !== 2 || !item.limits.voltsMax) return;
    const [plus, minus] = item.pins as [Pin, Pin];
    const [a, b] = [netOf(placed, plus.id), netOf(placed, minus.id)];
    if (!a || !b || a === b) return;
    const ends: End[] = [[placed.uid, plus.id], [placed.uid, minus.id]];
    const volts = a.volts !== undefined && b.grounds.length ? a.volts : b.volts !== undefined && a.grounds.length ? b.volts : undefined;
    if (volts === undefined) return;
    if (plus.id === '+' && a.grounds.length) {
      add('cap-reversed', 'danger', t('Kondansatör ters bağlı', 'The capacitor is the wrong way round'), t(`${me.tr} için uzun bacak (+) artı tarafa, çizgili taraftaki kısa bacak (−) GND'ye gelmeli. Ters bağlanırsa ısınır ve patlayabilir.`, `The long leg (+) of ${me.en} belongs to the plus side, the short leg next to the stripe (−) to GND. The wrong way round it gets hot and can burst.`), ends);
      return;
    }
    const max = limitOf(item, 'voltsMax', placed)!.value;
    if (volts > max + 0.001)
      add('cap-volts', 'danger', t('Kondansatöre fazla gerilim geliyor', 'Too many volts on the capacitor'), t(`${me.tr} en çok ${v(max, 'tr')} V'a dayanır, burada ${v(volts, 'tr')} V var. Daha yüksek gerilimli bir kondansatör kullan.`, `${me.en} survives ${v(max, 'en')} V, there are ${v(volts, 'en')} V here. Use a capacitor for a higher voltage.`), ends);
  }

  /** A speaker or a buzzer with a coil: hardly any resistance of its own, and silent while the current is steady. */
  function checkWinding(placed: Placed, item: Item, me: Text, [first, second]: [Pin, Pin], coil: number): void {
    const [a, b] = [netOf(placed, first.id), netOf(placed, second.id)];
    if (!a || !b || a === b) return;
    const ends: End[] = [[placed.uid, first.id], [placed.uid, second.id]];
    for (const [high, low] of [[a, b], [b, a]] as const) {
      const plus = pick(circuit.walk(high, placed.uid, 'up'), (k) => k.rails.length > 0, placed.uid);
      const minus = pick(circuit.walk(low, placed.uid, 'down'), (k) => takes(k, placed.uid), placed.uid);
      if (!plus || !minus || (plus.pin && minus.pin && end(plus.pin).join(' ') === end(minus.pin).join(' '))) continue;
      const volts = plus.pin ? level(plus.pin) : plus.stop.k.volts;
      if (volts === undefined) continue;
      const amps = (volts - plus.stop.drop - minus.stop.drop) / (coil + plus.stop.ohms + minus.stop.ohms);
      if (amps <= 0) continue;
      const milliamps = Math.round(amps * 1000);
      const pins = [plus, minus].filter((s) => s.pin);
      // The catalogue knows the current while it plays.
      if (pins.length) {
        if (!feedsOn(item)) for (const s of pins) load(s.pin!, s === plus, placed.uid, milliamps, me, false, ends[0]!);
        return;
      }
      const switched = minus.stop.k.real.some((c) => has(c, 'SINK'));
      const watts = Math.round(amps * amps * coil * 100) / 100;
      const most = item.limits.powerWattsMax?.value;
      const when = WHEN[worst(plus.stop.how, minus.stop.how)];
      if (most !== undefined && watts > most)
        add('coil-hot', 'danger', t('Bobinden fazla akım geçiyor', 'Too much current through the coil'), t(`${when.tr}${me.tr} için yaklaşık ${v(milliamps, 'tr')} mA geçer. Bu ${v(watts, 'tr')} W eder, sınırı ${v(most, 'tr')} W. Araya 100 Ω koy.`, `${when.en}About ${v(milliamps, 'en')} mA flow through ${me.en}. That makes ${v(watts, 'en')} W, its limit is ${v(most, 'en')} W. Add 100 Ω.`), ends);
      else if (!switched)
        add('coil-steady', 'caution', t('Sabit akımda ses çıkmaz', 'A steady current makes no sound'), t(`${when.tr}${me.tr} hep açık kalır: bir tık sesi verir, sonra susar ve ısınır. Ses için akımın hızla açılıp kapanması gerekir; bir ucunu transistör üzerinden kartın bir pinine bağla.`, `${when.en}${me.en} stays switched on: it clicks once, then keeps silent and gets warm. For a sound the current has to go on and off quickly; connect one end to a pin of the board through a transistor.`), ends);
      return;
    }
  }

  /** A Zener diode holds a voltage by letting current through. Something else has to limit that current. */
  function checkZener(placed: Placed, item: Item, me: Text, hold: number): void {
    const [a, k] = [netOf(placed, 'A'), netOf(placed, 'K')];
    if (!a || !k || a === k) return;
    const plus = pick(circuit.walk(k, placed.uid, 'up'), (n) => n.rails.length > 0, placed.uid);
    const minus = circuit.walk(a, placed.uid, 'down').find((s) => s.k.grounds.length);
    const volts = plus?.pin ? level(plus.pin) : plus?.stop.k.volts;
    if (!plus || !minus || volts === undefined || volts <= hold + 0.05) return;
    const ends: End[] = [[placed.uid, 'K'], [placed.uid, 'A']];
    const ohms = plus.stop.ohms + minus.ohms;
    const most = item.limits.powerWattsMax?.value;
    // 10 mA are enough for it to work.
    const enough = shopOhms((volts - hold) / 0.01);
    const watts = ohms > 0 ? (hold * (volts - hold)) / ohms : Infinity;
    if (ohms <= 0 || (most !== undefined && watts > most))
      add('zener-current', 'danger', t('Zener diyottan fazla akım geçiyor', 'Too much current through the Zener diode'), t(`${me.tr} ${v(volts, 'tr')} V'u ${v(hold, 'tr')} V'ta tutmak için akım geçirir, ${ohms > 0 ? 'önündeki direnç bunun için küçük' : 'önünde onu sınırlayan bir direnç yok'}; diyot yanar. Besleme ile K arasına ${enough} Ω koy.`, `${me.en} lets current through to hold ${v(volts, 'en')} V at ${v(hold, 'en')} V, and ${ohms > 0 ? 'the resistor in front of it is too small' : 'no resistor in front of it limits that'}; the diode burns out. Put ${enough} Ω between the supply and K.`), ends);
  }

  /** A regulator needs a little more at its input than it gives. */
  function checkDropout(placed: Placed, item: Item, me: Text): void {
    const extra = item.limits.dropoutVolts?.value;
    const [out, into] = [item.pins.find((p) => p.kind === 'rail'), item.pins.find((p) => p.kind === 'supply')];
    if (extra === undefined || !out || !into || found.some((f) => f.rule === 'supply-low' && f.pins[0]?.[0] === placed.uid)) return;
    const volts = netOf(placed, out.id)?.rails.find((r) => r.placed.uid === placed.uid)?.volts;
    const source = feed(placed, into.id);
    if (volts === undefined || !source || source.volts >= volts + extra - 0.001) return;
    add('dropout', 'caution', t('Regülatörün girişi az', 'The regulator needs more at its input'), t(`${me.tr} ${v(volts, 'tr')} V vermek için girişte en az ${v(volts + extra, 'tr')} V ister, ${v(source.volts, 'tr')} V geliyor. Çıkış düşük ve oynak olur.`, `To give ${v(volts, 'en')} V, ${me.en} needs ${v(volts + extra, 'en')} V at its input, but gets ${v(source.volts, 'en')} V. The output will be low and unsteady.`), [[placed.uid, into.id], end(source)]);
  }

  /** A motor that a transistor switches off pushes back a high voltage. A diode across it takes that away. */
  function checkCoil(placed: Placed, item: Item, me: Text): void {
    const [a, b] = item.pins.map((p) => netOf(placed, p.id));
    if (!a || !b || a === b) return;
    const sink = [...a.real, ...b.real].find((c) => has(c, 'SINK') && c.item.category === 'semiconductor');
    if (!sink) return;
    const across = all.some(({ placed: p, item: i }) => diodesOf(i).some((pair) => pair.every((id) => [a, b].includes(netOf(p, id)!))));
    if (!across)
      add('no-flyback', 'caution', t('Koruma diyodu yok', 'No protection diode'), t(`${me.tr} kapanırken ters yönde yüksek gerilim üretir ve ${name(sink).tr} bozulabilir. İki ucunun arasına bir diyot koy; çizgili ucu artı tarafa gelsin.`, `When ${me.en} switches off it pushes back a high voltage that can damage ${name(sink).en}. Put a diode across its two ends, with the ring on the plus side.`), [[placed.uid, item.pins[0]!.id], end(sink)]);
  }

  /** The nearest thing that gives or takes current. A pin that can measure and sits right on the leg is taken as measuring when there is something better. */
  function pick(stops: Stop[], real: (k: Known) => boolean, uid: string): { stop: Stop; pin?: Contact } | undefined {
    const found = stops.find((s) => real(s.k));
    let pin: Contact | undefined;
    const drives = (s: Stop) => s.k.real.find((c) => c.placed.uid !== uid && canDrive(c));
    const other = !!found || stops.some((s) => s.ohms > 0 && drives(s));
    const drive = stops.find((s) => (pin = s.k.real.find((c) => c.placed.uid !== uid && canDrive(c) && !(other && s.ohms === 0 && canMeasure(c)))));
    if (drive && pin && (!found || drive.ohms < found.ohms)) return { stop: drive, pin };
    return found && { stop: found };
  }

  /** Whether current can leave here: into ground or into an open output. */
  function takes(k: Known, uid: string): boolean {
    return k.grounds.length > 0 || k.real.some((c) => c.placed.uid !== uid && has(c, 'SINK'));
  }

  /** A capacitor that a pin moves up and down, or a coil in front of a transistor, makes more volts than the supply has. */
  function isLifted({ k }: Stop): boolean {
    if (k.rails.length || k.grounds.length) return false;
    return k.real.some((c) => {
      if (c.item.category !== 'passive' || c.item.pins.length !== 2) return false;
      if (c.item.limits.inductanceMicrohenries) return k.real.some((o) => has(o, 'SINK'));
      if (!c.item.props?.['nanofarads'] && !c.item.props?.['microfarads']) return false;
      const far = netOf(c.placed, c.item.pins.find((p) => p.id !== c.pin.id)!.id);
      return !!far && far !== k && !far.rails.length && !far.grounds.length;
    });
  }

  /** A light needs a resistor in its way and the right direction. */
  function checkLed(placed: Placed, item: Item, me: Text, light: Led): void {
    const [A, K, called] = light;
    const [na, nk] = [netOf(placed, A), netOf(placed, K)];
    if (!na || !nk || na === nk) return;
    const way = (k: Known, leg: string, to: 'up' | 'down'): Stop[] => {
      const key = `${placed.uid} ${leg} ${to}`;
      if (!ways.has(key)) ways.set(key, circuit.walk(k, placed.uid, to));
      return ways.get(key)!;
    };
    const [up, down] = [way(na, A, 'up'), way(nk, K, 'down')];
    /** What is wrong with one light of a field is wrong with the others too, and is said once. */
    const say = (rule: string, ...rest: [Finding['level'], Text, Text, End[]]) => {
      const key = `${placed.uid} ${rule}`;
      if (called !== undefined && told.has(key)) return;
      told.add(key);
      add(rule, ...rest);
    };
    const plus = pick(up, (k) => k.rails.length > 0, placed.uid);
    let minus = pick(down, (k) => takes(k, placed.uid), placed.uid);
    if (minus?.pin && plus?.pin && end(minus.pin).join(' ') === end(plus.pin).join(' ')) minus = undefined;
    const ends: End[] = [[placed.uid, A], [placed.uid, K]];
    if (!plus || !minus) {
      // A battery without a second pole on the board side is not worth a word; the wrong way round is.
      const low = pick(up, (k) => takes(k, placed.uid), placed.uid);
      const high = pick(down, (k) => k.rails.length > 0, placed.uid);
      if (low && high && !(low.pin && high.pin) && !isTwoFaced(item, light))
        say('led-reversed', 'caution', t('LED ters bağlı', 'The LED is the wrong way round'), item.category === 'led' && !item.leds
          ? t(`${me.tr} için uzun bacak (A) artı tarafa, kısa bacak (K) GND tarafına gelmeli.`, `The long leg (A) of ${me.en} belongs to the plus side, the short leg (K) to GND.`)
          : t(`${me.tr} için ${A} artı tarafa, ${K} GND tarafına gelmeli.`, `${A} of ${me.en} belongs to the plus side, ${K} to GND.`), ends);
      return;
    }
    if ([plus, minus].some((s) => s.stop.k.real.some(holdsCurrent))) return;
    const volts = plus.pin ? level(plus.pin) : plus.stop.k.volts;
    if (volts === undefined) return;
    const ohms = plus.stop.ohms + minus.stop.ohms;
    const others = plus.stop.drop + minus.stop.drop;
    const own = ledLimit(item, 'forwardVolts', placed, light);
    const limit = ledLimit(item, 'forwardMilliampsMax', placed, light);
    const when = WHEN[worst(plus.stop.how, minus.stop.how)];
    // A row without a resistor of its own carries what flows through the resistors of all its lights.
    const shares = (s: typeof plus, o: typeof plus, leg: string) => (!s.stop.ohms && o.stop.ohms ? `${placed.uid} ${leg}` : s.stop.last);
    const pins = [plus, minus].flatMap((s) => (s.pin ? [{ pin: s.pin, up: s === plus, by: s === plus ? shares(plus, minus!, K) : shares(minus!, plus, A) }] : []));
    const silence = () => pins.forEach(({ pin }) => told.add(end(pin).join(' ')));
    // A resistor behind a transistor holds the current: it cannot get larger than what the base allows there.
    const behind = minus.stop.k.real.find((c) => has(c, 'SINK') && c.pin.id === 'C')?.placed;
    const foot = behind && netOf(behind, 'E');
    if (foot && (circuit.walk(foot, behind.uid, 'down').find((s) => s.k.grounds.length)?.ohms ?? 0) > 0) return silence();
    if (ohms <= 0) {
      silence();
      // A bench supply can hold the current as well as a resistor.
      const held = plus.pin ? undefined : plus.stop.k.rails.map(currentLimit).find((most) => most !== undefined);
      if (held !== undefined && limit !== undefined && held <= limit) return;
      say(
        'led-no-resistor',
        'danger',
        t('LED dirençsiz bağlı', 'LED without a resistor'),
        t(`${when.tr}${me.tr} için akımı sınırlayan bir direnç yok; LED ya da pin yanabilir. Araya 220 Ω koy.`, `${when.en}No resistor limits the current of ${me.en}; the LED or the pin can burn out. Add 220 Ω.`),
        ends,
      );
      return;
    }
    if (own === undefined) return;
    const drop = own + others;
    if (volts <= drop) {
      if (up.some(isLifted)) return;
      say(
        'led-dim',
        'caution',
        t('LED yanmayabilir', 'The LED may stay dark'),
        others
          ? t(`Arka arkaya bağlı LED'ler birlikte yaklaşık ${v(drop, 'tr')} V ister, burada ${v(volts, 'tr')} V var. LED'leri yan yana bağla, her birine kendi direncini koy.`, `The LEDs in this row need about ${v(drop, 'en')} V together, there are ${v(volts, 'en')} V here. Connect them side by side, each with its own resistor.`)
          : t(`${me.tr} yanmak için yaklaşık ${v(drop, 'tr')} V ister, burada ${v(volts, 'tr')} V var. Kırmızı bir LED kullan ya da 5 V ile besle.`, `${me.en} needs about ${v(drop, 'en')} V to shine, there are ${v(volts, 'en')} V here. Use a red LED or feed it from 5 V.`),
        ends,
      );
      return;
    }
    const milliamps = Math.round(((volts - drop) / ohms) * 1000);
    if (limit !== undefined && milliamps > limit) {
      silence();
      say('led-current', 'danger', t('LED\'den fazla akım geçiyor', 'Too much current through the LED'), t(`${when.tr}Yaklaşık ${v(milliamps, 'tr')} mA geçer, LED en çok ${v(limit, 'tr')} mA'e dayanır. Daha büyük bir direnç kullan.`, `${when.en}About ${v(milliamps, 'en')} mA flow, the LED survives ${v(limit, 'en')} mA. Use a larger resistor.`), ends);
      // Many small currents add up at the leg of a row: there the parts of a milliampere count.
    } else for (const { pin, up, by } of pins) load(pin, up, by, called === undefined ? milliamps : ((volts - drop) / ohms) * 1000, me, true, [placed.uid, A]);
  }

  /** Too much voltage that does not come over a plain wire: through a closed switch, a knob or resistors. */
  function hidden(k: Known, to: Contact, max: number): void {
    const what = `${to.pin.label ?? to.pin.id}`;
    const title = t('Pine fazla gerilim geliyor', 'Too much voltage on a pin');
    for (const s of circuit.near(k, true)) {
      const from = s.k === k ? undefined : driversOf(s.k, to)[0];
      if (!from || from.volts <= max + 0.001) continue;
      add(
        'too-many-volts',
        'danger',
        title,
        t(`${WHEN[s.how].tr}${name(from.c).tr} ${from.c.pin.id} pininden ${v(from.volts, 'tr')} V gelir. ${name(to).tr} ${what} en çok ${v(max, 'tr')} V'a dayanır. Bu ucu daha düşük gerilime bağla.`, `${WHEN[s.how].en}${from.c.pin.id} of ${name(from.c).en} gives ${v(from.volts, 'en')} V. ${what} of ${name(to).en} survives ${v(max, 'en')} V at most. Connect this end to a lower voltage.`),
        [end(from.c), end(to)],
      );
      return;
    }
    const open = circuit.throughResistors(k, (n) => driversOf(n, to).find(({ c }) => isSignal(c))?.volts);
    if (!open) return;
    const volts = Math.min(open.volts, ...k.real.flatMap((c) => holds(c, open) ?? []));
    if (volts > max + 0.05)
      add(
        'too-many-volts',
        'caution',
        title,
        t(`${name(to).tr} ${what} pinine dirençlerin üzerinden ${v(Math.round(volts * 10) / 10, 'tr')} V'a kadar gelebilir, sınırı ${v(max, 'tr')} V. Akım küçük kalır ama pin zamanla bozulabilir. Daha düşük bir gerilim kullan ya da GND'ye giden direnci küçült.`, `Up to ${v(Math.round(volts * 10) / 10, 'en')} V can reach ${what} of ${name(to).en} through the resistors, its limit is ${v(max, 'en')} V. The current stays small, but the pin can suffer over time. Use a lower voltage or a smaller resistor to GND.`),
        [end(to)],
      );
  }

  /** Volts at which a diode on the wire lets the rest flow away: a Zener diode into ground, any other one into a supply. */
  function holds(c: Contact, open: { volts: number; ohms: number }): number | undefined {
    const { zenerVolts, forwardMilliamps } = c.item.limits;
    if (c.pin.id === 'K' && zenerVolts && netOf(c.placed, 'A')?.grounds.length) return zenerVolts.value;
    const rail = c.pin.id === 'A' && isDiode(c.item) ? netOf(c.placed, 'K')?.volts : undefined;
    const drop = limitOf(c.item, 'forwardVolts', c.placed)?.value;
    if (rail === undefined || drop === undefined) return undefined;
    // With less current than in the data sheet less voltage stays across it.
    const milliamps = Math.max(0.001, ((open.volts - rail - drop) / open.ohms) * 1000);
    return rail + (forwardMilliamps ? Math.max(0, drop + 0.052 * Math.log(milliamps / forwardMilliamps.value)) : drop);
  }

  /** Two small regulators on one line. They never agree to the last hundredth of a volt. */
  function checkRegulators(k: Known): void {
    const [a, b] = k.rails.filter((r, i, rails) => r.volts <= 3.6 && rails.findIndex((o) => o.placed.uid === r.placed.uid) === i && regulates(r, k));
    if (!a || !b || a.volts !== b.volts) return;
    add(
      'two-regulators',
      'caution',
      t('İki regülatörün çıkışı birbirine bağlı', 'The outputs of two regulators are joined'),
      t(
        `${name(a).tr} ${a.pin.label ?? a.pin.id} ve ${name(b).tr} ${b.pin.label ?? b.pin.id} aynı hattı ${v(a.volts, 'tr')} V'ta tutmaya çalışıyor. Gerilimleri hiçbir zaman tam aynı değildir; biri ötekine akım iter ve ikisi de ısınabilir. Aralarındaki kabloyu çıkar, yalnız GND'leri birleşik kalsın.`,
        `${a.pin.label ?? a.pin.id} of ${name(a).en} and ${b.pin.label ?? b.pin.id} of ${name(b).en} both try to hold this line at ${v(a.volts, 'en')} V. Their voltages are never quite the same; one pushes current into the other and both can get hot. Take the wire between them away and keep only the grounds joined.`,
      ),
      [end(a), end(b)],
    );
  }

  /** Whether a regulator stands behind this pin that gets its power from somewhere else just now. */
  function regulates(r: Rail, k: Known): boolean {
    const { placed, item } = r;
    if (item.kind === 'board') return item.pins.some((p) => p.kind === 'rail' && (p.volts ?? 0) > r.volts) && (feedOf(project, items, placed) !== 'none' || feedersOf(project, items, placed.uid).some((f) => netOf(placed, f.pin) !== k));
    return item.pins.some((p) => p.kind === 'supply' && netOf(placed, p.id) !== k && feed(placed, p.id));
  }

  /** An output that only joins with ground leaves the pin that reads it in the air half of the time. */
  function checkOpenOutput(k: Known): void {
    const out = k.real.find((c) => has(c, 'SINK'));
    const reader = k.real.find((c) => c.item.kind === 'board' && (c.pin.kind === 'io' || c.pin.kind === 'input'));
    const volts = reader && level(reader);
    if (!out || !reader || volts === undefined || k.rails.length || k.grounds.length || [out, reader].some((c) => notes(c, HELD_UP))) return;
    // Modules, motors and coils on the same wire may lift it, and so may a light sensor.
    if (k.ways.some((w) => w.kind === 'unknown') || k.real.some((c) => c.item.kind === 'part' && !has(c, 'SINK') && c.pin.kind !== 'input' && c.pin.kind !== 'control' && !LINKS.has(c.item.category) && !isDiode(c.item))) return;
    if (circuit.walk(k, out.placed.uid, 'up').some((s) => s.k.rails.length || (s.k !== k && s.k.real.some(canDrive)))) return;
    // Many modules bring the resistor along.
    const own = (out.item.resistors ?? []).flatMap(([a, b]) => (netOf(out.placed, a) === k ? [b] : netOf(out.placed, b) === k ? [a] : []));
    if (own.some((id) => feed(out.placed, id))) return;
    // The chip behind the output may survive less than the resistor inside the board gives it.
    const bears = (limitAt(out, 'ioVoltsMax') ?? Infinity) >= volts;
    const inside = bears && reader.pin.kind === 'io' && !notes(reader, NO_PULL_UP);
    add(
      'open-output',
      inside ? 'info' : 'caution',
      t('Bu çıkış tek başına 1 veremez', 'This output cannot give a 1 by itself'),
      t(
        `${name(out).tr} ${out.pin.label ?? out.pin.id} bacağı yalnız GND'ye bağlanabilir. Bağlanmadığı zaman ${reader.pin.id} pini boşta kalır ve gelişigüzel 0 ya da 1 okur. ${reader.pin.id} ile ${v(bears ? volts : 3.3, 'tr')} V arasına 10 kΩ koy.${inside ? ` Programda bu pini INPUT_PULLUP yapmak da yeter; o zaman kartın içindeki direnç aynı işi görür.` : ''}`,
        `${out.pin.label ?? out.pin.id} of ${name(out).en} can only join with GND. While it does not, ${reader.pin.id} is left in the air and reads 0 or 1 at random. Put 10 kΩ between ${reader.pin.id} and ${v(bears ? volts : 3.3, 'en')} V.${inside ? ` Setting the pin to INPUT_PULLUP in the program is enough too; then a resistor inside the board does the same.` : ''}`,
      ),
      [end(out), end(reader)],
    );
  }

  /** A program only lets go of the two wires of a loose TM1637, and a resistor makes them 1. The modules with this chip have those resistors on the board. */
  function checkTwoWires(k: Known): void {
    const chip = k.real.find(({ item: { works }, pin }) => works?.as === 'tm1637' && jobOf(works, 'digits').length && [...jobOf(works, 'clock'), ...jobOf(works, 'data')].includes(pin.id));
    const from = chip && k.real.find((c) => c.item.kind === 'board' && isSignal(c));
    if (!from || k.ways.some((w) => w.kind === 'resistor' && w.to.rails.length)) return;
    add(
      'no-pull-up',
      'caution',
      t('Bu hatta direnç yok', 'This line has no resistor'),
      t(
        `${name(chip).tr} ${chip.pin.id} hattını 1'e bir direnç çeker; TM1637Display kütüphanesi hattı yalnız bırakır. Hazır modüllerde bu direnç kartın üstündedir, tek başına çipte yoktur. ${chip.pin.id} ile besleme arasına 10 kΩ koy; yoksa gösterge bazen çalışır, bazen çalışmaz.`,
        `A resistor pulls the line ${chip.pin.id} of ${name(chip).en} up to 1; the library TM1637Display only lets go of it. Ready-made modules have this resistor on the board, the chip alone does not. Put 10 kΩ between ${chip.pin.id} and the supply; without it the display may work one day and fail the next.`,
      ),
      [end(chip), end(from)],
    );
  }

  /** The inputs of a CMOS chip take no current. One without a wire follows every little disturbance. */
  function checkInputs(placed: Placed, item: Item, me: Text): void {
    // The threshold of a CMOS input is a share of the supply; older families have a fixed one and read a loose input as 1.
    // The MAX7219 is CMOS with a fixed threshold.
    if (item.category !== 'chip' || !(item.limits.inputHighVoltsMin?.ofSupply || item.works?.as === 'max7219') || !item.pins.some((p) => p.kind === 'supply' && feed(placed, p.id))) return;
    const isInput = (p: Pin) => p.kind === 'input' || p.kind === 'control';
    const loose = item.pins.filter((p) => isInput(p) && !p.optional && (netOf(placed, p.id)?.real.every((c) => c.item.kind === 'part' && isInput(c.pin)) ?? true));
    if (!loose.length) return;
    const list = loose.map((p) => p.label ?? p.id).join(', ');
    add(
      'loose-input',
      'caution',
      t('Çipin girişi boşta', 'An input of the chip is loose'),
      t(`${me.tr} için ${list} bir yere bağlı değil. Boştaki giriş gelişigüzel 0 ya da 1 okur; çip bir gün çalışır, ertesi gün çalışmaz. Kullanmadığın girişi GND'ye ya da artıya bağla. Pinin açıklaması birini söylüyorsa onu seç.`, `${list} of ${me.en} ${loose.length > 1 ? 'are' : 'is'} not connected to anything. A loose input reads 0 or 1 at random; the chip works one day and fails the next. Connect an input that you do not use to GND or to plus. If the notes of the pin name one of them, take that one.`),
      loose.map((p): End => [placed.uid, p.id]),
    );
  }

  for (const { ends, title, text } of empty) if (!found.some((f) => ends.every(([uid, hole]) => f.pins.some((e) => e[0] === uid && e[1] === hole)))) add('empty-half', 'caution', title, text, ends);

  for (const { pins, text } of oneWireInputs(circuit)) if (!found.some((f) => f.pins.some((e) => e[0] === pins[0]![0] && e[1] === pins[0]![1]))) add('one-wire-input', 'caution', t('Girişin bir ucu boşta', 'One end of the input is loose'), text, pins);

  // Everything that hangs on one signal pin
  for (const { pin, up, parts } of loads.values()) {
    const list = [...parts.values()];
    const sum = Math.round(list.reduce((s, p) => s + p.milliamps, 0) * 10) / 10;
    const down = limitOf(pin.item, 'ioMilliampsSafe', pin)?.value;
    const safe = (up ? limitOf(pin.item, 'ioMilliampsUp', pin)?.value : undefined) ?? down;
    const most = limitOf(pin.item, 'ioMilliampsMax', pin)?.value;
    if (told.has(end(pin).join(' ')) || safe === undefined || sum <= safe) continue;
    const [one] = list;
    // Lights that share this leg, each behind a resistor of its own.
    const common = [...parts.keys()].every((by) => by.includes(' '));
    if (down !== undefined && safe < down && sum <= down && list.length === 1 && one!.light) {
      add('weak-up', 'caution', t('Pin bu yönde çok zayıf', 'The pin is too weak in this direction'), t(`${name(pin).tr} ${pin.pin.id} pini 1 iken yalnız ${v(safe, 'tr')} mA verebilir, LED çok sönük kalır. GND yönünde güçlüdür: artı → direnç → LED'in uzun bacağı, kısa bacak → ${pin.pin.id}. O zaman pin 0 olunca LED yanar.`, `${pin.pin.id} of ${name(pin).en} gives only ${v(safe, 'en')} mA while it is 1, so the LED stays very dim. It is strong towards GND: plus → resistor → long leg of the LED, short leg → ${pin.pin.id}. Then the LED is on while the pin is 0.`), [one!.at, end(pin)]);
      continue;
    }
    add(
      'pin-current',
      most !== undefined && sum > most ? 'danger' : 'caution',
      t('Pinden fazla akım geçiyor', 'Too much current through a pin'),
      list.length > 1 && common
        ? t(`Işıkların hepsi birden yanarsa ${pin.pin.id} pininden toplam yaklaşık ${v(sum, 'tr')} mA geçer, önerilen en çok ${v(safe, 'tr')} mA. Dirençleri büyüt ya da ortak bacağı bir transistörle bağla.`, `If all the lights are on at once, about ${v(sum, 'en')} mA flow through ${pin.pin.id}, the recommended maximum is ${v(safe, 'en')} mA. Use larger resistors or connect the common leg through a transistor.`)
        : list.length > 1
        ? t(`${pin.pin.id} pininden toplam yaklaşık ${v(sum, 'tr')} mA geçer, önerilen en çok ${v(safe, 'tr')} mA. Parçaları başka pinlere dağıt ya da araya transistör koy.`, `About ${v(sum, 'en')} mA flow through ${pin.pin.id} in total, the recommended maximum is ${v(safe, 'en')} mA. Spread the parts over other pins or put a transistor in between.`)
        : one!.light
          ? t(`${pin.pin.id} pininden yaklaşık ${v(sum, 'tr')} mA geçer, önerilen en çok ${v(safe, 'tr')} mA. Daha büyük bir direnç kullan.`, `About ${v(sum, 'en')} mA flow through ${pin.pin.id}, the recommended maximum is ${v(safe, 'en')} mA. Use a larger resistor.`)
          : t(`${one!.me.tr} ${v(sum, 'tr')} mA çeker, ${pin.pin.id} pini için önerilen en çok ${v(safe, 'tr')} mA. Araya transistör koy ya da daha az çeken bir parça kullan.`, `${one!.me.en} draws ${v(sum, 'en')} mA, the recommended maximum for ${pin.pin.id} is ${v(safe, 'en')} mA. Put a transistor in between or use a part that draws less.`),
      [...list.map((p) => p.at), end(pin)],
    );
  }

  // What all pins of a board give together, when each of them alone is fine
  for (const { placed, item } of all) {
    const most = item.kind === 'board' ? limitOf(item, 'ioMilliampsTotal', placed)?.value : undefined;
    if (most === undefined) continue;
    for (const up of [true, false]) {
      const mine = [...loads.values()].filter((l) => l.up === up && l.pin.placed.uid === placed.uid);
      // All rows of a field of lights get their current through the same resistors, so it counts once.
      const field = new Map<string, number>();
      let sum = 0;
      for (const { parts } of mine)
        for (const [by, { milliamps }] of parts) {
          const before = (by.includes(' ') && field.get(by)) || 0;
          sum += Math.max(0, milliamps - before);
          if (by.includes(' ')) field.set(by, Math.max(before, milliamps));
        }
      sum = Math.round(sum);
      const me = nameOf(placed, item);
      if (sum > most)
        add(
          'board-current',
          'caution',
          t('Pinler birlikte fazla akım taşıyor', 'The pins carry too much current together'),
          t(`${mine.length} pin aynı anda açılırsa toplam yaklaşık ${v(sum, 'tr')} mA geçer. ${me.tr} kartının bütün pinleri birlikte en çok ${v(most, 'tr')} mA taşıyabilir. Daha büyük dirençler kullan ya da akımı bir transistörle doğrudan beslemeden al.`, `If ${mine.length} pins are on at the same time, about ${v(sum, 'en')} mA flow in total. All pins of ${me.en} together may carry ${v(most, 'en')} mA at most. Use larger resistors, or take the current straight from the supply with a transistor.`),
          mine.map((l) => end(l.pin)),
        );
    }
  }

  // Two supplies without a common ground
  const group = new Map<string, string>();
  const root = (uid: string): string => {
    const up = group.get(uid);
    return up === undefined || up === uid ? uid : root(up);
  };
  for (const { real } of known.values()) for (const c of real) group.set(root(sideOf(c)), root(sideOf(real[0]!)));
  /** Where the ground of a source is: its nets and the source itself. A battery on top of another one has the ground of that one. */
  const groundOf = (s: { placed: Placed; item: Item }): (Known | string)[] => {
    const nets = s.item.pins.filter((p) => p.kind === 'ground').flatMap((p) => netOf(s.placed, p.id) ?? []);
    const under = nets.find((k) => !k.grounds.length)?.rails[0];
    return under ? groundOf(under) : [s.placed.uid, ...nets.flatMap((k) => circuit.near(k).map((n) => n.k))];
  };
  // On the desk two ends fit into one hole of a breadboard, on the table they do not.
  // A model that is understood only in part is not worked out at all, and a dead part says nothing by itself.
  for (const placed of project.items) {
    const item = items.get(placed.item);
    const wrong = item?.own?.model && readSpice(item.own.code, item.own.model.name).mistakes.find((m) => !m.note);
    if (!item || !wrong) continue;
    const me = nameOf(placed, item);
    add('model-mistake', 'caution', t('Bu model hesaplanamıyor', 'This model cannot be worked out'), t(`${me.tr} devrede hiçbir şey yapmaz, çünkü modelinin ${wrong.line}. satırı anlaşılmıyor: ${wrong.text.tr} Parçayı seç, modeli aç ve o satırı düzelt.`, `${me.en} does nothing in the circuit, because line ${wrong.line} of its model is not understood: ${wrong.text.en} Choose the part, open its model and put that line right.`), [[placed.uid, item.pins[0]!.id]]);
  }

  for (const placed of project.items) {
    const item = items.get(placed.item);
    if (item?.category !== 'breadboard') continue;
    const used = usedHoles(project, items, placed, item);
    for (const [hole, ends] of used)
      if (ends.length > 1) {
        const whole = !item.joined?.find((g) => g.includes(hole))?.some((id) => !used.has(id));
        add(
          'full-hole',
          'caution',
          t('Bir delikte iki uç var', 'Two ends in one hole'),
          t(`Breadboard'un ${hole} deliğine yalnız bir uç sığar. ${whole ? 'Bu sırada boş delik kalmadı: bir kabloyla boş bir sıraya geç, ötekini oraya tak.' : 'Kablolardan birini aynı sıradaki boş bir deliğe al; bağlantı aynı kalır.'}`, `Hole ${hole} of the breadboard only takes one end. ${whole ? 'This row has no free hole left: lead a wire to an empty row and put the other end there.' : 'Move one of the wires to a free hole in the same row; the connection stays the same.'}`),
          [[placed.uid, hole]],
        );
      }
  }
  const sources = all.filter(({ placed, item }) => givesPower(item) && item.pins.some((p) => nets.of(placed.uid, p.id)));
  // A short circuit has to go first; until then this would only confuse.
  for (const [i, s] of (found.some((f) => f.rule === 'short') ? [] : sources).entries()) {
    // Two circuits that do not touch each other may each have their own ground.
    const peers = sources.slice(0, i).filter((o) => root(o.placed.uid) === root(s.placed.uid));
    const mine = groundOf(s);
    const other = peers.length && !peers.some((o) => groundOf(o).some((k) => mine.includes(k))) ? peers[0]! : undefined;
    if (other)
      add(
        'no-common-ground',
        'caution',
        t('GND\'ler birleşik değil', 'The grounds are not connected'),
        t(`${nameOf(other.placed, other.item).tr} ile ${nameOf(s.placed, s.item).tr} arasında GND bağlantısı yok. Aralarındaki sinyaller anlamsız kalır.`, `${nameOf(other.placed, other.item).en} and ${nameOf(s.placed, s.item).en} do not share GND. Signals between them have no meaning.`),
        [other, s].flatMap(({ placed, item }) => item.pins.filter((p) => p.kind === 'ground').slice(0, 1).map((p): End => [placed.uid, p.id])),
      );
  }

  for (const b of budgetOf(circuit)) {
    // The makers of small batteries name no largest current. One that would be empty within the hour does not hold its voltage either.
    if (b.max === undefined && b.capacity !== undefined && b.steady > b.capacity)
      add(
        'battery-weak',
        'info',
        t('Pil bu akımı uzun süre veremez', 'The battery cannot give this current for long'),
        t(
          `Bağlı parçaların hepsi birden çalışırsa ${v(b.steady, 'tr')} mA çeker. ${b.name.tr} bu akımla en çok ${v(Math.round((b.capacity / b.steady) * 60), 'tr')} dakika dayanır; gerilimi daha önce düşer ve motorlar güçsüz kalır. Gerçek devrede en az ${v(b.steady, 'tr')} mA verebilen bir besleme kullan.`,
          `If all parts run at once they draw ${v(b.steady, 'en')} mA. ${b.name.en} lasts ${v(Math.round((b.capacity / b.steady) * 60), 'en')} minutes at most with that; its voltage falls earlier and the motors get weak. For a real circuit use a supply that can give at least ${v(b.steady, 'en')} mA.`,
        ),
        [[b.uid, b.pin]],
      );
    if (b.max === undefined || b.total <= b.max) continue;
    // Enough while it runs, but not for the short peaks: that is a warning, not a fault.
    if (b.sure.total <= b.max)
      add(
        'power-peak',
        'info',
        t('Besleme, motorların tam gücüne yetmez', 'Less than the motors take at full power'),
        t(`Motorlar birden tam güçte kalkarsa ya da zorlanırsa bağlı parçalar ${v(b.total, 'tr')} mA çeker, ${b.name.tr} ${b.pin} pini en çok ${v(b.max, 'tr')} mA verir. Program motorları yavaş kaldırırsa ve tam güç istemezse yeter.`, `When the motors start at full power or strain, the parts draw ${v(b.total, 'en')} mA; ${b.pin} of ${b.name.en} gives ${v(b.max, 'en')} mA at most. It is enough as long as the program starts them slowly and does not ask for full power.`),
        [[b.uid, b.pin]],
      );
    else if (b.sure.least > b.max)
      add(
        'power',
        'danger',
        t('Besleme yetmez', 'The supply is too weak'),
        t(`${b.name.tr} ${b.pin} pini en çok ${v(b.max, 'tr')} mA verir, bağlı parçalar ${v(b.steady, 'tr')} mA çeker. Ayrı bir besleme kullan.`, `${b.pin} of ${b.name.en} gives ${v(b.max, 'en')} mA at most, the parts draw ${v(b.steady, 'en')} mA. Use a separate supply.`),
        [[b.uid, b.pin]],
      );
    else if (b.sure.steady > b.max)
      add(
        'power-peak',
        'caution',
        t('Servoların hepsi birden dönerse besleme yetmez', 'Too weak when all servos turn at once'),
        t(`Servoların hepsi birden dönerse bağlı parçalar ${v(b.steady, 'tr')} mA çeker, ${b.name.tr} ${b.pin} pini en çok ${v(b.max, 'tr')} mA verir. Servoları sırayla döndür ya da daha güçlü bir besleme seç.`, `If all servos turn at once the parts draw ${v(b.steady, 'en')} mA, ${b.pin} of ${b.name.en} gives ${v(b.max, 'en')} mA at most. Turn them one after the other or choose a stronger supply.`),
        [[b.uid, b.pin]],
      );
    else
      add(
        'power-peak',
        'caution',
        t('Besleme anlık akıma yetmeyebilir', 'The supply may fail at peaks'),
        t(`Bağlı parçalar kısa süreliğine ${v(b.total, 'tr')} mA çekebilir, ${b.name.tr} ${b.pin} pini en çok ${v(b.max, 'tr')} mA verir. Kart o anda yeniden başlayabilir; ayrı besleme daha güvenlidir.`, `The parts can draw ${v(b.total, 'en')} mA for a moment, ${b.pin} of ${b.name.en} gives ${v(b.max, 'en')} mA at most. The board may restart then; a separate supply is safer.`),
        [[b.uid, b.pin]],
      );
  }

  const order = { danger: 0, caution: 1, info: 2 };
  return unique(found).sort((a, b) => order[a.level] - order[b.level]);
}

function unique(list: Finding[]): Finding[] {
  const seen = new Set<string>();
  return list.filter((f) => {
    const k = `${f.rule}|${f.text.en}`;
    return !seen.has(k) && seen.add(k);
  });
}

/** What hangs on every power pin in use, and how much current it takes. */
export const powerBudget = (project: Project, items: Items): PowerBudget[] => budgetOf(new Circuit(project, items));

/** A motor draws its peak only while it starts or strains, and hardly ever more than two do so in the same instant: the two wheels of a robot, the two joints that carry an arm. */
const STRAIN = 2;

/** The power pin that feeds a bare motor or coil: straight or over a switch, else through the driver or the transistor that it hangs on. */
function feederOf(circuit: Circuit, placed: Placed, item: Item): { rail: Known; chops: boolean } | undefined {
  const railAt = (k: Known | undefined) => k && circuit.near(k).find((s) => s.k.rails.length && !s.k.grounds.length)?.k;
  const nets = item.pins.flatMap((p) => circuit.at(placed, p.id) ?? []);
  const straight = nets.map(railAt).find(Boolean);
  if (straight) return { rail: straight, chops: false };
  for (const c of nets.flatMap((k) => circuit.near(k)).flatMap((s) => s.k.real)) {
    if (c.placed.uid === placed.uid) continue;
    const works = c.item.works;
    const power = works && 'pins' in works && works.pins && 'power' in works.pins ? (works.pins as { power?: unknown }).power : undefined;
    const through = typeof power === 'string' ? [power] : c.item.category === 'semiconductor' ? c.item.pins.map((p) => p.id).filter((id) => id !== c.pin.id) : [];
    const rail = through.map((id) => railAt(circuit.at(c.placed, id))).find(Boolean);
    if (rail) return { rail, chops: works?.as === 'step-driver' };
  }
  return undefined;
}

/** A resistor sets how much a loose MAX7219 sends through its lights, and the peak of its sheet stands for 40 mA each. */
function lessPeak(circuit: Circuit, placed: Placed, item: Item): number | undefined {
  const { supplyMilliamps: own, supplyMilliampsPeak: peak } = item.limits;
  const leg = item.works?.as === 'max7219' ? jobOf(item.works, 'current')[0] : undefined;
  const k = leg === undefined ? undefined : circuit.at(placed, leg);
  const ohms = k && circuit.walk(k, placed.uid, 'up').flatMap((s) => (s.ohms && s.k.rails.length ? [s.ohms] : []));
  if (!own || !peak || !ohms?.length) return undefined;
  // Lights of 2 V leave 3 V of the 5 V for the chip.
  return Math.round(own.value + (peak.value - own.value) * Math.min(1, max7219Milliamps(Math.min(...ohms), 3) / 40));
}

function budgetOf(circuit: Circuit): PowerBudget[] {
  const byRail = new Map<Known, Map<string, PowerUse>>();
  /** Motors and coils without electronics of their own. */
  const bare = new Set<string>();
  const items = new Map(circuit.all.map(({ placed, item }) => [placed.uid, item]));
  for (const { placed, item } of circuit.all) {
    if (item.kind === 'board') continue;
    const typical = item.limits.supplyMilliamps?.value;
    const peak = lessPeak(circuit, placed, item) ?? item.limits.supplyMilliampsPeak?.value;
    const hangs = (rail: Known, known = true) => {
      const uses = byRail.get(rail) ?? new Map<string, PowerUse>();
      byRail.set(rail, uses);
      uses.set(placed.uid, { uid: placed.uid, name: nameOf(placed, item), ...(typical === undefined || !known ? {} : { milliamps: typical }), ...(peak === undefined || !known ? {} : { peak }) });
    };
    for (const p of item.pins) {
      const k = p.kind === 'supply' ? circuit.at(placed, p.id) : undefined;
      const rail = k && circuit.near(k).find((s) => s.k.rails.length)?.k;
      if (rail && !rail.grounds.length) hangs(rail);
    }
    if ((typical ?? peak) !== undefined && !item.pins.some((p) => p.kind === 'supply')) {
      // A driver that chops takes less from the supply than flows in the coils. How much less is not known here.
      const by = feederOf(circuit, placed, item);
      if (by) {
        hangs(by.rail, !by.chops);
        bare.add(placed.uid);
      }
    }
  }
  return [...byRail].map(([k, uses]) => {
    // An adapter on the 5V pin of a board carries everything, also the board.
    const rail = k.rails.find((c) => c.item.kind !== 'board') ?? k.rails[0]!;
    const list = [...uses.values()];
    const max = currentLimit(rail) ?? limitOf(rail.item, 'railMilliampsMax', rail)?.value;
    const capacity = limitOf(rail.item, 'capacityMilliampHours', rail)?.value;
    const running = (u: PowerUse) => u.milliamps ?? u.peak ?? 0;
    const more = (u: PowerUse) => (u.peak ?? running(u)) - running(u);
    const sum = (of: PowerUse[], what: (u: PowerUse) => number, most = of.length) => of.map(what).sort((a, b) => b - a).slice(0, most).reduce((s, n) => s + n, 0);
    const round = (n: number) => Math.round(n * 100) / 100;
    const count = (of: PowerUse[]) => {
      const motors = of.filter((u) => ['motor', 'driver'].includes(items.get(u.uid)!.category));
      const servos = motors.filter((u) => items.get(u.uid)!.works?.as.startsWith('servo'));
      const steady = sum(of, running);
      return {
        steady: round(steady),
        total: round(steady + sum(of.filter((u) => !motors.includes(u)), more) + sum(motors, more, STRAIN)),
        least: round(steady - sum(servos, running) + sum(servos, running, Math.max(STRAIN, Math.ceil(servos.length / 2)))),
      };
    };
    const all = count(list);
    return {
      uid: rail.placed.uid,
      pin: rail.pin.id,
      name: name(rail),
      volts: rail.volts,
      ...(max === undefined ? {} : { max }),
      ...(capacity === undefined ? {} : { capacity }),
      uses: list,
      steady: all.steady,
      total: all.total,
      sure: count(rail.item.kind === 'board' ? list : list.filter((u) => !bare.has(u.uid))),
      unknown: list.filter((u) => u.peak === undefined && u.milliamps === undefined).length,
    };
  });
}
