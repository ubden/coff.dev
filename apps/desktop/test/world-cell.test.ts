import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEEPER, openFrame, PATIENCE, SILENCE } from '../src/worlds/cell.ts';

/** The frame around the worker, with a worker that only does what the test says. */
function frame(can = true) {
  const heard: string[] = [];
  const port = { onmessage: undefined as undefined | ((e: { data: string }) => void), postMessage: (w: string) => heard.push(w) };
  const worker = { onmessage: undefined as undefined | ((e: { data: unknown }) => void), onerror: undefined as undefined | ((e: object) => void), got: [] as string[], ended: false, postMessage: (w: string) => worker.got.push(w), terminate: () => (worker.ended = true) };
  let first: (e: object) => void = () => undefined;
  const Made = function () {
    if (!can) throw new Error('no');
    return worker;
  };
  new Function('addEventListener', 'Worker', 'URL', KEEPER)((_: string, f: typeof first) => (first = f), Made, { createObjectURL: () => 'blob:x' });
  first({ ports: [port], data: { program: '' } });
  return { heard, worker, ask: (w: string) => port.onmessage?.({ data: w }), say: (w: unknown) => worker.onmessage!({ data: w }), whys: () => heard.map((h) => (JSON.parse(h) as { why?: string }).why) };
}

describe('the frame around the program of a world', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('passes on questions and answers, also when several are on their way', () => {
    const f = frame();
    for (let n = 0; n < 200; n++) {
      f.ask(`a${n}`);
      if (n > 1) f.say(`{"no":${n - 2}}`);
      vi.advanceTimersByTime(20);
    }
    expect(f.worker.got).toHaveLength(200);
    expect(f.heard).toHaveLength(198);
    expect(f.worker.ended).toBe(false);
  });

  it('has no clock while nobody waits', () => {
    const f = frame();
    f.ask('a');
    f.say('{}');
    vi.advanceTimersByTime(60_000);
    expect(f.worker.ended).toBe(false);
  });

  it('stops a program that gives no answer, at first later than afterwards', () => {
    const f = frame();
    f.ask('a');
    vi.advanceTimersByTime(PATIENCE.first - 1);
    expect(f.worker.ended).toBe(false);
    f.say('{}');
    f.ask('b');
    vi.advanceTimersByTime(PATIENCE.step + 1);
    expect([f.worker.ended, f.whys()]).toEqual([true, [undefined, 'slow']]);
    f.say('{}');
    f.ask('c');
    expect(f.heard).toHaveLength(2);
  });

  it('hears nothing that nobody asked for, and no flood of words', () => {
    const f = frame();
    f.say('{"no":1}');
    expect(f.heard).toEqual([]);
    f.ask('a');
    f.say('x'.repeat(300_001));
    expect([f.worker.ended, f.whys()]).toEqual([true, ['big']]);
    const g = frame();
    g.ask('a');
    g.say({ no: 1 });
    expect(g.whys()).toEqual(['big']);
  });

  it('tells about a program that cannot start, and about a browser that cannot do it', () => {
    const f = frame();
    f.ask('a');
    f.worker.onerror!({ preventDefault: () => undefined, message: 'Uncaught SyntaxError: no', lineno: 7 });
    expect(JSON.parse(f.heard[0]!)).toEqual({ why: 'own', words: ['SyntaxError: no'], lines: [7] });
    expect(frame(false).whys()).toEqual(['noWorker']);
    // Some browsers only tell with an event that no worker may start here.
    const g = frame();
    g.ask('a');
    g.worker.onerror!({ preventDefault: () => undefined });
    expect(g.whys()).toEqual(['noWorker']);
  });

  it('does not blame a program for the sleep of the computer', () => {
    const f = frame();
    f.ask('a');
    f.say('{}');
    f.ask('b');
    vi.advanceTimersByTime(300);
    // One late call of a clock stands for the whole hour.
    vi.setSystemTime(Date.now() + 3_600_000);
    vi.advanceTimersByTime(300);
    expect(f.worker.ended).toBe(false);
    f.say('{}');
    expect(f.whys()).toEqual([undefined, undefined]);
  });

  it('gives up on a frame that never says anything', () => {
    const made = { setAttribute: () => undefined, style: {}, addEventListener: () => undefined, remove: () => undefined };
    vi.stubGlobal('document', { createElement: () => made, body: { append: () => undefined } });
    try {
      const heard: string[] = [];
      const cell = openFrame('', (w) => heard.push(w));
      vi.advanceTimersByTime(SILENCE - 1);
      expect(heard).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(JSON.parse(heard[0]!)).toMatchObject({ why: 'noWorker' });
      cell.close();
      openFrame('', (w) => heard.push(w)).close();
      vi.advanceTimersByTime(SILENCE);
      expect(heard).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
