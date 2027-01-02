import type { Item, Text } from './types.ts';
import { checkWorks, isDevice } from './works.ts';

/** What the check of a whole file lends to the ones here. */
interface Tools {
  bad(where: string, what: string): void;
  text(where: string, t: Text | undefined): void;
  cites(where: string, source: string | undefined): void;
}

/** The setting is a number, or a choice whose values are volts. */
export function givesVolts(item: Item, name: string): boolean {
  const prop = item.props?.[name];
  return prop?.type === 'number' || (prop?.type === 'choice' && prop.options.every((o) => /^\d+(\.\d+)?$/.test(o.value)));
}

/** The further chips of a part. */
export function checkAlso(item: Item, pins: ReadonlySet<string>, { bad, text, cites }: Tools): void {
  if (!item.also) return;
  if (item.kind !== 'part' || !item.works || !item.also.length) return bad('also', 'goes with "works" and belongs to a part');
  const senses = new Set<string>(item.senses?.map((s) => s.id));
  const taken = new Set(item.i2c?.addresses);
  for (const [i, chip] of item.also.entries()) {
    const where = `also ${i}`;
    for (const key of Object.keys(chip)) if (!['title', 'works', 'i2c'].includes(key)) bad(where, `unknown field "${key}"`);
    text(where, chip.title);
    checkWorks(chip.works, pins, senses, (what) => bad(where, what));
    cites(where, chip.works?.source);
    if (!chip.i2c) continue;
    cites(where, chip.i2c.source);
    if (!isDevice(chip.works)) bad(where, `"${chip.works.as}" has no address`);
    const { addresses, legs, leg, setting } = chip.i2c;
    if (!addresses?.length) bad(where, 'needs an address');
    for (const a of addresses ?? []) if (!/^0x[0-7][0-9a-f]$/.test(a)) bad(where, `"${a}" is not a 7-bit address like 0x3c`);
    if (taken.has(addresses?.[0] ?? '')) bad(where, `another chip of the part answers at ${addresses[0]} too`);
    for (const id of legs ?? []) if (!pins.has(id)) bad(where, `pin "${id}" does not exist`);
    if (legs && addresses.length !== 2 ** legs.length) bad(where, 'needs one address for each way the legs can be connected');
    if (leg) bad(where, '"leg" is only for the first chip');
    const chosen = setting === undefined ? undefined : item.props?.[setting];
    if (setting !== undefined && !(chosen?.type === 'choice' && chosen.options.every((o) => addresses.includes(o.value)))) bad(where, `"${setting}" is no setting with its addresses`);
    for (const f of ['I2C SDA', 'I2C SCL']) if (!item.pins.some((p) => p.functions?.includes(f))) bad(where, `no pin has the function "${f}"`);
  }
}

export const hasChoice = (item: Item, name: string, value: string): boolean => {
  const prop = item.props?.[name];
  return prop?.type === 'choice' && prop.options.some((o) => o.value === value);
};

/** Jumpers and solder bridges. */
export function checkBridges(item: Item, pins: ReadonlySet<string>, bad: Tools['bad']): void {
  for (const { prop: name, at, pins: group } of item.bridges ?? []) {
    if (!hasChoice(item, name, at)) bad('bridges', `"${name}" is no setting with the choice "${at}"`);
    if (!(group?.length > 1)) bad('bridges', 'a bridge needs two pins or more');
    for (const id of group ?? []) if (!pins.has(id)) bad('bridges', `pin "${id}" does not exist`);
  }
}
