import { limitOf, titleOf, type Item, type Pin, type Text } from '@coff/catalog';
import { buildNets, type Contact, type Net, type Nets } from './nets.ts';
import type { End, Items, Placed, Project } from './project.ts';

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
  uses: PowerUse[];
  total: number;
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

const isBreadboard = (c: Contact): boolean => c.item.category === 'breadboard';
const isSignal = (c: Contact): boolean => c.pin.kind === 'io' || c.pin.kind === 'input' || c.pin.kind === 'output';
const isDiode = (item: Item): boolean => item.category === 'semiconductor' && item.pins.length === 2 && item.pins.some((p) => p.id === 'A') && item.pins.some((p) => p.id === 'K');
const isResistor = (item: Item): boolean => item.category === 'passive' && item.props?.ohms !== undefined && item.pins.length === 2;

interface Known {
  net: Net;
  real: Contact[];
  rails: Contact[];
  grounds: Contact[];
  volts: number | undefined;
}

/** Everything the rules need to know about the circuit, worked out once. */
function study(project: Project, items: Items): { nets: Nets; known: Map<Net, Known> } {
  const nets = buildNets(project, items);
  const known = new Map<Net, Known>();
  for (const net of nets.list) {
    const real = net.contacts.filter((c) => !isBreadboard(c));
    const rails = real.filter((c) => c.pin.kind === 'rail' && c.pin.volts !== undefined);
    const grounds = real.filter((c) => c.pin.kind === 'ground');
    known.set(net, { net, real, rails, grounds, volts: rails.length ? Math.max(...rails.map((c) => c.pin.volts!)) : undefined });
  }
  return { nets, known };
}

const items2 = (project: Project, items: Items): { placed: Placed; item: Item }[] =>
  project.items.flatMap((placed) => {
    const item = items.get(placed.item);
    return item && item.category !== 'breadboard' ? [{ placed, item }] : [];
  });

/** A source of ground is a board or a battery, not the ground pin of a sensor. */
const givesPower = (item: Item): boolean => item.kind === 'board' || item.pins.some((p) => p.kind === 'rail' && p.volts !== undefined);

