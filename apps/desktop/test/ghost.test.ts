import { EditorState, type TransactionSpec } from '@codemirror/state';
import type { EditorView, ViewUpdate } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Asker, askGhost, drop, ghost, ghostOf, restful, take, word, type GhostWriter } from '../src/code/cm-ghost.ts';

/** An editor without a page: what the grey words need of one. */
class Paper {
  when: ReturnType<GhostWriter['when']> = 'pause';
  asked: { source: string; at: number; signal: AbortSignal; answer: (words: string) => void; fail: (e: unknown) => void }[] = [];
  told: unknown[] = [];
  state: EditorState;
  hasFocus = true;
  private readonly asker: Asker;

  constructor(marked: string) {
    const at = marked.indexOf('|');
    const writer: GhostWriter = {
      next: (source, at, signal) => new Promise((answer, fail) => this.asked.push({ source, at, signal, answer, fail })),
      when: () => this.when,
      fails: (why) => this.told.push(why),
      nothing: () => this.told.push('nothing'),
    };
    this.state = EditorState.create({ doc: marked.replace('|', ''), selection: { anchor: at }, extensions: ghost(writer) });
    this.asker = new Asker(this.view);
  }
  get view(): EditorView {
    return this as unknown as EditorView;
  }
  plugin = () => this.asker;
  focus = () => undefined;
  dispatch = (spec: TransactionSpec): void => {
    const tr = this.state.update(spec);
    const startState = this.state;
    this.state = tr.state;
    this.asker.update({ startState, state: tr.state, docChanged: tr.docChanged, selectionSet: !!tr.selection, transactions: [tr] } as unknown as ViewUpdate);
  };
  type(words: string, userEvent = 'input.type'): void {
    const at = this.state.selection.main.head;
    this.dispatch({ changes: { from: at, insert: words }, selection: { anchor: at + words.length }, userEvent });
  }
  get text(): string {
    const { doc, selection } = this.state;
    return `${doc.sliceString(0, selection.main.head)}|${doc.sliceString(selection.main.head)}`;
  }
  get grey() {
    return ghostOf(this.state);
  }
}
const soon = () => vi.advanceTimersByTimeAsync(1000);

describe('what a model would write next', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('is asked for after a pause, and only once', async () => {
    const p = new Paper('void loop() {\n  |\n}');
    p.type('d');
    await vi.advanceTimersByTimeAsync(300);
    p.type('i');
    await vi.advanceTimersByTimeAsync(300);
    expect(p.asked).toEqual([]);
    await soon();
    expect(p.asked.map((a) => [a.source, a.at])).toEqual([['void loop() {\n  di\n}', 18]]);
    p.asked[0]!.answer('gitalWrite(13, HIGH);');
    await soon();
    expect(p.grey).toBe('gitalWrite(13, HIGH);');
    // It is no part of the program yet.
    expect(p.text).toBe('void loop() {\n  di|\n}');
  });

  it('goes into the program whole or word by word', async () => {
    const p = new Paper('  |\n');
    expect(take(p.view)).toBe(false);
    askGhost(p.view);
    p.asked[0]!.answer('delay(500);\n  tone(8, 440);');
    await soon();
    expect(word(p.view)).toBe(true);
    expect([p.text, p.grey]).toEqual(['  delay|\n', '(500);\n  tone(8, 440);']);
    word(p.view);
    expect([p.text, p.grey]).toEqual(['  delay(|\n', '500);\n  tone(8, 440);']);
    expect(take(p.view)).toBe(true);
    expect([p.text, p.grey]).toEqual(['  delay(500);\n  tone(8, 440);|\n', undefined]);
    // Nobody asks again because of what the model wrote itself.
    await soon();
    expect(p.asked).toHaveLength(1);
  });

  it('stays while somebody types the same letters, and goes with another one', async () => {
    const p = new Paper('|');
    askGhost(p.view);
    p.asked[0]!.answer('delay(500);');
    await soon();
    p.type('del');
    expect(p.grey).toBe('ay(500);');
    p.type('t');
    expect(p.grey).toBeUndefined();
  });

  it('goes when the cursor moves or somebody closes it', async () => {
    const p = new Paper('int a;\n|');
    for (const away of [() => p.dispatch({ selection: { anchor: 0 } }), () => expect(drop(p.view)).toBe(true)]) {
      askGhost(p.view);
      p.asked.at(-1)!.answer('int b;');
      await soon();
      expect(p.grey).toBe('int b;');
      away();
      expect(p.grey).toBeUndefined();
      p.dispatch({ selection: { anchor: 7 } });
    }
    expect(drop(p.view)).toBe(false);
  });

  it('is thrown away when it comes too late', async () => {
    const p = new Paper('|');
    p.type('a');
    await soon();
    p.type('b');
    expect(p.asked[0]!.signal.aborted).toBe(true);
    p.asked[0]!.answer('nalogRead(A0)');
    await vi.advanceTimersByTimeAsync(10);
    expect(p.grey).toBeUndefined();
  });

  it('comes only with the keys, or not at all, when that is wanted', async () => {
    const p = new Paper('|');
    p.when = 'key';
    p.type('a');
    await soon();
    expect(p.asked).toHaveLength(0);
    expect(askGhost(p.view)).toBe(true);
    expect(p.asked).toHaveLength(1);
    p.when = 'off';
    expect(askGhost(p.view)).toBe(false);
  });

  it('does not come by itself in the middle of a line, after a step back or for a new program', async () => {
    const p = new Paper('int a| = 3;');
    p.type('b');
    await soon();
    const q = new Paper('|');
    q.type('int a;', 'undo');
    q.type('int b;', 'set');
    await soon();
    expect([...p.asked, ...q.asked]).toEqual([]);
    expect(restful(new Paper('digitalWrite(|);').state)).toBe(true);
    expect(restful(new Paper('|').state)).toBe(false);
  });

  it('says why nothing came only to somebody who asked', async () => {
    const p = new Paper('|');
    p.type('a');
    await soon();
    p.asked[0]!.fail('no money');
    await soon();
    expect(p.told).toEqual([]);
    // And does not ask again with each letter.
    p.type('b');
    await soon();
    expect(p.asked).toHaveLength(1);
    askGhost(p.view);
    p.asked[1]!.fail('no money');
    await soon();
    askGhost(p.view);
    p.asked[2]!.answer('');
    await soon();
    expect(p.told).toEqual(['no money', 'nothing']);
  });
});
