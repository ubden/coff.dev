import { runCircuit, type RunJob } from '@coff/assistant';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { build } from '../../../packages/project/test/desk.ts';
import { feeds, lookAt, tellBoard } from '../src/link-ask.ts';
import { beside, tellPin, tellSim, type Watched } from '../src/link-look.ts';
import { checksum, link, LinkSource, PlayedTransport } from '../src/link.ts';

const PROGRAM = `void setup() {
  Serial.begin(115200);
  pinMode(13, OUTPUT);
  pinMode(2, INPUT_PULLUP);
  pinMode(4, INPUT_PULLUP);
  pinMode(9, OUTPUT);
  analogWrite(9, 128);
}
void loop() {
  digitalWrite(13, (millis() / 500) % 2);
  analogRead(A0);
}`;

const { project, items } = (() => {
  const made = build(
    { uno: 'arduino/uno-r3', led: 'generic/led-5mm', r: 'generic/resistor', dim: 'generic/led-5mm', r2: 'generic/resistor', b: 'generic/push-button-6mm', pot: ['generic/potentiometer', { position: 50 }] },
    ['uno:D13 r:1', 'r:2 led:A', 'led:K uno:GND1', 'uno:D9 r2:1', 'r2:2 dim:A', 'dim:K uno:GND1', 'uno:D2 b:1', 'b:3 uno:GND1', 'pot:1 uno:GND1', 'pot:3 uno:5V', 'pot:2 uno:A0', 'uno:D4 uno:GND2'],
  );
  made.project.items.find((p) => p.uid === 'uno')!.code = PROGRAM;
  return made;
})();

let line: PlayedTransport;
let source: LinkSource;
let count = 0;
const say = (kind: string, words: string) => {
  const all = `1${kind}${(count++ & 255).toString(16).toUpperCase().padStart(2, '0')}${words}`;
  line.play(`\x02${all}*${checksum(all)}\n`);
};
/** What the board says ten times a second: a light that blinks each half second, and what else `pins` holds. */
const plays = (pins: string, values = '14A800', blinks = true) => {
  let n = 0;
  const timer = setInterval(() => {
    say('s', `13${blinks && Math.floor(n++ / 5) % 2 ? 'O' : 'o'}${pins}`);
    say('v', values);
  }, 100);
  return () => clearInterval(timer);
};

beforeEach(async () => {
  vi.useFakeTimers();
  line = new PlayedTransport();
  await link.connect(line);
  say('h', 'l=0.1.0;n=d;v=5000;c=ATmega328P');
  say('h', 'b=AVR_UNO;e');
  link.look();
  source = new LinkSource(link.board, project, items, 'uno');
  feeds(source);
});
afterEach(async () => {
  feeds(null);
  await link.disconnect();
  vi.useRealTimers();
});

const run = async (job: RunJob) => runCircuit(job);
/** Lets the seconds of watching go by. */
const over = async <T>(work: Promise<T>, seconds = 5): Promise<T> => {
  await vi.advanceTimersByTimeAsync(seconds * 1000 + 10);
  return work;
};

describe('a real board beside the simulation', () => {
  it('finds nothing where both do the same', async () => {
    const stop = plays('2U4u9P80');
    const looked = await over(lookAt(source, { compare: true, lang: 'en', run }));
    stop();
    expect(looked.trouble).toBeUndefined();
    expect(looked.loose).toEqual([]);
    expect(looked.beside!.map((r) => [r.pin, r.does, tellPin(r, 'en'), tellSim(r, 'en'), r.same]).sort()).toEqual([
      ['A0', 'volts', '2.5 V', '2.5 V', true],
      ['D13', 'out', 'changes', 'changes', true],
      ['D2', 'up', 'high', 'high', true],
      ['D4', 'up', 'low', 'low', true],
      ['D9', 'pulses', '50%', expect.stringMatching(/^(49|50)%$/), true],
    ]);
  });

  it('says which pin does something else, and which wire is not there', async () => {
    // The light does not blink, the other one is darker, the knob stands elsewhere and the wire from D4 to ground is missing.
    const stop = plays('2U4U9P33', '14A200', false);
    const looked = await over(lookAt(source, { compare: true, lang: 'tr', run }));
    stop();
    expect(looked.beside!.filter((r) => r.same === false).map((r) => r.pin).sort()).toEqual(['A0', 'D13', 'D4', 'D9']);
    expect(looked.beside!.find((r) => r.pin === 'D9')).toMatchObject({ does: 'pulses' });
    expect(tellPin(looked.beside!.find((r) => r.pin === 'D9')!, 'tr')).toBe('%20');
    expect(looked.loose).toEqual([{ pin: 'D4', label: expect.any(String), to: 'GND', high: true }]);
  });

  it('knows nothing about a pin that nobody hears of', async () => {
    const looked = await over(lookAt(source, { compare: true, lang: 'en', run }));
    expect(looked).toMatchObject({ rows: [], loose: [] });
    expect(looked.beside).toBeUndefined();
  });

  it('keeps what the board did when the simulation cannot run', async () => {
    const stop = plays('2U4u9P80');
    const looked = await over(lookAt(source, { compare: true, lang: 'en', run: async () => Promise.reject(new Error('no room')) }));
    stop();
    expect(looked.rows).toHaveLength(5);
    expect(looked.trouble).toBe('no room');
  });

  it('stops at once when nobody waits any more', async () => {
    const mine = new AbortController();
    const work = lookAt(source, { compare: true, lang: 'en', run, signal: mine.signal });
    mine.abort();
    expect((await work).beside).toBeUndefined();
  });
});

