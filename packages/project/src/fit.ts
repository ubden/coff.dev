import { BUS_FUNCTIONS, itemLights, limitOf, type Item, type LimitName, type Pin, type Text } from '@coff/catalog';

export type FitLevel = 'ok' | 'extra' | 'no' | 'unknown';

export interface Reason {
  level: FitLevel;
  text: Text;
}

export interface Fit {
  /** ok: connect it directly; extra: works with something in between; no: does not work; unknown: data is missing. */
  level: FitLevel;
  reasons: Reason[];
  /** Suggested wiring: pin of the part, pin of the board. */
  wiring: [part: string, board: string][];
  /** Pins the suggestion leaves out although they matter: chip enable, load side of a relay. The guide says where they go. */
  rest: string[];
}

const t = (tr: string, en: string): Text => ({ tr, en });
const tr = (n: number): string => (Math.round(n * 100) / 100).toLocaleString('tr-TR');
const en = (n: number): string => (Math.round(n * 100) / 100).toLocaleString('en-US');

const BUS = ['I2C SDA', 'I2C SCL', 'SPI MOSI', 'SPI MISO', 'SPI SCK', 'SPI CS'];
/** Pins with these jobs are kept free for them. */
const RESERVED: readonly string[] = BUS_FUNCTIONS.filter((f) => /^(I2C|SPI|UART)/.test(f));
const measures = (p: Pin): boolean => p.functions?.some((f) => f.startsWith('ADC')) ?? false;
/** Pins with warnings, pins that can only read and pins that usually stay free are taken last. */
const risky = (p: Pin): number => (p.notes ?? []).reduce((s, n) => s + { info: 0, caution: 1, danger: 100 }[n.level], (p.kind === 'input' ? 0.5 : 0) + (p.optional ? 20 : 0));

/** The pins of a Grove socket, 2 mm apart: GND, the supply and two signals. Where there are several, the first one is the way in. */
function plug(item: Item, power: Pin['kind']): readonly [ground: Pin, power: Pin, near: Pin, far: Pin] | undefined {
  const pins = item.pins.filter((p) => p.style === 'socket');
  for (const ground of pins.filter((p) => p.kind === 'ground'))
    for (const [x, y] of [[2, 0], [-2, 0], [0, 2], [0, -2]] as const) {
      const [supply, near, far] = [1, 2, 3].map((n) => pins.find((p) => Math.hypot(p.at[0] - ground.at[0] - n * x, p.at[1] - ground.at[1] - n * y) < 0.1));
      if (supply?.kind === power && near && far) return [ground, supply, near, far];
    }
  return undefined;
}

/**
 * Can this part be used with this board, and what does it need? Never says "ok" when a value is missing.
 * `busy`: pins of the board that are in use already; the suggested wiring avoids them, except on a shared bus.
 */
