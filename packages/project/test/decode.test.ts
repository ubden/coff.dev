import { describe, expect, it } from 'vitest';
import { abreast, baudOf, climateOf, cut, findIn, lanesToRows, lanesToVcd, overTrack, readDht, readI2c, readI2s, readLights, readOneWire, readSerial, readSpi, readVcd, Strip, toVcd, trackOf, type Bit, type Lane, type Recording } from '../src/index.ts';

/** Levels one after the other, each for the same time. */
const lane = (levels: string, step = 1e-6): [number, Bit][] => Array.from(levels, (c, i): [number, Bit] => [i * step, c === 'x' ? 2 : (Number(c) as Bit)]).filter(([, l], i, all) => !i || all[i - 1]![1] !== l);
const open = (text: string): Recording => {
  const read = readVcd(text);
  if ('problem' in read) throw new Error(read.problem.en);
  return read;
};

describe('reading the lines', () => {
  /** Drawn by hand after figure 9 of UM10204: START, 0x50 and a write, ACK, 0x81, NACK, STOP. Four pieces for each bit, the clock is up in the middle two. */
  it('I2C', () => {
    const bits = '10100000' + '0' + '10000001' + '1';
    const sda = `1100${[...bits].map((b) => b.repeat(4)).join('')}0011`;
    const scl = `1110${'0110'.repeat(bits.length)}0111`;
    const found = readI2c(lane(sda), lane(scl));
    expect(found.map((f) => f.label)).toEqual(['START', '0x50 W', 'ACK', '81', 'NACK', 'STOP']);
    expect(found[1]).toMatchObject({ value: 0x50, kind: 'address' });
    // A START in the middle of a byte begins anew.
    expect(readI2c(lane(`1100${'0000'.repeat(3)}1100${[...bits].map((b) => b.repeat(4)).join('')}0011`), lane(`1110${'0110'.repeat(3)}0110${'0110'.repeat(bits.length)}0111`)).map((f) => f.label)).toEqual(['START', 'START', '0x50 W', 'ACK', '81', 'NACK', 'STOP']);
  });
  it('SPI with both ways and a select line', () => {
    const byte = (n: number) => [...n.toString(2).padStart(8, '0')].map((b) => b.repeat(2)).join('');
    const look = { clock: lane(`00${'01'.repeat(8)}00${'01'.repeat(8)}0`), out: lane(`00${byte(0x9f)}00${byte(0x12)}0`), into: lane(`11${byte(0x00)}11${byte(0x34)}1`), select: lane(`10${'0'.repeat(16)}01${'1'.repeat(17)}`) };
    expect(readSpi(look).map((f) => [f.way, f.label])).toEqual([[0, '9F'], [1, '00']]);
    expect(readSpi({ ...look, select: undefined }).map((f) => [f.way, f.label])).toEqual([[0, '9F'], [1, '00'], [0, '12'], [1, '34']]);
    expect(readSpi({ clock: look.clock, out: look.out }, { low: true })[0]!.label).toBe('F9');
  });
  it('SPI that somebody breaks off in the middle of a byte', () => {
    // Four bits, then the select line goes up and comes back before the clock moves again.
    const half = `00${'01'.repeat(4)}0000${'01'.repeat(8)}00`;
    const data = `00${'11'.repeat(4)}0000${[...'10100101'].map((b) => b.repeat(2)).join('')}00`;
    const select = `10${'0'.repeat(8)}0110${'0'.repeat(16)}01`;
    expect(readSpi({ clock: lane(half), out: lane(data), select: lane(select) }).map((f) => f.label)).toEqual(['A5']);
  });
  it('a serial line, its speed and a wrong stop bit', () => {
    const bit = 1 / 115_200;
    // 0x41: start, 1 0 0 0 0 0 1 0, stop.
    const line = lane('111' + '0100000101' + '11', bit);
    expect(baudOf(line)).toBe(115_200);
    expect(readSerial(line)).toMatchObject([{ kind: 'data', value: 0x41, label: "'A'" }]);
    expect(readSerial(lane('111' + '0000000000' + '11', bit), { baud: 115_200 })).toMatchObject([{ kind: 'wrong', label: 'STOP?' }]);
    expect(readSerial([[0, 1]])).toEqual([]);
  });
  it('sound: the side changes one bit before its number, and what came before the first change is not whole', () => {
    const wire = (words: number[], bits: number, skip = 0) => {
      const all = words.flatMap((w, side) => Array.from({ length: bits }, (_, i) => ({ d: ((w >>> (bits - 1 - i)) & 1) as Bit, ws: ((i === bits - 1 ? side + 1 : side) % 2) as Bit }))).slice(skip);
      const [data, clock, word]: [number, Bit][][] = [[[0, 0]], [[0, 1]], [[0, all[0]!.ws]]];
      for (const [i, b] of all.entries()) {
        const at = 1e-5 + i * 1e-6;
        clock!.push([at, 0], [at + 5e-7, 1]);
        for (const [line, level] of [[data!, b.d], [word!, b.ws]] as const) if (line.at(-1)![1] !== level) line.push([at, level]);
      }
      return { data: data!, clock: clock!, word: word! };
    };
    const words = [5, 0xffff, 0x7fff, 0x8000, 1];
    expect(readI2s(wire(words, 16)).map((f) => f.label)).toEqual(['R -1', 'L 32767', 'R -32768', 'L 1']);
    expect(readI2s(wire(words, 16, 20)).map((f) => f.value)).toEqual([32767, -32768, 1]);
    expect(readI2s(wire([0, 0xfffffff0 | 0, 0x10], 32)).map((f) => [f.way, f.value])).toEqual([[1, -16], [0, 16]]);
    // Another line that merely has a clock says nothing.
    expect(readI2s({ ...wire(words, 16), word: [[0, 1]] })).toEqual([]);
  });
  it('a DHT11 with its sum, and one with a wrong bit', () => {
    const wire = (bytes: number[]): Lane => {
      const line: [number, Bit][] = [[0, 1], [1e-3, 0], [0.021, 1], [0.021_03, 0], [0.021_11, 1]];
      let at = 0.021_19;
      for (const byte of bytes) for (let k = 7; k >= 0; k--) line.push([at, 0], [at + 50e-6, 1]), (at += ((byte >> k) & 1 ? 120 : 77) * 1e-6);
      return [...line, [at, 0], [at + 50e-6, 1]];
    };
    expect(readDht(wire([48, 0, 24, 0, 72])).map((f) => f.label)).toEqual(['START', 'RESPONSE', '30', '00', '18', '00', '48']);
    expect(readDht(wire([48, 0, 25, 0, 72])).at(-1)).toMatchObject({ kind: 'wrong', label: 'SUM?' });
    expect(climateOf([48, 0, 24, 0, 72])).toEqual({ wet: 48, celsius: 24 });
    expect(climateOf([48, 0, 25, 0, 72])).toBeUndefined();
    // A DHT22 counts tenths, and its highest bit means minus: 65.2 % at -10.1 degrees.
    expect(climateOf([0x02, 0x8c, 0x80, 0x65, 0x73])).toEqual({ wet: 65.2, celsius: -10.1 });
  });
  it('one-wire and lights with bits that nobody knows', () => {
    const wire = (...lows: number[]): Lane => [[0, 1], ...lows.flatMap((low, i): [number, Bit][] => [[(i + 1) * 1e-3, 0], [(i + 1) * 1e-3 + low * 1e-6, 1]])];
    expect(readOneWire(wire(500, 100, 6, 60, 6, 60, 60, 6, 6, 60)).map((f) => f.label)).toEqual(['RESET', 'PRESENCE', '65']);
    const light: [number, Bit][] = [[0, 0]];
    for (let i = 0; i < 8; i++) light.push([1e-4 + i * 1.25e-6, 1], ...(i === 3 ? [[1e-4 + i * 1.25e-6 + 0.4e-6, 2] as [number, Bit]] : []), [1e-4 + i * 1.25e-6 + 0.8e-6, 0]);
    expect(readLights(light).map((f) => [f.label, f.value])).toEqual([['?', undefined]]);
  });
  it('finds bytes, addresses and words', () => {
    const rows = readSerial(lane(`111${[...'Hello 1'].map((c) => `0${[...c.charCodeAt(0).toString(2).padStart(8, '0')].reverse().join('')}1`).join('')}11`, 1e-4), { baud: 10_000 });
    expect(rows).toHaveLength(7);
    expect(findIn(rows, 'llo').map((r) => r.value)).toEqual([0x6c]);
    expect(findIn(rows, '0x6c')).toHaveLength(2);
    expect(findIn(rows, '6C 6c 6f')).toHaveLength(1);
    expect(findIn(rows, "'1'")).toHaveLength(1);
    expect(findIn(rows, ' ')).toEqual([]);
  });
});

