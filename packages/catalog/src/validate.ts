import { isFeatureName } from './features.ts';
import { checkLeds } from './leds.ts';
import { isLimitName, type LimitName } from './limits.ts';
import { checkAlso, checkBridges, hasChoice, givesVolts } from './also-check.ts';
import { BLEED, drawItem, symbolBoxes } from './compose.ts';
import { fitsText } from './props.ts';
import { checkSenses } from './senses.ts';
import { SYMBOLS, type Shape } from './symbols/index.ts';
import { BUS_FUNCTIONS, CAMERA_LINES, PIN_LIMITS, type Item, type Limit, type Text } from './types.ts';
import { checkWorks, isDevice, jobOf } from './works.ts';

const KINDS = ['board', 'part'];
const CATEGORIES = ['board', 'breadboard', 'passive', 'led', 'switch', 'sensor', 'display', 'motor', 'sound', 'driver', 'module', 'semiconductor', 'chip', 'power'];
const PIN_KINDS = ['io', 'input', 'output', 'control', 'supply', 'rail', 'ground', 'passive', 'nc'];
const PIN_STYLES = ['header', 'hole', 'castellated', 'socket', 'lead', 'contact', 'flat'];
const SIDES = ['left', 'right', 'top', 'bottom'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ITEM_KEYS = ['$schema', 'format', 'id', 'kind', 'brand', 'name', 'title', 'category', 'summary', 'chip', 'aliases', 'size', 'pcb', 'props', 'pins', 'internal', 'joined', 'bridges', 'contacts', 'closedAtRest', 'varies', 'senses', 'leds', 'infrared', 'diodes', 'resistors', 'drawing', 'limits', 'features', 'i2c', 'works', 'also', 'aboard', 'camera', 'guide', 'sources', 'drawingSource', 'review'];
const ABOARD_KEYS = ['title', 'legs', 'works', 'i2c', 'screen', 'lights', 'turned', 'switched', 'supply'];
/** Chips aboard that need neither I2C nor SPI. */
const BY_PINS = new Set(['light-grid', 'board-matrix', 'pin-speaker', 'pin-microphone', 'pin-sensor', 'bit-microphone', 'i2s-mic', 'st7789-eight']);
const PIN_KEYS = ['id', 'label', 'at', 'kind', 'style', 'side', 'volts', 'functions', 'notes', 'limits', 'optional', 'adjustable', 'converts', 'enable', 'switched', 'cut', 'ownSupply'];

/** Behaviours that work without a supply of their own. */
const NO_SUPPLY: ReadonlySet<string> = new Set(['pull-downs', 'load-cell', 'stepper', 'motor', 'photodiode', 'solar', 'shunt', 'signal', 'thyristor', 'fuse', 'solenoid', 'encoder', 'heat-diode', 'phototransistor', 'felt-contact', 'gas-cell', 'crystal']);

/** Limits that only mean something next to others: each one needs all of the names behind it. */
const NEEDS: Partial<Record<LimitName, readonly LimitName[]>> = {
  forwardMilliamps: ['forwardVolts'],
  pulseMilliampsMax: ['forwardMilliampsMax'],
  zenerMilliamps: ['zenerVolts'],
  zenerOhms: ['zenerVolts', 'zenerMilliamps'],
  thresholdVolts: ['turnOnVolts'],
  onOhms: ['turnOnVolts'],
  closeVolts: ['openMilliamps'],
  openMilliamps: ['closeVolts'],
  noisePicoamps: ['noiseNanovolts'],
};

/** Limits that the calculation reads from amplifiers alone. */
const ONLY_AMPLIFIERS: readonly LimitName[] = ['bandwidthKilohertz', 'noiseNanovolts', 'noisePicoamps'];

/** The limits from which the calculation makes the curve of a semiconductor. */
function checkCurve(item: Item, bad: (where: string, what: string) => void): void {
  const value = (name: LimitName) => item.limits?.[name]?.value;
  for (const [name, others] of Object.entries(NEEDS)) {
    if (value(name as LimitName) !== undefined) for (const other of others) if (value(other) === undefined) bad(`limit ${name}`, `needs "${other}"`);
  }
  for (const name of [...Object.keys(NEEDS), 'currentGain', 'baseVolts', 'transferPercent', ...ONLY_AMPLIFIERS, 'inductanceMicrohenries', 'selfResonanceMegahertz', 'tolerancePercent'] as LimitName[]) if (value(name)! <= 0) bad(`limit ${name}`, 'must be above zero');
  for (const name of ONLY_AMPLIFIERS) if (value(name) !== undefined && item.works?.as !== 'amplifiers') bad(`limit ${name}`, 'belongs to an amplifier');
  if (value('thresholdVolts')! >= value('turnOnVolts')!) bad('limit thresholdVolts', 'it starts to open below the voltage that opens it fully');
  if (value('forwardMilliamps')! > value('forwardMilliampsMax')!) bad('limit forwardMilliamps', 'is above the highest current');
}

/** Checks one file. Returns the problems in plain words; an empty list means the file is fine. */
export function validateItem(data: unknown, folder?: string): string[] {
  const problems: string[] = [];
  try {
    check(data, folder, problems);
  } catch (e) {
    problems.push(`the file is built wrongly somewhere: ${(e as Error).message}`);
  }
  return problems;
}

function check(data: unknown, folder: string | undefined, problems: string[]): void {
  const bad = (where: string, what: string): void => void problems.push(`${where}: ${what}`);
  if (typeof data !== 'object' || data === null) return void problems.push('the file is not an object');
  const item = data as Item;

  const text = (where: string, t: Text | undefined) => {
    if (!t || typeof t !== 'object') return bad(where, 'text is missing');
    for (const lang of ['tr', 'en'] as const) {
      const s = t[lang];
      if (typeof s !== 'string' || !s.trim()) bad(where, `"${lang}" text is missing`);
      else if (s !== s.trim()) bad(where, `"${lang}" text has spaces at the ends`);
      else if (lang === 'en' && /\d,\d{1,2} ?(m|k|M|µ|n)?(V|A|Ω|W|Hz|F|m|s|°C|g)\b/.test(s)) bad(where, '"en" text writes a number with a comma, English has a point');
    }
  };
  const point = (where: string, p: unknown) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      bad(where, 'needs two numbers');
      return false;
    }
    return true;
  };

  for (const key of Object.keys(item)) if (!ITEM_KEYS.includes(key)) bad(key, 'unknown field');
  if (item.format !== 1) bad('format', 'must be 1');
  if (!/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/.test(item.id ?? '')) bad('id', 'must look like "brand/model" in small letters');
  if (folder !== undefined && item.id !== folder) bad('id', `is "${item.id}" but the folder is "${folder}"`);
  if (!KINDS.includes(item.kind)) bad('kind', 'must be board or part');
  if (!CATEGORIES.includes(item.category)) bad('category', `unknown category "${item.category}"`);
  if ((item.kind === 'board') !== (item.category === 'board')) bad('category', 'boards and only boards use the category "board"');
  if (!item.brand) bad('brand', 'is missing');
  if (!item.name) bad('name', 'is missing');
  if (item.title) text('title', item.title);
  text('summary', item.summary);
  if (typeof item.limits !== 'object' || !item.limits) bad('limits', 'is missing; write {} when nothing is known');
  if (!point('size', item.size)) return;

  // Sources
  const sources = new Set<string>();
  if (!item.sources?.length) bad('sources', 'at least one source is needed');
  for (const s of item.sources ?? []) {
    if (sources.has(s.id)) bad(`source ${s.id}`, 'appears twice');
    sources.add(s.id);
    if (!s.title) bad(`source ${s.id}`, 'title is missing');
    if (!/^https:\/\/\S+$/.test(s.url ?? '')) bad(`source ${s.id}`, 'needs an https address');
    if (!DAY.test(s.accessed ?? '')) bad(`source ${s.id}`, 'needs the day it was read');
  }
  const cites = (where: string, id: string | undefined) => {
    if (!id || !sources.has(id)) bad(where, `source "${id}" is not in the list of sources`);
  };

  const checkLimit = (where: string, limit: Limit) => {
    if (typeof limit.value !== 'number' || !Number.isFinite(limit.value)) bad(where, 'value must be a number');
    cites(where, limit.source);
    if (limit.when) text(`${where} condition`, limit.when);
    if (limit.ofSupply !== undefined) {
      if (!(limit.ofSupply > 0 && limit.ofSupply <= 1)) bad(where, '"ofSupply" is a share between 0 and 1');
      if (limit.by) bad(where, 'use "ofSupply" or "by", not both');
      if (item.kind === 'board') bad(where, '"ofSupply" is for parts; a board has a fixed voltage');
    }
    if (!limit.by) return;
    const prop = item.props?.[limit.by.prop];
    if (prop?.type !== 'choice') return bad(where, `"by" needs a prop with choices, "${limit.by.prop}" is none`);
    for (const [choice, value] of Object.entries(limit.by.values)) {
      if (!prop.options.some((o) => o.value === choice)) bad(where, `"${choice}" is not a choice of "${limit.by.prop}"`);
      if (typeof value !== 'number' || !Number.isFinite(value)) bad(where, `the value for "${choice}" must be a number`);
    }
  };

  // Pins
  const pins = new Set<string>();
  const spots = new Map<string, string>();
  const [w, h] = item.size;
  if (!Array.isArray(item.pins)) return bad('pins', 'is missing');
  for (const p of item.pins) {
    const where = `pin ${p.id}`;
    for (const key of Object.keys(p)) if (!PIN_KEYS.includes(key)) bad(where, `unknown field "${key}"`);
    if (!p.id) bad(where, 'id is missing');
    if (pins.has(p.id)) bad(where, 'id appears twice');
    pins.add(p.id);
    if (!PIN_KINDS.includes(p.kind)) bad(where, `unknown kind "${p.kind}"`);
    if (p.style !== undefined && !PIN_STYLES.includes(p.style)) bad(where, `unknown style "${p.style}"`);
    if (p.side !== undefined && !SIDES.includes(p.side)) bad(where, `unknown side "${p.side}"`);
    if ((p.kind === 'rail' || p.kind === 'supply') && item.kind === 'board' && p.volts === undefined) bad(where, 'a power pin of a board needs "volts"');
    if (p.adjustable) {
      if (p.kind !== 'rail') bad(where, '"adjustable" only makes sense for a rail');
      if ('prop' in p.adjustable ? !givesVolts(item, p.adjustable.prop) : !item.pins.some((o) => o.id === (p.adjustable as { pin: string }).pin) || !(p.adjustable.volts > 0)) bad(where, '"adjustable" needs a prop with a number or a choice of volts, or another pin and its volts');
      if ('most' in p.adjustable && item.props?.[p.adjustable.most!]?.type !== 'number') bad(where, '"most" needs a prop with a number');
    }
    if (p.converts !== undefined && (p.kind !== 'rail' || !['down', 'up'].includes(p.converts) || !item.pins.some((o) => o.kind === 'supply'))) bad(where, '"converts" is "down" or "up" and belongs to a rail of an item with a supply pin');
    if (p.enable !== undefined && (p.kind !== 'rail' || !item.pins.some((o) => o.id === p.enable && o.kind === 'control'))) bad(where, '"enable" belongs to a rail and names a control pin');
    if (p.switched !== undefined) {
      const { by, at } = p.switched;
      if (p.kind !== 'rail' || item.kind !== 'board' || (at !== 0 && at !== 1) || !(item.internal?.includes(by) || item.pins.some((o) => o.id === by && o.kind === 'io'))) bad(where, '"switched" belongs to a rail of a board and names a pin that is in pins or internal, and 0 or 1');
    }
    if (p.cut !== undefined && !hasChoice(item, p.cut.prop, p.cut.at)) bad(where, '"cut" needs a setting and one of its choices');
    for (const f of p.functions ?? []) {
      const word = BUS_FUNCTIONS.find((w) => w.toLowerCase() === f.toLowerCase());
      if (word && word !== f) bad(where, `write the function "${word}" in this way, the rules do not know "${f}"`);
    }
    if (p.ownSupply && p.kind !== 'supply') bad(where, '"ownSupply" only makes sense for a supply pin');
    if (point(where, p.at)) {
      const [x, y] = p.at;
      if (x < -0.01 || y < -0.01 || x > w + 0.01 || y > h + 0.01) bad(where, `stands outside the item (${x}, ${y})`);
      const spot = `${x.toFixed(2)},${y.toFixed(2)}`;
      if (spots.has(spot)) bad(where, `stands on the same spot as ${spots.get(spot)}`);
      spots.set(spot, p.id);
    }
    for (const note of p.notes ?? []) {
      if (!['info', 'caution', 'danger'].includes(note.level)) bad(where, `unknown note level "${note.level}"`);
      text(`${where} note`, note.text);
      cites(`${where} note`, note.source);
    }
    for (const [name, limit] of Object.entries(p.limits ?? {})) {
      if (!(PIN_LIMITS as readonly string[]).includes(name)) bad(`${where} limit ${name}`, 'cannot be given for one pin');
      checkLimit(`${where} limit ${name}`, limit);
    }
  }
  for (const id of item.internal ?? []) if (pins.has(id)) bad('internal', `"${id}" is already in pins`);
  const joinedPins = new Set<string>();
  for (const group of item.joined ?? []) {
    if (group.length < 2) bad('joined', 'a group needs two pins or more');
    for (const id of group) {
      if (!pins.has(id)) bad('joined', `pin "${id}" does not exist`);
      if (joinedPins.has(id)) bad('joined', `pin "${id}" is in two groups`);
      joinedPins.add(id);
    }
  }

  checkBridges(item, pins, bad);

  const inside = (item.resistors ?? []).flatMap(([from, to]) => [from, to]).filter((id) => id.startsWith('.'));
  const places = new Set([...pins, ...inside]);
  for (const [from, to, ohms] of item.resistors ?? []) {
    if (from === to) bad('resistors', 'each entry needs two different places');
    for (const id of [from, to]) if (!places.has(id)) bad('resistors', `pin "${id}" does not exist`);
    if (!(ohms >= 0.01)) bad('resistors', `the one from "${from}" to "${to}" needs its ohms`);
  }
  for (const id of new Set(inside)) if (![...inside.filter((o) => o === id), ...[...(item.leds ?? []), ...(item.diodes ?? []), ...(item.contacts ?? [])].flat().filter((o) => o === id)][1]) bad('resistors', `nothing else is connected to "${id}"`);
  for (const pair of item.contacts ?? []) {
    if (pair.length !== 2 || pair[0] === pair[1]) bad('contacts', 'each entry needs two different pins');
    for (const id of pair) if (!places.has(id)) bad('contacts', `pin "${id}" does not exist`);
  }
  if (item.closedAtRest) {
    if (item.contacts?.length === 2 && item.contacts[0]![0] === item.contacts[1]![0]) bad('closedAtRest', 'a switch with two ways is always closed on one side; leave it out');
    if (!item.closedAtRest.length || new Set(item.closedAtRest).size !== item.closedAtRest.length || item.closedAtRest.some((i) => !item.contacts?.[i])) bad('closedAtRest', 'say which of the contacts, from 0');
  }
  for (const pair of item.diodes ?? []) {
    if (pair.length !== 2 || pair[0] === pair[1]) bad('diodes', 'each entry needs two different pins');
    for (const id of pair) if (!places.has(id)) bad('diodes', `pin "${id}" does not exist`);
    if (item.limits?.forwardVolts === undefined) bad('diodes', 'needs the limit "forwardVolts"');
  }
  if (item.varies) {
    const { what, steps, source } = item.varies;
    text('varies.what', what);
    if (!(steps?.length >= 2) || steps.some((s) => !(s.ohms > 0))) bad('varies', 'needs two steps or more, each with its ohms');
    for (const s of steps ?? []) text('varies.steps', s.label);
    if ((steps ?? []).some((s) => s.lux !== undefined && !(s.lux > 0))) bad('varies', 'lux needs to be above zero');
    if (!item.sources.some((s) => s.id === source)) bad('varies', `source "${source}" does not exist`);
    if (item.pins.length !== 2) bad('varies', 'only works for a part with two legs');
  }
  if (item.category === 'switch' && !item.contacts && item.works?.as !== 'felt-contact') bad('contacts', 'say which pins the switch connects');

  // Limits
  for (const [name, limit] of Object.entries(item.limits ?? {})) {
    const where = `limit ${name}`;
    if (!isLimitName(name)) bad(where, 'unknown name');
    checkLimit(where, limit);
  }
  const seen = new Set<string>();
  for (const f of item.features ?? []) {
    if (!isFeatureName(f.what)) bad('features', `"${f.what}" is not a known name`);
    if (seen.has(f.what)) bad('features', `"${f.what}" is there twice`);
    seen.add(f.what);
    cites(`feature ${f.what}`, f.source);
  }
  for (const [plus, minus, ...rest] of item.leds ?? []) {
    if (!minus || plus === minus || rest.length > 1) bad('leds', 'each entry needs two different pins and at most a name');
    for (const id of [plus, minus]) if (!places.has(id)) bad('leds', `pin "${id}" does not exist`);
  }
  checkLeds(item, bad);
  if (item.category === 'led' && !item.leds) for (const id of ['A', 'K']) if (!pins.has(id)) bad('pins', `the legs of an LED are named "A" and "K", "${id}" is missing`);
  const low = item.limits?.supplyVoltsMin?.value;
  const high = item.limits?.supplyVoltsMax?.value;
  if (low !== undefined && high !== undefined && low > high) bad('limits', 'the lowest supply voltage is above the highest');
  checkCurve(item, bad);

  if (item.i2c) {
    if (!item.i2c.addresses?.length) bad('i2c', 'needs an address');
    for (const a of item.i2c.addresses ?? []) if (!/^0x[0-7][0-9a-f]$/.test(a)) bad('i2c', `"${a}" is not a 7-bit address like 0x3c`);
    if (item.i2c.legs) {
      for (const id of item.i2c.legs) if (!pins.has(id)) bad('i2c', `pin "${id}" does not exist`);
      if (item.i2c.addresses.length !== 2 ** item.i2c.legs.length) bad('i2c', 'needs one address for each way the legs can be connected');
      if (item.i2c.leg) bad('i2c', 'has either "legs" or "leg"');
    }
    if (item.i2c.leg) {
      const { pin, ...to } = item.i2c.leg;
      if (!pins.has(pin)) bad('i2c', `pin "${pin}" does not exist`);
      if (!Object.keys(to).length) bad('i2c', '"leg" needs an address for something it can be joined to');
      for (const [what, address] of Object.entries(to)) {
        if (!['ground', 'plus', 'sda', 'scl'].includes(what)) bad('i2c', `"leg" cannot be joined to "${what}"`);
        if (!item.i2c.addresses?.includes(address)) bad('i2c', `"${address}" is not in the list of addresses`);
      }
    }
    const { ohms, bare } = item.i2c;
    if (ohms !== undefined && (bare || !(ohms >= 300 && ohms <= 200_000))) bad('i2c', '"ohms" is one resistor between 300 and 200000, and a bare part has none');
    cites('i2c', item.i2c.source);
    for (const f of ['I2C SDA', 'I2C SCL']) if (!item.pins.some((p) => p.functions?.includes(f))) bad('i2c', `no pin has the function "${f}"`);
  }

  checkSenses(item, (what) => bad('senses', what));
  checkAlso(item, pins, { bad, text, cites });
  for (const [i, chip] of (item.aboard ?? []).entries()) {
    const where = `aboard ${i}`;
    if (item.kind !== 'board') bad(where, 'only a board has chips of its own');
    for (const key of Object.keys(chip)) if (!ABOARD_KEYS.includes(key)) bad(where, `unknown field "${key}"`);
    text(where, chip.title);
    // What switches motors also has legs at the screws.
    const drives = !isDevice(chip.works);
    const there = (id: string) => item.internal?.includes(id) || item.pins.some((p) => p.id === id && (drives || p.kind === 'io'));
    const legs = Object.entries(chip.legs ?? {});
    for (const [leg, id] of legs) if (!there(id)) bad(where, `"${leg}" is joined to "${id}", which is neither a pin nor in "internal"`);
    for (const [leg, id] of legs) if (legs.some(([other, same]) => other < leg && same === id)) bad(where, `two legs are joined to "${id}"`);
    checkWorks(chip.works, new Set([...Object.keys(chip.legs ?? {}), ...(drives ? ['VCC'] : [])]), new Set(item.senses?.map((s) => s.id)), (what) => bad(where, what));
    cites(where, chip.works.source);
    for (const a of chip.i2c?.addresses ?? []) if (!/^0x[0-7][0-9a-f]$/.test(a)) bad(where, `"${a}" is not a 7-bit address like 0x3c`);
    if (chip.i2c) cites(where, chip.i2c.source);
    if (chip.i2c ? !chip.legs['SDA'] || !chip.legs['SCL'] : !chip.legs['SCK'] && !drives && !BY_PINS.has(chip.works.as)) bad(where, 'needs the legs SDA and SCL with "i2c", or SCK');
    if (chip.screen !== undefined && !item.drawing.some((s) => (s.use === 'screen' || s.use === 'light-field') && s.id === chip.screen)) bad(where, `there is no display "${chip.screen}" in the drawing`);
    if (chip.lights !== undefined && !item.drawing.some((s) => s.use === 'light-field' && s.id === chip.lights)) bad(where, `there are no lights "${chip.lights}" in the drawing`);
    if (chip.turned !== undefined && ![90, 180, 270].includes(chip.turned)) bad(where, '"turned" is 90, 180 or 270');
    if (drives !== !!chip.supply) bad(where, '"supply" belongs to a chip that switches motors or relays, and each of those needs it');
    if (chip.supply) {
      cites(where, chip.supply.source);
      for (const id of chip.supply.pins ?? []) if (!item.pins.some((p) => p.id === id && p.kind === 'supply')) bad(where, `"${id}" in "supply" is no supply pin`);
      if (!chip.supply.pins?.length && !(chip.supply.own! > 0)) bad(where, '"supply" needs "pins" or the volts of the board in "own"');
    }
    if (chip.switched && (!there(chip.switched.by) || ![0, 1].includes(chip.switched.at))) bad(where, '"switched" needs a pin of the board and the level at which there is power');
  }
  if (item.camera) {
    const { sensor, pins: lines, lamp, source } = item.camera;
    if (item.kind !== 'board') bad('camera', 'only a board has one');
    if (!['OV2640', 'OV3660', 'OV5640'].includes(sensor)) bad('camera', `unknown sensor "${sensor}"`);
    for (const line of CAMERA_LINES) if (!Number.isInteger(lines?.[line]) || lines[line] < -1) bad('camera', `"${line}" needs the number of a pin, or -1`);
    for (const line of Object.keys(lines ?? {})) if (!(CAMERA_LINES as readonly string[]).includes(line)) bad('camera', `unknown line "${line}"`);
    if (lamp !== undefined && !item.pins.some((p) => p.id === lamp)) bad('camera', `there is no pin "${lamp}"`);
    if (!item.senses?.some((s) => s.id === 'view')) bad('camera', 'needs "view" in "senses", for what it sees');
    cites('camera', source);
  }
  if (item.works) {
    checkWorks(item.works, pins, new Set(item.senses?.map((s) => s.id)), (what) => bad('works', what));
    if (item.works.as === 'thyristor') {
      if (!jobOf(item.works, 'gate').length && !item.leds) bad('works', '"thyristor" needs a gate or a light in "leds"');
      for (const name of ['forwardVolts', 'gateMilliamps', 'holdMilliamps', ...(jobOf(item.works, 'gate').length ? (['gateVolts'] as const) : [])] as const) if (item.limits?.[name] === undefined) bad('works', `"thyristor" needs the limit "${name}"`);
    }
    if (item.works.as === 'signal')
      jobOf(item.works, 'out').forEach((_, i) => {
        for (const [word, type] of [['shape', 'choice'], ['hertz', 'number'], ['volts', 'number'], ['middle', 'number']] as const) {
          const name = i ? `${word}${i + 1}` : word;
          if (item.props?.[name]?.type !== type) bad('works', `"signal" needs the prop "${name}" (${type})`);
        }
      });
    cites('works', item.works.source);
    // A switch that a light moves needs nothing else.
    const own = item.works.as === 'switches' && item.works.lights;
    for (const kind of ['supply', 'ground']) if (!own && !(NO_SUPPLY.has(item.works.as) && !(item.works.as === 'motor' && jobOf(item.works, 'in').length)) && !item.pins.some((p) => p.kind === kind)) bad('works', `needs a pin of the kind "${kind}"`);
  }

  if (item.infrared) {
    const { milliwatts, at, source } = item.infrared;
    if (!(milliwatts > 0) || !(at > 0)) bad('infrared', 'needs "milliwatts" and the milliamperes "at" which that holds');
    if (!item.sources.some((s) => s.id === source)) bad('infrared', `unknown source "${source}"`);
    for (const key of Object.keys(item.infrared)) if (!['milliwatts', 'at', 'source', 'where'].includes(key)) bad('infrared', `unknown field "${key}"`);
  }

  // Props
  for (const [name, p] of Object.entries(item.props ?? {})) {
    text(`prop ${name}`, p.label);
    if (p.type === 'choice') {
      if (!p.options.some((o) => o.value === p.default)) bad(`prop ${name}`, 'the default is not one of the options');
      for (const o of p.options) text(`prop ${name} option ${o.value}`, o.label);
    } else if (p.type === 'number') {
      if (p.default < p.min || p.default > p.max) bad(`prop ${name}`, 'the default is outside min and max');
    } else if (p.type === 'text') {
      if (!(p.most > 0) || !fitsText(p, p.default)) bad(`prop ${name}`, 'the default does not fit');
      if (p.hint) text(`prop ${name} hint`, p.hint);
    } else bad(`prop ${name}`, 'unknown type');
  }

  // Drawing
  const ids = new Set<string>();
  for (const [i, s] of (item.drawing ?? []).entries()) {
    const where = `drawing ${i} (${s.use})`;
    if (!Object.hasOwn(SYMBOLS, s.use)) {
      bad(where, 'unknown symbol');
      continue;
    }
    point(where, s.at);
    for (const [key, v] of Object.entries(s)) {
      if (typeof v === 'string' && v.startsWith('$') && !Object.hasOwn(item.props ?? {}, v.slice(1))) bad(where, `"${key}" uses the unknown prop ${v}`);
      if (key === 'light' && typeof v === 'string' && v.startsWith('pin')) {
        const pin = v.slice(v.indexOf(':') + 1);
        if (!pins.has(pin) && !item.internal?.includes(pin)) bad(where, `the light follows the unknown pin "${pin}"`);
      }
      if (s.use === 'rgb-led' && (key === 'data' || key === 'clock' || key === 'feeds') && !pins.has(String(v)) && !item.internal?.includes(String(v))) bad(where, `"${key}" names the unknown pin "${v}"`);
    }
    const { colors, kind, pixels } = s as { colors?: [string, number][]; kind?: string; pixels?: number[] };
    if (s.use === 'screen' && colors) {
      if (kind !== 'oled') bad(where, '"colors" belongs to an OLED');
      if (!colors.every(([c, n]) => /^#[0-9a-f]{6}$/.test(c) && n > 0) || colors.reduce((sum, [, n]) => sum + n, 0) !== pixels?.[1]) bad(where, '"colors" needs a color like #ffd84a with its number of rows, and all rows together are those of the glass');
    }
    if (s.hand !== undefined) checkHand(item, s, pins, (what) => bad(where, what));
    if (s.moves !== undefined) {
      point(where, s.moves);
      if (item.works?.as !== 'solenoid' && !/^(press|flip)/.test(s.hand ?? '')) bad(where, '"moves" needs a "hand" that presses or flips a contact, or the behaviour "solenoid"');
    }
    if (s.id !== undefined) {
      if (ids.has(s.id)) bad(where, `id "${s.id}" appears twice`);
      if (pins.has(s.id)) bad(where, `id "${s.id}" is also a pin`);
      ids.add(s.id);
      text(`${where} title`, s.title);
      text(`${where} info`, s.info);
    }
  }
  if (!item.drawing?.length) bad('drawing', 'is empty');
  if (!item.drawingSource?.trim()) bad('drawingSource', 'say where the shape and positions come from');

  for (const [i, step] of (item.guide ?? []).entries()) {
    text(`guide step ${i + 1}`, step.text);
    for (const id of step.pins ?? []) if (!pins.has(id)) bad(`guide step ${i + 1}`, `pin "${id}" does not exist`);
  }
  if (!item.review || !['draft', 'checked'].includes(item.review.state) || !DAY.test(item.review.date ?? '')) bad('review', 'needs a state and a day');

  // The drawing itself must work and stay near the item.
  if (!problems.length) {
    try {
      const svg = JSON.stringify(drawItem(item));
      if (/NaN|Infinity|undefined/.test(svg)) bad('drawing', 'contains a broken number');
      for (const { name, box } of symbolBoxes(item)) {
        const [x, y, bw, bh] = box;
        if (x < -BLEED || y < -BLEED || x + bw > w + BLEED || y + bh > h + BLEED) bad(`drawing ${name}`, 'reaches too far outside the item and would be cut off');
      }
    } catch (e) {
      bad('drawing', `cannot be drawn: ${(e as Error).message}`);
    }
  }
}

/** What a hand can do at a shape has to fit the contacts, senses and pins of the item. */
function checkHand(item: Item, shape: Shape, pins: ReadonlySet<string>, bad: (what: string) => void): void {
  const [does, what] = (shape.hand ?? '').split(/:(.*)/s) as [string, string | undefined];
  const contacts = item.contacts?.length ?? 0;
  const senses = (item.senses ?? []).map((s): string => s.id);
  if ((does === 'press' || does === 'flip') && what !== undefined && /^\d+$/.test(what)) {
    if (Number(what) >= contacts) bad(`"hand" names contact ${what}, there are ${contacts}`);
  } else if ((does === 'press' || does === 'flip') && what !== undefined) {
    if (item.kind !== 'board') bad('"hand" can only press a pin on a board; a part names one of its contacts');
    else if (!pins.has(what) && !item.internal?.includes(what)) bad(`"hand" presses the unknown pin "${what}"`);
  } else if (does === 'flip' && what === undefined) {
    if (contacts !== 2) bad('"hand": "flip" is for a switch with two contacts');
  } else if (does === 'keys') {
    const keys = SYMBOLS[shape.use].keys;
    const count = (keys as ((p: unknown) => unknown[]) | undefined)?.(shape).length;
    if (count === undefined) bad(`"${shape.use}" has no keys`);
    else if (count !== contacts) bad(`has ${count} keys for ${contacts} contacts`);
  } else if (does === 'turn' && what === undefined) {
    if (contacts !== 2 || item.props?.ohms?.type !== 'number') bad('"hand": "turn" is for a potentiometer; "turn:notches" names a sense');
  } else if (does === 'turn' || does === 'feel') {
    const [name, level] = what?.split('=') ?? [];
    if (level !== undefined && !(does === 'feel' && Number(level) > 0)) bad(`"hand" gives the wrong value "${level}"`);
    if (name === undefined || !senses.includes(name)) bad(`"hand" needs the name of one of the senses of the item, "${what}" is none`);
  } else if (does === 'touch') {
    if (item.kind !== 'board' || what === undefined || (!pins.has(what) && !item.internal?.includes(what))) bad(`"hand" touches "${what}", which is no pin of a board`);
  } else if (does === 'stick') {
    if (!senses.includes('across') || !senses.includes('along')) bad('"hand": "stick" needs the senses "across" and "along"');
  } else if (does === 'finger') {
    if (!SYMBOLS[shape.use].screen) bad('"hand": "finger" is for a display');
  } else if (does === 'reset') {
    if (item.kind !== 'board') bad('"hand": "reset" is for a button on a board');
  } else bad(`unknown "hand" "${shape.hand}"`);
}
