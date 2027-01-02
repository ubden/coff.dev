import { history, historyField, undo } from '@codemirror/commands';
import { EditorState, type TransactionSpec } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { textSteps } from '../src/code/cm-steps.ts';

class Paper {
  state = EditorState.create({ doc: 'int led = 13;\nvoid setup() {}\n', extensions: [history({ newGroupDelay: 0 })] });
  do(spec: TransactionSpec): void {
    this.state = this.state.update(spec).state;
  }
  undo(): void {
    undo({ state: this.state, dispatch: (t) => (this.state = t.state) });
  }
}

describe('steps in a text', () => {
  it('are told in words, the last one first', () => {
    const p = new Paper();
    p.do({ changes: { from: 10, to: 12, insert: '5' }, userEvent: 'input.type' });
    p.do({ changes: { from: 0, to: 0, insert: '// lamp\n' }, userEvent: 'input.paste' });
    p.do({ changes: { from: 8, to: 12 }, userEvent: 'delete.cut' });
    expect(textSteps(p.state).past.map((t) => t.en)).toEqual(['Deleted: int (line 2)', 'Wrote: // lamp (line 1)', '13 became 5 (line 1)']);
    expect(textSteps(p.state).past[2]!.tr).toBe('13 yerine 5 (satır 1)');
  });

  it('name the line that was written, also when it is a new one', () => {
    const p = new Paper();
    p.do({ changes: { from: 13, insert: '\n  // new' }, userEvent: 'input.type' });
    p.do({ changes: { from: 13, insert: '\n' }, userEvent: 'input.type' });
    expect(textSteps(p.state).past.at(-1)!.en).toBe('Wrote: // new (line 2)');
    expect(textSteps(p.state).past[0]!.en).toMatch(/line 1/);
  });

  it('can be done again, the next one first', () => {
    const p = new Paper();
    p.do({ changes: { from: 0, insert: 'a\n' }, userEvent: 'input.paste' });
    p.do({ changes: { from: 0, insert: 'b\n' }, userEvent: 'input.paste' });
    p.undo();
    p.undo();
    const { past, future } = textSteps(p.state);
    expect([past.length, future.map((t) => t.en)]).toEqual([0, ['Wrote: a (line 1)', 'Wrote: b (line 1)']]);
  });

  it('come back with a text that was kept', () => {
    const p = new Paper();
    p.do({ changes: { from: 0, insert: `${'long '.repeat(30)}\n` }, userEvent: 'input.paste' });
    const again = EditorState.fromJSON(p.state.toJSON({ history: historyField }), { extensions: [history()] }, { history: historyField });
    expect(textSteps(again).past[0]!.en).toMatch(/^Wrote: long long .{10,30}… \(line 1\)$/);
  });
});
