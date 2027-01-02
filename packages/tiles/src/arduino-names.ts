import type { TokenAt } from '@coff/sketch';
import type { Body, Node, Use } from './syntax.ts';
import type { Name, Sort, Span } from './types.ts';

const PLAIN = /^(?:bool|boolean|char|byte|word|short|int|long|float|double|size_t|time_t|String|auto|unsigned.*|signed.*|long .*|u?int\d+_t|(?:const )?char ?\*)$/;

/** What an Arduino program gives a name, where it knows it, and every place where a name stands. */
export function arduinoNames(text: string, top: Body, words: readonly TokenAt[]): { names: Name[]; uses: Use[] } {
  const names: Name[] = [];
  const called = new Set<string>();
  const add = (node: Node | undefined, sort: Sort, type: string, reach: Span, takes?: readonly string[], told?: string): void => {
    if (node?.k === 'name') names.push({ name: node.word!, sort, type, from: node.from, to: node.to, reach, ...(takes !== undefined && { takes }), ...(sort !== 'constant' && told?.includes('const') && { fixed: true }) });
  };
  const sortOf = (node: Node, type: Node, told: string | undefined): Sort => (node.k.includes('[]') || (node.k === 'one' && text[node.kids[0]!.to] === '[') ? 'list' : told?.includes('const') ? 'constant' : PLAIN.test(type.word!) ? 'variable' : 'object');
  /** `reach`: where a name goes that is made here. */
  const walk = (node: Node, reach: Span): void => {
    const on = (at: number): Span => ({ from: at, to: reach.to });
    const all = { from: 0, to: text.length };
    const [type, name, ...more] = node.kids;
    switch (node.k) {
      case 'make':
      case 'many':
        break;
      case 'function':
      case 'announce':
        add(name, 'function', type!.word!, reach.from === 0 ? all : reach, more.map((p) => (p.kids[0]?.k === 'type' ? p.kids[0].word! + (text[p.kids[1]?.to ?? 0] === '[' ? '[]' : '') : '')));
        break;
      case 'maker':
      case 'lambda':
        break;
      case 'class':
        add(type, 'type', node.word!, on(node.from));
        break;
      case 'enum':
        add(type, 'type', 'enum', on(node.from));
        for (const entry of node.kids.slice(1)) add(entry.kids[0], 'constant', 'int', on(node.from));
        break;
      case 'define':
        add(type, 'constant', '', on(node.from));
        break;
      case 'hash': {
        const made = /^#\s*define\s+(\w+)\(([^)]*)\)/.exec(text.slice(node.from, node.to));
        const at = made ? node.from + made[0].indexOf(made[1]!, 7) : 0;
        if (made) names.push({ name: made[1]!, sort: 'function', type: '', from: at, to: at + made[1]!.length, reach: on(node.from), takes: made[2] ? made[2].split(',').map(() => '') : [] });
        break;
      }
      case 'call':
        // attachInterrupt(digitalPinToInterrupt(2), pressed, FALLING)
        if (type!.word === 'attachInterrupt' && more[0]?.k === 'name') called.add(more[0].word!);
        break;
    }
    if (node.k.startsWith('make') && node.k !== 'maker') add(name, sortOf(node, type!, node.word), type!.word!, on(node.to), undefined, node.word);
    if (node.k === 'many') for (const one of node.kids.slice(1)) add(one.kids[0], sortOf(one, type!, node.word), type!.word!, on(one.to), undefined, node.word);
    // What stands in the head of a function or of a loop is known in its lines.
    const own = { from: node.from, to: node.body?.to ?? node.to };
    for (const kid of node.kids) {
      if (kid.k === 'param') add(kid.kids[1], text[kid.kids[1]?.to ?? 0] === '[' ? 'list' : kid.kids[0] && !PLAIN.test(kid.kids[0].word!.replace(/&/g, '')) ? 'object' : 'variable', kid.kids[0]?.word ?? '', own);
      walk(kid, node.k === 'for' || node.k === 'lambda' || node.k === 'function' ? own : reach);
    }
    if (node.k === 'each') add(name, PLAIN.test(type!.word!.replace(/&/g, '')) ? 'variable' : 'object', type!.word!, own);
    // Names of a namespace are known with its name in front of them only, but nobody here uses them.
    if (node.body) for (const n of node.body.nodes) walk(n, node.body.style === 'braces' || node.body.style === 'bare' ? { from: node.body.from, to: node.body.to } : reach);
    for (const arm of node.arms ?? []) walk(arm, own);
  };
  for (const node of top.nodes) walk(node, { from: 0, to: text.length });
  for (const n of names) if (n.sort === 'function' && called.has(n.name)) n.sort = 'interrupt';

  const uses: Use[] = [];
  for (const [i, w] of words.entries()) {
    if (w.kind === 'line') {
      // In a #define stand names too, and what comes behind #if.
      if (/^#\s*(?:include|error|warning|pragma)\b/.test(w.text)) continue;
      const bare = w.text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (t) => ' '.repeat(t.length));
      for (const m of bare.matchAll(/(?<![\w$.])[A-Za-z_]\w*/g)) uses.push({ name: m[0], from: w.from + m.index, to: w.from + m.index + m[0].length });
      continue;
    }
    if (w.kind !== 'name') continue;
    const before = words[i - 1];
    if (before?.kind === 'op' && (before.text === '.' || before.text === '->' || before.text === '::') && words[i - 2]?.text !== 'this') continue;
    uses.push({ name: w.text, from: w.from, to: w.to });
  }
  return { names, uses };
}