describe('levels out of volts', () => {
  it('have a little room around the limit, so that noise makes no edges', () => {
    const volts = [0, 1.45, 1.55, 1.45, 1.55, 1.3, 0];
    const strip = new Strip(Float64Array.from(volts.keys()), Float32Array.from(volts));
    expect(trackOf(strip, strip.read).map(([, l]) => l)).toEqual([0, 1, 0]);
  });
  it('make room for the edges of a fast line', () => {
    expect(overTrack([[0, 1], [10, 0]], [{ from: 2, to: 5, steps: [[2, 1], [3, 0], [4, 1]] }])).toEqual([[0, 1], [3, 0], [4, 1], [10, 0]]);
    expect(overTrack([[0, 0], [4, 1]], [{ from: 2, to: 5, steps: [[2, 1], [3, 0]] }])).toEqual([[0, 0], [2, 1], [3, 0], [5, 1]]);
  });
});

describe('.vcd files', () => {
  it('come back as they went out', () => {
    const lanes = [{ name: 'SDA (A4)', lane: lane('1100x10') }, { name: 'Işık', lane: lane('0101010') }];
    const back = open(lanesToVcd(lanes, 0, 7e-6));
    expect(back.lanes.map((l) => l.name)).toEqual(['SDA_A4', 'Isik']);
    for (const [i, { lane: one }] of back.lanes.entries()) expect(one.map(([t, l]) => [Math.round(t * 1e6), l])).toEqual(lanes[i]!.lane.map(([t, l]) => [Math.round(t * 1e6), l]));
    expect(back.seconds).toBeCloseTo(7e-6, 9);
    expect(lanesToRows(lanes, 1e-6, 3e-6)).toEqual([['s', 'SDA (A4)', 'Işık'], [0, 1, 1], [1e-6, 0, 0], [2e-6, 0, 1]]);
  });
  it('of others: lines with several bits, volts, other units and a clock that does not begin at 0', () => {
    const read = open(`$date today $end $timescale 10 us $end
$scope module top $end $var wire 1 ! clk $end $var reg 4 " data [3:0] $end $var real 64 # volt $end $upscope $end
$enddefinitions $end
#100 $dumpvars 0! b1x " r0.2 # $end
#105 1! b1010 " r3.3 #
#110 0! bz "`);
    expect(read.lanes.map((l) => l.name)).toEqual(['clk', 'data[3]', 'data[2]', 'data[1]', 'data[0]', 'volt']);
    expect(read.lanes[0]!.lane.map(([t, l]) => [Math.round(t * 1e6), l])).toEqual([[0, 0], [50, 1], [100, 0]]);
    expect(read.lanes.slice(1, 5).map((l) => l.lane.map(([, v]) => v).join(''))).toEqual(['012', '02', '12', '202']);
    expect(read.lanes[5]!.lane.map(([, v]) => v)).toEqual([0, 1]);
  });
  it('that are broken say so', () => {
    const head = '$timescale 1 ns $end $var wire 1 ! a $end $enddefinitions $end ';
    for (const text of ['', 'hello', '#1 0!', '$timescale 3 ns $end', '$var wire $end', `${head}#5 1! #4 0!`, `${head}#x`, `${head}#1 rabc !`, `${head}%`, '$enddefinitions $end']) expect(readVcd(text), text).toHaveProperty('problem');
  });
  it('with too many lines show the first ones', () => {
    const many = Array.from({ length: 40 }, (_, i) => `$var wire 1 s${i} n${i} $end`).join('\n');
    const read = open(`$timescale 1 ns $end ${many} $enddefinitions $end #0 1s0 1s39`);
    expect([read.lanes.length, read.left]).toEqual([32, 8]);
  });
});