describe('how two pins are compared', () => {
  const row = (does: Watched['does'], least: number, most = least): Watched => ({ pin: 'D1', label: 'D1', does, least, most, now: most });
  const same = (r: Watched, volts: number, more: { least?: number; most?: number; hertz?: number } = {}) => beside([r], new Map([['D1', { at: 'u.D1', volts, milliamps: 0, ...more }]]), 3.3, 5)[0]!.same;

  it.each([
    ['a line that is quicker than anybody can watch from here', row('read', 1), 2, { least: 0, most: 3.3, hertz: 9600 }, undefined],
    ['a single change that may have been missed', row('out', 1), 3, { least: 0, most: 3.3 }, undefined],
    ['a slow light that does not blink on the real board', row('out', 1), 1.6, { least: 0, most: 3.3, hertz: 1 }, false],
    ['a light that only blinks on the real board', row('out', 0, 1), 0, {}, false],
    ['a voltage halfway', row('read', 1), 1.6, {}, undefined],
    ['nearly the same voltage', row('volts', 1.6, 1.7), 1.75, {}, true],
    ['another voltage', row('volts', 0.2), 1.75, {}, false],
    ['a voltage that moves in both', row('volts', 0.2, 2.9), 1.5, { least: 0.3, most: 2.8 }, true],
    ['a servo that stands at the same angle', row('servo', 1500), (3.3 * 1500) / 20_000, { least: 0, most: 3.3, hertz: 50 }, true],
    ['a servo that swings on the real board', row('servo', 600, 2400), (3.3 * 1500) / 20_000, { least: 0, most: 3.3, hertz: 50 }, undefined],
    ['a servo at the other end', row('servo', 2400), (3.3 * 600) / 20_000, { least: 0, most: 3.3, hertz: 50 }, false],
  ] as const)('%s', (_, real, volts, more, wanted) => {
    expect(same(real, volts, more)).toBe(wanted);
  });

  it('says nothing about a pin without a voltage in the simulation', () => {
    expect(beside([row('out', 1)], new Map(), 3.3, 5)[0]).toMatchObject({ sim: undefined, same: undefined });
  });
});

describe('what the assistant hears about the real board', () => {
  const signal = new AbortController().signal;

  it('has the pins, the text of the program and the wire that is not there', async () => {
    const stop = plays('2u4U9P80', '14A200');
    line.play('kapi acik\r\n');
    const { text, line: short } = await over(tellBoard({ seconds: 3, compare: false }, 'en', signal), 3);
    stop();
    expect(text).toContain('Measured on the real board (AVR_UNO) during 3 s.');
    expect(text).toMatch(/- .*13.* \(output\): changes/);
    expect(text).toMatch(/- .*A0.* \(measured voltage\): 0\.63 V/);
    expect(text).toMatch(/FAULT: .*4.* is tied to GND in the drawing/);
    expect(text).toContain('```\nkapi acik\n```');
    expect(short.tr).toBe('Gerçek kartına 3 saniye baktı');
  });

  it('says how to connect a board when there is none, and sends nothing to one that is there', async () => {
    const { sent } = line;
    await over(tellBoard({ seconds: 1, compare: false }, 'tr', signal), 1);
    expect(line.sent).toBe(sent);
    await link.disconnect();
    expect((await tellBoard({ seconds: 1, compare: false }, 'tr', signal)).text).toMatch(/^No real board is connected\. .*Araçlar > Kartını bağla/);
  });

  it('asks which board on the desk it is when that is not clear', async () => {
    feeds(null);
    expect((await tellBoard({ seconds: 1, compare: false }, 'en', signal)).text).toContain('not clear which board on the desk');
  });
});