export function fitPart(part: Item, board: Item, busy: ReadonlySet<string> = new Set()): Fit {
  const reasons: Reason[] = [];
  const wiring: Fit['wiring'] = [];
  const add = (level: FitLevel, text: Text) => reasons.push({ level, text });
  const used = new Set<string>();
  // A pin with a light on the board works too, but another one is less confusing.
  const lit = new Set(itemLights(board).map((l) => l.signal?.replace(/^pin(-low)?:/, '')));
  // Volts that the pin of the part puts on the wire: pins that cannot take them come after the others.
  let sent = 0;
  const bears = (p: Pin) => sent <= (limitOf(board, 'ioVoltsMax', { pin: p })?.value ?? Infinity) + 0.001;
  const cost = (p: Pin) => risky(p) + (lit.has(p.id) ? 0.25 : 0) + (bears(p) ? 0 : 10);
  const take = (match: (p: Pin) => boolean, shared = false): Pin | undefined => {
    const free = board.pins.filter((p) => !used.has(p.id) && (shared || !busy.has(p.id)) && match(p)).sort((a, b) => cost(a) - cost(b));
    const pin = free[0];
    if (pin) used.add(pin.id);
    return pin;
  };

  // Supply
  const supply = part.pins.find((p) => p.kind === 'supply');
  const min = part.limits.supplyVoltsMin?.value;
  const max = part.limits.supplyVoltsMax?.value;
  let volts: number | undefined;
  // A cable with four wires goes from socket to socket, if the pins behind them can do what the part needs.
  const [own, theirs] = [plug(part, 'supply'), plug(board, 'rail')];
  // Without a limit a signal is as high as the supply, but where only the supply of the whole module is known, a regulator may sit in between.
  const voltsOf = (p: Pin, from = volts) => (limitOf(part, 'outputVoltsMax', { pin: p }) ?? limitOf(part, 'logicVolts', { pin: p }))?.value ?? (min === undefined || max === undefined ? undefined : from);
  const does = (p: Pin, b: Pin): boolean => {
    const bus = p.functions?.find((f) => BUS.includes(f));
    if (p.kind === 'nc' || p.optional) return true;
    if (busy.has(b.id) && !bus) return false;
    if (p.kind !== 'input' && (voltsOf(p, theirs![1].volts) ?? 0) > (limitOf(board, 'ioVoltsMax', { pin: b })?.value ?? Infinity) + 0.001) return false;
    if (bus) return (b.functions?.includes(bus) ?? false) || (board.chip?.startsWith('ESP32') ?? false);
    return p.functions?.includes('ANALOG OUT') ? measures(b) : b.kind === 'io';
  };
  const socket = own && theirs && does(own[2], theirs[2]) && does(own[3], theirs[3]) && !part.pins.some((p) => ['io', 'input', 'output'].includes(p.kind) && !p.optional && !own.includes(p)) ? new Map(own.map((p, i) => [p.id, theirs[i]!])) : undefined;
  const rails = board.pins.filter((p) => p.kind === 'rail' && p.volts !== undefined);
  for (const own of part.pins.filter((p) => p.ownSupply)) add('extra', t(`${own.label ?? own.id} için pil ya da adaptör gerekir, karttan beslenmez. GND'leri birleştir.`, `${own.label ?? own.id} needs a battery or an adapter, not the board. Connect the grounds.`));
  const coil = part.limits.coilOhms?.value;
  if (supply && coil !== undefined) {
    // A bare coil: it wants a signal, and more current than a pin has.
    const drive = max ?? board.limits.logicVolts?.value ?? 5;
    add('extra', t(`Pine doğrudan bağlanmaz: bobini ${tr(drive)} V'ta ${tr(Math.round((drive / coil) * 1000))} mA çeker. Araya transistör koy ve sürekli gerilim yerine ses sinyali (tone) ver.`, `Do not connect it to a pin directly: its coil draws ${en(Math.round((drive / coil) * 1000))} mA at ${en(drive)} V. Use a transistor, and send a tone instead of a steady voltage.`));
    return { level: 'extra', reasons, wiring, rest: [] };
  }
  if (supply && !supply.ownSupply) {
    // Makers of modules with a plug often give one voltage and no range.
    const said = min === undefined || max === undefined ? supply.volts : undefined;
    const [low, high] = [said ?? min, said ?? max];
    if (low === undefined || high === undefined) add('unknown', t('Besleme gerilimi bilinmiyor.', 'The supply voltage is not known.'));
    else {
      const fits = rails.filter((r) => r.volts! >= low && r.volts! <= high);
      // The voltage that suits the signals of the board comes first. A module with a plug does not go to a pin that usually stays free, such as that of a battery.
      const far = (r: Pin) => Math.abs(r.volts! - (board.limits.logicVolts?.value ?? 0)) + (own && r.optional ? 10 : 0);
      const rail = fits.sort((a, b) => Number(b === socket?.get(supply.id)) - Number(a === socket?.get(supply.id)) || far(a) - far(b) || Number(a.optional ?? false) - Number(b.optional ?? false))[0];
      if (!rail) add('extra', t(`${low === high ? tr(low) : `${tr(low)}–${tr(high)}`} V ister, kartta böyle bir güç pini yok. Ayrı besleme gerekir.`, `It needs ${low === high ? en(low) : `${en(low)}–${en(high)}`} V and the board has no such power pin. It needs its own supply.`));
      else {
        volts = rail.volts!;
        wiring.push([supply.id, rail.id]);
        const need = part.limits.supplyMilliampsPeak?.value ?? part.limits.supplyMilliamps?.value;
        const can = limitOf(board, 'railMilliampsMax', { pin: rail })?.value;
        if (part.category === 'motor') add('extra', t(`${tr(volts)} V ile çalışır, ama motor akımı için ayrı besleme önerilir. GND'leri birleştir.`, `It runs on ${en(volts)} V, but give the motor its own supply. Connect the grounds.`));
        else if (need !== undefined && can !== undefined && need > can) add('extra', t(`${tr(need)} mA çeker, kart en çok ${tr(can)} mA verir. Ayrı besleme gerekir.`, `It draws ${en(need)} mA, the board gives ${en(can)} mA at most. It needs its own supply.`));
        else add('ok', t(`${rail.label ?? rail.id} pininden beslenir (${tr(volts)} V).`, `Runs from the ${rail.label ?? rail.id} pin (${en(volts)} V).`));
      }
    }
  }
  const boardGround = (own && socket?.get(own[0].id)) ?? board.pins.find((p) => p.kind === 'ground');
  // Grounds that are not joined inside the part each need their own wire.
  const grounds = part.pins.filter((p) => p.kind === 'ground').sort((a, b) => Number(b.id.startsWith('GND')) - Number(a.id.startsWith('GND')));
  for (const ground of boardGround ? grounds : []) {
    const done = part.joined?.some((group) => group.includes(ground.id) && wiring.some(([p]) => p !== ground.id && group.includes(p)));
    if (!done) wiring.push([ground.id, boardGround!.id]);
  }

  // Signals
  const partMax = limitOf(part, 'ioVoltsMax', { volts })?.value;
  const partHigh = limitOf(part, 'inputHighVoltsMin', { volts })?.value;
  const signals = part.pins.filter((p) => !p.optional && ['io', 'input', 'output'].includes(p.kind));
  // Highest voltage the part puts on a wire, and the lowest "1" it sends.
  const sends = (p: Pin) => p.kind !== 'input' && !p.functions?.includes('SINK');
  const levels = signals.filter(sends).map((p) => ({ analog: p.functions?.includes('ANALOG OUT') ?? false, volts: voltsOf(p) }));
  const partLevel = levels.some((l) => l.volts === undefined) ? undefined : Math.max(...levels.map((l) => l.volts!));
  const partOne = Math.min(...levels.filter((l) => !l.analog).map((l) => l.volts ?? Infinity));
  let toPart = false;
  let toBoard = false;
  // Some pins of a board have limits of their own. The weakest pin of the suggestion counts.
  const ends: { pin: Pin; sends: boolean; hears: boolean }[] = [];
  for (const p of signals) {
    sent = sends(p) ? (voltsOf(p) ?? 0) : 0;
    const words = p.functions ?? [];
    const bus = words.find((f) => BUS.includes(f));
    let pin: Pin | undefined;
    const plain = (b: Pin) => b.kind === 'io' || (b.kind === 'input' && p.kind === 'output');
    const good = (b: Pin) => bears(b) && risky(b) < 20;
    const free = (b: Pin) => plain(b) && !b.functions?.some((f) => RESERVED.includes(f));
    const digital = () => take((b) => free(b) && good(b)) ?? take((b) => plain(b) && good(b)) ?? take(free);
    const plugged = socket?.get(p.id);
    if (plugged) used.add((pin = plugged).id);
    else if (bus) pin = take((b) => b.functions?.includes(bus) ?? false, bus !== 'SPI CS') ?? (bus === 'SPI CS' ? digital() : undefined);
    else if (words.includes('UART TX')) pin = take((b) => b.functions?.includes('UART RX') ?? false);
    else if (words.includes('UART RX')) pin = take((b) => b.functions?.includes('UART TX') ?? false);
    else if (words.includes('ANALOG OUT')) {
      pin = take((b) => measures(b) && /^A\d/.test(b.label ?? b.id)) ?? take(measures);
      if (!pin) add('no', t('Kartta gerilim ölçebilen pin yok. Ayrı bir ADC gerekir.', 'The board has no pin that can measure a voltage. It needs an extra ADC.'));
    } else if (words.includes('PWM')) pin = take((b) => b.functions?.includes('PWM') ?? false);
    else pin = digital();
    if (pin) {
      wiring.push([p.id, pin.id]);
      ends.push({ pin, sends: p.kind !== 'input', hears: p.kind !== 'output' });
    } else if (bus) add('unknown', t(`Kartta ${bus} pini işaretli değil.`, `The board has no pin marked ${bus}.`));
    toPart ||= p.kind !== 'output';
    toBoard ||= p.kind !== 'input';
  }
  const worst = (name: LimitName, of: Pin[], pick: (...n: number[]) => number): number | undefined => {
    const all = of.map((pin) => limitOf(board, name, { pin })?.value).filter((n) => n !== undefined);
    return all.length ? pick(...all) : board.limits[name]?.value;
  };
  const [heard, driven] = [ends.filter((e) => e.sends).map((e) => e.pin), ends.filter((e) => e.hears).map((e) => e.pin)];
  const boardMax = worst('ioVoltsMax', heard, Math.min);
  const boardHigh = worst('inputHighVoltsMin', heard, Math.max);
  const logic = worst('logicVolts', driven, Math.max);
  // Nothing drives an I2C line high; resistors pull it up, so the current stays small.
  const pulled = signals.length > 0 && signals.every((p) => p.functions?.some((f) => f.startsWith('I2C S')));
  if (toBoard) {
    if (partLevel === undefined || boardMax === undefined) add('unknown', t('Parçanın sinyal gerilimi bilinmiyor.', 'The signal voltage of the part is not known.'));
    else if (partLevel > boardMax + 0.001 && pulled) add('extra', t(`Parça hattı ${tr(partLevel)} V'a çeker, kartın sınırı ${tr(boardMax)} V. Çoğu zaman çalışır, güvenli yol iki yönlü seviye çeviricidir.`, `The part pulls the lines up to ${en(partLevel)} V, the limit of the board is ${en(boardMax)} V. It mostly works; the safe way is a two-way level shifter.`));
    else if (partLevel > boardMax + 0.001) add('extra', t(`Sinyali ${tr(partLevel)} V, kart en çok ${tr(boardMax)} V alır. Seviye çevirici ya da gerilim bölücü gerekir.`, `Its signal is ${en(partLevel)} V, the board takes ${en(boardMax)} V at most. It needs a level shifter or a divider.`));
    else if (boardHigh !== undefined && partOne < boardHigh - 0.001) add('extra', t(`Sinyali ${tr(partOne)} V, kart "1" için ${tr(boardHigh)} V bekler. Seviye çevirici gerekir.`, `Its signal is ${en(partOne)} V, the board expects ${en(boardHigh)} V for "1". It needs a level shifter.`));
    else add('ok', t('Sinyalleri kart için güvenli.', 'Its signals are safe for the board.'));
  }
  if (toPart && logic !== undefined) {
    if (partMax !== undefined && logic > partMax + 0.001 && pulled) add('extra', t(`Kart hattı ${tr(logic)} V'a çeker, parçanın sınırı ${tr(partMax)} V. Çoğu zaman çalışır, güvenli yol iki yönlü seviye çeviricidir.`, `The board pulls the lines up to ${en(logic)} V, the limit of the part is ${en(partMax)} V. It mostly works; the safe way is a two-way level shifter.`));
    else if (partMax !== undefined && logic > partMax + 0.001) add('extra', t(`Kart ${tr(logic)} V sinyal verir, parça en çok ${tr(partMax)} V alır. Seviye çevirici gerekir.`, `The board sends ${en(logic)} V, the part takes ${en(partMax)} V at most. It needs a level shifter.`));
    else if (partHigh !== undefined && logic < partHigh - 0.001) add('extra', t(`Kart ${tr(logic)} V sinyal verir, parça ${tr(partHigh)} V bekler. Seviye çevirici gerekir.`, `The board sends ${en(logic)} V, the part expects ${en(partHigh)} V. It needs a level shifter.`));
    else if (partMax === undefined && volts !== undefined && logic <= volts + 0.001) add('ok', t('Kartın sinyali parçanın kendi besleme gerilimini geçmez, uygundur.', 'The signal of the board does not exceed the supply voltage of the part, which is fine.'));
    else if (partMax === undefined) add('unknown', t('Parçanın pinlerine verilebilecek en çok gerilim bilinmiyor.', 'The highest voltage for the pins of the part is not known.'));
    else add('ok', t('Kartın sinyalleri parça için güvenli.', 'The signals of the board are safe for the part.'));
  }
  if (!supply && !signals.length) return { level: 'unknown', reasons: [{ level: 'unknown', text: t('Bu parça tek başına bir karta bağlanmaz; devrenin içinde kullanılır.', 'This part is not connected to a board alone; it is used inside a circuit.') }], wiring: [], rest: [] };

  const wired = new Set(wiring.map(([p]) => p));
  const same = (p: Pin) => part.joined?.some((group) => group.includes(p.id) && group.some((id) => wired.has(id))) ?? false;
  const rest = part.pins.filter((p) => !p.optional && p.kind !== 'nc' && p.kind !== 'rail' && !wired.has(p.id) && !same(p)).map((p) => p.label ?? p.id);

  const has = (l: FitLevel) => reasons.some((r) => r.level === l);
  return { level: has('no') ? 'no' : has('extra') ? 'extra' : has('unknown') ? 'unknown' : 'ok', reasons, wiring, rest };
}