it('lines with moments of their own stand beside each other', () => {
  const [a, b] = [new Strip(Float64Array.from([0, 1, 1, 2]), Float32Array.from([0, 0, 5, 5])), new Strip(Float64Array.from([0.5, 1.5]), Float32Array.from([1, 2]))];
  const { moments, reads } = abreast([a, b]);
  const all = Array.from({ length: moments.length }, (_, i) => [moments.time(i), reads[0]!(i), reads[1]!(i)]);
  expect(all).toEqual([[0, 0, 1], [0.5, 0, 1], [1, 0, 1.5], [1, 5, 1.5], [1.5, 5, 2], [2, 5, 2]]);
});

it('keeps the edge with which a fast line begins, where more than two points share a moment', () => {
  const rest = new Strip(Float64Array.from([0, 10]), Float32Array.from([5, 5]));
  const fast = cut(rest, () => 5, 0, 10, [{ from: 3, to: 7, times: [3, 3, 4, 4, 7], volts: [5, 0, 0, 5, 5] }]);
  const { moments, reads } = abreast([fast, rest]);
  const at = (time: number) => Array.from({ length: moments.length }, (_, i) => i).filter((i) => moments.time(i) === time).map((i) => [reads[0]!(i), reads[1]!(i)]);
  expect(at(3)).toEqual([[5, 5], [0, 5]]);
  expect(at(4)).toEqual([[0, 5], [5, 5]]);
  const read = readVcd(toVcd(moments, [{ name: 'fast', read: reads[0]! }], 0, 10));
  if ('problem' in read) throw new Error(read.problem.en);
  expect(read.lanes.find((l) => l.name === 'fast')!.lane).toEqual([[0, 1], [3, 0], [4, 1]]);
});
