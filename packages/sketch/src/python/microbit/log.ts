import { Lasting } from '../../lasting.ts';
import { int, text, type Table } from '../native.ts';
import { str } from '../show.ts';
import type { Runner } from '../runner.ts';
import { bare, Dict, Float, hinted, isInt, OS_ERROR, VALUE_ERROR, type Named, type Value } from '../value.ts';

/**
 * The module `log`: a table of measurements. The real board keeps it in the file MY_DATA on its own drive, where it
 * stays without power. Here it stays with the board on the desk.
 */

/** Milliseconds in one unit, and the word for it in the first column. */
const UNITS = { MILLISECONDS: [1, 'milliseconds'], SECONDS: [10, 'seconds'], MINUTES: [600, 'minutes'], HOURS: [36_000, 'hours'], DAYS: [864_000, 'days'] } as const;
const SECONDS = UNITS.SECONDS[0];
/** Letters that the log can hold. */
const ROOM = 118_000;

interface Log {
  rows: string[][];
  labels: string[];
  size: number;
}
const logs = new Lasting<Log>();
const logOf = (m: Runner): Log => logs.of(m.world, () => ({ rows: [], labels: [], size: 0 }));
const ways = (m: Runner) => m.keep('microbit log', () => ({ unit: SECONDS as number | null, mirror: false }));

const cell = (s: string): string => s.replace(/[\r\n,]/g, (c) => (c === ',' ? ' ' : '\\n'));
function put(m: Runner, row: string[]): void {
  const log = logOf(m);
  const line = row.map(cell).join(',');
  if (log.size + line.length + 1 > ROOM) hinted(OS_ERROR, 'Kayıt tablosu doldu. log.delete() eski kayıtları siler.', 'The log is full. log.delete() takes the old rows away.', 28);
  log.rows.push(row);
  log.size += line.length + 1;
  // Writing into the flash takes a moment.
  m.time += 3000;
  if (ways(m).mirror) m.print(`${line}\n`);
}
/** Labels that are not there yet get a column of their own, and the table a new line with all of them. */
function columns(m: Runner, more: readonly string[]): void {
  const log = logOf(m);
  const { unit } = ways(m);
  const name = Object.values(UNITS).find(([ms]) => ms === unit)?.[1];
  const time = name && !log.labels.some((l) => l.startsWith('Time (')) ? [`Time (${name})`] : [];
  const fresh = [...new Set(more)].filter((l) => !log.labels.includes(l));
  if (!fresh.length) return;
  log.labels = [...time, ...log.labels, ...fresh];
  put(m, log.labels);
}
/** The time as it stands in the table: two digits behind the point, except for milliseconds. */
const stamp = (m: Runner, unit: number): string => (unit === 1 ? String(Math.floor(m.time / 1000)) : (Math.floor(m.time / 1000 / unit) / 100).toFixed(2));

const valueOf = (v: Value): string => {
  const o = bare(v);
  return isInt(o) || o instanceof Float ? str(o) : text(o);
};

export const LOG = (m: Runner | undefined): Table => {
  if (m) ways(m);
  return {
    ...Object.fromEntries(Object.entries(UNITS).map(([name, [ms]]) => [name, ms])),
    [`set_labels(*labels, timestamp=${SECONDS})`]: (r: Runner, unit: Value, labels: Value[]) => {
      ways(r).unit = unit === null ? null : int(unit);
      columns(r, labels.map(text));
    },
    'set_mirroring(serial, /)': (r: Runner, on: Value) => void (ways(r).mirror = r.truth(on)),
    'delete(full=False)': (r: Runner) => void Object.assign(logOf(r), { rows: [], labels: [], size: 0 }),
    'add(*args, **data)': (r: Runner, args: Value[], named: Named) => {
      if (args.length > 1) hinted(VALUE_ERROR, 'log.add değerleri adlarıyla alır: log.add(sicaklik=temperature())', 'log.add takes values with their names: log.add(temp=temperature())', 'too many arguments');
      const dict = bare(args[0]);
      if (args.length && !(dict instanceof Dict)) hinted(VALUE_ERROR, 'log.add değerleri adlarıyla alır: log.add(sicaklik=temperature())', 'log.add takes values with their names: log.add(temp=temperature())', 'expecting a dict');
      const given = dict instanceof Dict ? dict.pairs().map((p) => p.items as [Value, Value]) : [...(named as Map<string, Value>)];
      const row = new Map(given.map(([k, v]) => [text(k), valueOf(v)]));
      const { unit, mirror } = ways(r);
      columns(r, [...row.keys()]);
      const { labels } = logOf(r);
      put(r, labels.map((l) => (l.startsWith('Time (') ? (unit === null ? '' : stamp(r, unit)) : (row.get(l) ?? ''))));
      if (!mirror) r.world.note('microbit log', 'Kayıtlar kartın içinde duruyor. Gerçek kartta onları MICROBIT sürücüsündeki MY_DATA dosyasında görürsün. Tabloyu burada, seri pencerede görmek için programın başına log.set_mirroring(True) yaz.', 'The rows are kept on the board. On a real one you find them in the file MY_DATA on the drive MICROBIT. Write log.set_mirroring(True) at the start of the program to see the table here in the serial window.');
    },
  };
};