/** Checks the wiring. Works without any program: it only looks at how things are connected. */
export function checkProject(project: Project, items: Items): Finding[] {
  const { nets, known } = study(project, items);
  const all = items2(project, items);
  const found: Finding[] = [];
  const add = (rule: string, level: Finding['level'], title: Text, text: Text, pins: End[]) => found.push({ rule, level, title, text, pins });
  const netOf = (p: Placed, pin: string): Known | undefined => {
    const net = nets.of(p.uid, pin);
    return net && known.get(net);
  };

  /** Voltage at which an item drives its signals. */
  const level = (c: Contact): number | undefined => {
    if (c.item.limits.logicVolts) return c.item.limits.logicVolts.value;
    if (c.item.kind === 'board') return undefined;
    const supply = c.item.pins.find((p) => p.kind === 'supply');
    return supply && netOf(c.placed, supply.id)?.volts;
  };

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
    // Two different supplies on one wire
    const other = k.rails.find((c) => c.pin.volts !== k.rails[0]?.pin.volts);
    if (other) {
      const a = k.rails[0]!;
      add(
        'two-supplies',
        'danger',
        t('İki farklı gerilim birbirine bağlı', 'Two different voltages are connected'),
        t(
          `${a.pin.id} (${v(a.pin.volts!, 'tr')} V) ile ${other.pin.id} (${v(other.pin.volts!, 'tr')} V) aynı hatta. İkisini ayır.`,
          `${a.pin.id} (${v(a.pin.volts!, 'en')} V) and ${other.pin.id} (${v(other.pin.volts!, 'en')} V) are on the same wire. Separate them.`,
        ),
        [end(a), end(other)],
      );
    }
    // Voltage on signal pins
    const seen = new Set<string>();
    for (const to of k.real) {
      if (!isSignal(to) || to.pin.kind === 'output') continue;
      const max = limitOf(to.item, 'ioVoltsMax', to)?.value;
      const drivers = [
        ...k.rails.map((c) => ({ c, volts: c.pin.volts! })),
        ...k.real.flatMap((c) => {
          const volts = isSignal(c) && c.pin.kind !== 'input' ? level(c) : undefined;
          return volts === undefined ? [] : [{ c, volts }];
        }),
      ].filter(({ c }) => c.placed.uid !== to.placed.uid);
      const worst = drivers.sort((a, b) => b.volts - a.volts)[0];
      if (!worst || seen.has(to.placed.uid)) continue;
      const fromSignal = isSignal(worst.c);
      if (max !== undefined && worst.volts > max + 0.001) {
        seen.add(to.placed.uid);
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
      const high = to.item.limits.inputHighVoltsMin?.value;
      const best = drivers.filter(({ c }) => isSignal(c))[0];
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
    const driver = control && k.real.find((c) => c.placed.uid !== control.placed.uid && (c.pin.kind === 'io' || c.pin.kind === 'output' || (has(control, 'BASE') && c.pin.kind === 'rail')));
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
      if (digital)
        add(
          'not-analog',
          'caution',
          t('Bu pin gerilim ölçemez', 'This pin cannot measure a voltage'),
          t(`${name(part).tr} bir gerilim veriyor, ama ${digital.pin.id} yalnız 0 ve 1 okur. Analog bir pin seç.`, `${name(part).en} gives a voltage, but ${digital.pin.id} only reads 0 and 1. Choose an analog pin.`),
          [end(part), end(digital)],
        );
    }
    // Two parts with one address
    const bus = parts.filter((c) => has(c, 'I2C SDA') && c.item.i2c);
    const byAddress = new Map<string, Contact>();
    for (const c of bus) {
      const address = String(c.placed.props?.address ?? c.item.i2c!.addresses[0]);
      const first = byAddress.get(address);
      if (first)
        add(
          'same-address',
          'caution',
          t('İki parçanın adresi aynı', 'Two parts have the same address'),
          t(
            `${name(first).tr} ile ${name(c).tr} aynı hatta ${address} adresini kullanıyor; kart ikisini ayırt edemez.${c.item.i2c!.addresses.length > 1 ? ` Birinin adresini ${c.item.i2c!.addresses[1]} yap.` : ''}`,
            `${name(first).en} and ${name(c).en} both use the address ${address} on this bus, so the board cannot tell them apart.${c.item.i2c!.addresses.length > 1 ? ` Set one of them to ${c.item.i2c!.addresses[1]}.` : ''}`,
          ),
          [end(first), end(c)],
        );
      else byAddress.set(address, c);
    }
    // What the maker says about the pins in use
    if (k.real.length > 1 && !k.rails.length && !k.grounds.length)
      for (const c of boards)
        for (const note of c.pin.notes ?? [])
          if (note.level !== 'info') add('pin-note', note.level === 'danger' ? 'caution' : 'info', t(`${c.pin.id} hakkında`, `About ${c.pin.id}`), note.text, [end(c)]);
  }

  for (const { placed, item } of all) {
    const wired = item.pins.filter((p) => nets.of(placed.uid, p.id));
    if (!wired.length || item.kind === 'board') continue;
    const me = nameOf(placed, item);

    // Supply of the part
    const supplies = item.pins.filter((p) => p.kind === 'supply');
    const min = item.limits.supplyVoltsMin?.value;
    const max = item.limits.supplyVoltsMax?.value;
    for (const p of supplies) {
      const k = netOf(placed, p.id);
      const volts = k?.volts;
      const fromBoard = p.ownSupply && k?.rails.find((c) => c.item.kind === 'board');
      if (fromBoard)
        add(
          'own-supply',
          'danger',
          t('Bu besleme karttan alınmaz', 'This supply must not come from the board'),
          t(`${me.tr} için ${p.label ?? p.id} motorların akımını taşır. Kart bu akımı veremez; pil ya da adaptör bağla ve GND'leri birleştir.`, `${p.label ?? p.id} of ${me.en} carries the current of the motors. The board cannot supply it; connect a battery or an adapter and join the grounds.`),
          [[placed.uid, p.id], end(fromBoard)],
        );
      else if (volts === undefined) {
        const onSignal = k?.real.find((c) => c.item.kind === 'board' && isSignal(c));
        if (onSignal && item.category === 'motor')
          add(
            'motor-on-pin',
            'danger',
            t('Motor pinden beslenmez', 'A pin cannot feed a motor'),
            t(`${me.tr} ${onSignal.pin.id} pininden besleniyor. Motor pinin verebileceğinden çok akım çeker; ayrı besleme kullan ve GND'leri birleştir.`, `${me.en} is fed from ${onSignal.pin.id}. A motor draws far more than a pin can give; use a separate supply and connect the grounds.`),
            [[placed.uid, p.id], end(onSignal)],
          );
        else if (onSignal && feedsOn(item)) {
          // Small parts such as a buzzer may hang on a pin if they draw little enough.
          const need = feedsOn(item)!;
          const safe = limitOf(onSignal.item, 'ioMilliampsSafe', onSignal)?.value;
          const most = limitOf(onSignal.item, 'ioMilliampsMax', onSignal)?.value;
          if (safe !== undefined && need > safe)
            add(
              'pin-current',
              most !== undefined && need > most ? 'danger' : 'caution',
              t('Pinden fazla akım çekiliyor', 'Too much current from a pin'),
              t(`${me.tr} ${v(need, 'tr')} mA çeker, ${onSignal.pin.id} pini için önerilen en çok ${v(safe, 'tr')} mA. Araya transistör koy ya da daha az çeken bir parça kullan.`, `${me.en} draws ${v(need, 'en')} mA, the recommended maximum for ${onSignal.pin.id} is ${v(safe, 'en')} mA. Put a transistor in between or use a part that draws less.`),
              [[placed.uid, p.id], end(onSignal)],
            );
        } else if (supplies.length === 1)
          add('no-supply', 'caution', t('Beslemesi eksik', 'No supply'), t(`${me.tr} için ${p.label ?? p.id} pini bir güç pinine bağlı değil.`, `${p.label ?? p.id} of ${me.en} is not connected to a power pin.`), [[placed.uid, p.id]]);
      } else if (max !== undefined && volts > max + 0.001)
        add(
          'supply-high',
          'danger',
          t('Besleme gerilimi fazla', 'Supply voltage too high'),
          t(`${me.tr} en çok ${v(max, 'tr')} V ister, ${v(volts, 'tr')} V geliyor.`, `${me.en} takes ${v(max, 'en')} V at most, but gets ${v(volts, 'en')} V.`),
          [[placed.uid, p.id], end(k!.rails[0]!)],
        );
      else if (min !== undefined && volts < min - 0.001)
        add(
          'supply-low',
          'caution',
          t('Besleme gerilimi az', 'Supply voltage too low'),
          t(`${me.tr} en az ${v(min, 'tr')} V ister, ${v(volts, 'tr')} V geliyor. Hiç çalışmayabilir ya da yanlış ölçebilir.`, `${me.en} needs ${v(min, 'en')} V at least, but gets ${v(volts, 'en')} V. It may not start or may measure wrongly.`),
          [[placed.uid, p.id], end(k!.rails[0]!)],
        );
    }

    // Ground of the part
    const grounds = item.pins.filter((p) => p.kind === 'ground');
    if (grounds.length && !givesPower(item) && !grounds.some((p) => netOf(placed, p.id)?.grounds.some((c) => c.placed.uid !== placed.uid && givesPower(c.item))))
      add('no-ground', 'caution', t('GND bağlı değil', 'GND is not connected'), t(`${me.tr} için GND pini kartın GND'sine gitmiyor. GND olmadan akım geri dönemez.`, `The GND pin of ${me.en} does not reach the GND of the board. Without it the current has no way back.`), [[placed.uid, grounds[0]!.id]]);

    // Small motor straight on a pin
    if (item.category === 'motor' && !supplies.length) {
      const on = item.pins.flatMap((p) => netOf(placed, p.id)?.real.filter((c) => c.item.kind === 'board' && isSignal(c)) ?? [])[0];
      if (on)
        add(
          'motor-on-pin',
          'danger',
          t('Motor pinden beslenmez', 'A pin cannot feed a motor'),
          t(`${me.tr} doğrudan ${on.pin.id} pinine bağlı. Pin bozulabilir; araya motor sürücü ya da transistör koy.`, `${me.en} is connected straight to ${on.pin.id}. The pin can be damaged; put a motor driver or a transistor in between.`),
          [end(on)],
        );
    }

    // Two legs: the current has to come in at one and leave at the other
    if (item.pins.length === 2 && !givesPower(item)) {
      const [first, second] = item.pins as [Pin, Pin];
      const [a, b] = [netOf(placed, first.id), netOf(placed, second.id)];
      const alone = (k: Known | undefined): boolean => !k || k.real.length < 2;
      if (a && a === b)
        add(
          'same-row',
          'caution',
          t('İki bacak birbirine bağlı', 'Both legs are joined'),
          t(`${me.tr} için iki bacak da aynı yere bağlı, bu yüzden akım parçanın içinden geçmez. Bir bacağı breadboard'da başka bir sıraya tak.`, `Both legs of ${me.en} are connected to the same place, so no current flows through it. Move one leg to another row of the breadboard.`),
          [[placed.uid, first.id], [placed.uid, second.id]],
        );
      else if (alone(a) !== alone(b) && !supplies.length && !grounds.length) {
        const loose = alone(a) ? first : second;
        add('loose-end', 'info', t('Bir bacak boşta', 'One leg is loose'), t(`${me.tr}: ${loose.label ?? loose.id} ucu bir yere bağlı değil, bu yüzden akım geçmez.`, `${me.en}: end ${loose.label ?? loose.id} is not connected to anything, so no current flows.`), [[placed.uid, loose.id]]);
      }
    }

    if (item.category === 'led') checkLed(placed, item, me);
    if (item.category === 'passive') checkCapacitor(placed, item, me);
    if (isDiode(item)) {
      const [a, k] = [netOf(placed, 'A'), netOf(placed, 'K')];
      if (a?.rails.length && k?.grounds.length)
        add('diode-short', 'danger', t('Diyot kısa devre yapıyor', 'The diode makes a short circuit'), t(`${me.tr} artı ile GND arasında ve akımı geçiren yönde duruyor. Diyodu çevir: çizgili ucu (K) artı tarafa gelmeli.`, `${me.en} sits between plus and GND in the direction that lets current through. Turn it round: the end with the ring (K) belongs to the plus side.`), [[placed.uid, 'A'], [placed.uid, 'K']]);
    }
    if (item.category === 'motor' && !supplies.length && item.pins.length === 2) checkCoil(placed, item, me);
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

  /** A motor that a transistor switches off pushes back a high voltage. A diode across it takes that away. */
  function checkCoil(placed: Placed, item: Item, me: Text): void {
    const [a, b] = item.pins.map((p) => netOf(placed, p.id));
    if (!a || !b || a === b) return;
    const sink = [...a.real, ...b.real].find((c) => has(c, 'SINK') && c.item.category === 'semiconductor');
    if (!sink) return;
    const across = all.some(({ placed: p, item: i }) => isDiode(i) && [netOf(p, 'A'), netOf(p, 'K')].every((n) => n === a || n === b));
    if (!across)
      add('no-flyback', 'caution', t('Motorun koruma diyodu yok', 'The motor has no protection diode'), t(`${me.tr} kapanırken ters yönde yüksek gerilim üretir ve ${name(sink).tr} bozulabilir. Motorun iki ucu arasına bir diyot koy; çizgili ucu artı tarafa gelsin.`, `When ${me.en} switches off it pushes back a high voltage that can damage ${name(sink).en}. Put a diode across the motor, with the ring on the plus side.`), [[placed.uid, item.pins[0]!.id], end(sink)]);
  }

  /** A light needs a resistor in its way and the right direction. */
  function checkLed(placed: Placed, item: Item, me: Text): void {
    const plus = item.pins.find((p) => p.id === 'A');
    const minus = item.pins.find((p) => p.id === 'K');
    if (!plus || !minus) return;
    const a = reach(placed, plus.id);
    const k = reach(placed, minus.id);
    if (!a || !k) return;
    const ends: End[] = [[placed.uid, plus.id], [placed.uid, minus.id]];
    if (a.ground && (k.volts ?? 0) > 0 && !k.ground) {
      add('led-reversed', 'caution', t('LED ters bağlı', 'The LED is the wrong way round'), t(`${me.tr} için uzun bacak (A) artı tarafa, kısa bacak (K) GND tarafına gelmeli.`, `The long leg (A) of ${me.en} belongs to the plus side, the short leg (K) to GND.`), ends);
      return;
    }
    if (a.volts === undefined || !k.ground) return;
    const ohms = a.ohms + k.ohms;
    const drop = limitOf(item, 'forwardVolts', placed)?.value;
    const limit = limitOf(item, 'forwardMilliampsMax', placed)?.value;
    if (ohms <= 0) {
      add(
        'led-no-resistor',
        'danger',
        t('LED dirençsiz bağlı', 'LED without a resistor'),
        t(`${me.tr} ile kart arasında direnç yok; akımı sınırlayan bir şey olmadığı için LED ya da pin yanabilir. Araya 220 Ω koy.`, `There is no resistor between ${me.en} and the board. Nothing limits the current, so the LED or the pin can burn out. Add 220 Ω.`),
        ends,
      );
      return;
    }
    if (drop === undefined) return;
    if (a.volts <= drop) {
      add('led-dim', 'caution', t('LED yanmayabilir', 'The LED may stay dark'), t(`${me.tr} yanmak için yaklaşık ${v(drop, 'tr')} V ister, burada ${v(a.volts, 'tr')} V var. Kırmızı bir LED kullan ya da 5 V ile besle.`, `${me.en} needs about ${v(drop, 'en')} V to shine, there are ${v(a.volts, 'en')} V here. Use a red LED or feed it from 5 V.`), ends);
      return;
    }
    const milliamps = ((a.volts - drop) / ohms) * 1000;
    const safe = a.pin && limitOf(a.pin.item, 'ioMilliampsSafe', a.pin)?.value;
    if (limit !== undefined && milliamps > limit)
      add('led-current', 'danger', t('LED\'den fazla akım geçiyor', 'Too much current through the LED'), t(`Yaklaşık ${v(Math.round(milliamps), 'tr')} mA geçer, LED en çok ${v(limit, 'tr')} mA'e dayanır. Daha büyük bir direnç kullan.`, `About ${v(Math.round(milliamps), 'en')} mA flow, the LED survives ${v(limit, 'en')} mA. Use a larger resistor.`), ends);
    else if (safe !== undefined && milliamps > safe)
      add('pin-current', 'caution', t('Pinden fazla akım çekiliyor', 'Too much current from a pin'), t(`${a.pin!.pin.id} pininden yaklaşık ${v(Math.round(milliamps), 'tr')} mA çekilir, önerilen en çok ${v(safe, 'tr')} mA. Daha büyük bir direnç kullan.`, `About ${v(Math.round(milliamps), 'en')} mA come from ${a.pin!.pin.id}, the recommended maximum is ${v(safe, 'en')} mA. Use a larger resistor.`), ends);
  }

  /** Follows resistors from a pin until it meets ground, a supply or a signal pin that can drive. */
  function reach(from: Placed, pin: string): { ground: boolean; volts: number | undefined; ohms: number; pin?: Contact } | undefined {
    const start = netOf(from, pin);
    if (!start) return undefined;
    const queue: { k: Known; ohms: number }[] = [{ k: start, ohms: 0 }];
    const visited = new Set<Net>([start.net]);
    for (let step = queue.shift(); step; step = queue.shift()) {
      const { k, ohms } = step;
      if (k.grounds.length || k.real.some((c) => c.placed.uid !== from.uid && has(c, 'SINK'))) return { ground: true, volts: undefined, ohms };
      if (k.rails.length) return { ground: false, volts: k.volts, ohms };
      const drive = k.real.find((c) => (c.item.kind === 'board' && c.pin.kind === 'io') || c.pin.kind === 'output');
      if (drive) return { ground: false, volts: level(drive), ohms, pin: drive };
      for (const c of k.real) {
        if (!isResistor(c.item) || c.placed.uid === from.uid) continue;
        const far = c.item.pins.find((p) => p.id !== c.pin.id)!;
        const next = netOf(c.placed, far.id);
        if (!next || visited.has(next.net)) continue;
        visited.add(next.net);
        queue.push({ k: next, ohms: ohms + Number(c.placed.props?.ohms ?? c.item.props!.ohms!.default) });
      }
    }
    return { ground: false, volts: undefined, ohms: 0 };
  }

  // Two supplies without a common ground
  const sources = all.filter(({ placed, item }) => givesPower(item) && item.pins.some((p) => nets.of(placed.uid, p.id)));
  if (sources.length > 1) {
    const groundOf = (s: { placed: Placed; item: Item }) => new Set(s.item.pins.filter((p) => p.kind === 'ground').flatMap((p) => netOf(s.placed, p.id)?.net ?? []));
    const [first, ...rest] = sources;
    const base = groundOf(first!);
    for (const s of rest)
      if (![...groundOf(s)].some((n) => base.has(n)))
        add(
          'no-common-ground',
          'caution',
          t('GND\'ler birleşik değil', 'The grounds are not connected'),
          t(`${nameOf(first!.placed, first!.item).tr} ile ${nameOf(s.placed, s.item).tr} arasında GND bağlantısı yok. Aralarındaki sinyaller anlamsız kalır.`, `${nameOf(first!.placed, first!.item).en} and ${nameOf(s.placed, s.item).en} do not share GND. Signals between them have no meaning.`),
          [first!, s].flatMap(({ placed, item }) => item.pins.filter((p) => p.kind === 'ground').slice(0, 1).map((p): End => [placed.uid, p.id])),
        );
  }

  for (const b of powerBudget(project, items)) {
    if (b.max === undefined || b.total <= b.max) continue;
    // Enough while it runs, but not for the short peaks: that is a warning, not a fault.
    const steady = b.uses.reduce((sum, u) => sum + (u.milliamps ?? u.peak ?? 0), 0);
    if (steady > b.max)
      add(
        'power',
        'danger',
        t('Besleme yetmez', 'The supply is too weak'),
        t(`${b.name.tr} ${b.pin} pini en çok ${v(b.max, 'tr')} mA verir, bağlı parçalar ${v(steady, 'tr')} mA çeker. Ayrı bir besleme kullan.`, `${b.pin} of ${b.name.en} gives ${v(b.max, 'en')} mA at most, the parts draw ${v(steady, 'en')} mA. Use a separate supply.`),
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
export function powerBudget(project: Project, items: Items): PowerBudget[] {
  const { known } = study(project, items);
  const out: PowerBudget[] = [];
  for (const k of known.values()) {
    const rail = k.rails[0];
    if (!rail || k.grounds.length) continue;
    const uses = new Map<string, PowerUse>();
    for (const c of k.real) {
      if (c.pin.kind !== 'supply' || c.item.kind === 'board') continue;
      const typical = c.item.limits.supplyMilliamps?.value;
      const peak = c.item.limits.supplyMilliampsPeak?.value;
      uses.set(c.placed.uid, { uid: c.placed.uid, name: name(c), ...(typical === undefined ? {} : { milliamps: typical }), ...(peak === undefined ? {} : { peak }) });
    }
    if (!uses.size) continue;
    const list = [...uses.values()];
    const max = limitOf(rail.item, 'railMilliampsMax', rail)?.value;
    out.push({
      uid: rail.placed.uid,
      pin: rail.pin.id,
      name: name(rail),
      volts: rail.pin.volts!,
      ...(max === undefined ? {} : { max }),
      uses: list,
      total: Math.round(list.reduce((s, u) => s + (u.peak ?? u.milliamps ?? 0), 0) * 100) / 100,
      unknown: list.filter((u) => u.peak === undefined && u.milliamps === undefined).length,
    });
  }
  return out;
}
