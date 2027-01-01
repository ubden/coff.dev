import type { Lang } from '@coff/catalog';
import { languageOf, nameOf, namesOf, settingsOf, type End, type Items, type Placed, type Project, type Wire } from '@coff/project';

/** A line of a program: it stays, it goes or it is new. */
export type CodeLine = [sign: ' ' | '-' | '+', words: string];

/** What would change on the desk, in words. */
export interface Changes {
  lines: { sign: '+' | '-' | '~'; words: string }[];
  programs: { name: string; lines: CodeLine[] }[];
}

/** Lines that are compared one with another. Beyond that the whole middle counts as new. */
const MOST = 600;

/** The lines that two programs differ in. Of what stays, only the line before and the one after a change are kept. */
export function codeDiff(before: string, after: string): CodeLine[] {
  const cut = (code: string) => (code.trim() ? code.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n') : []);
  const [a, b] = [cut(before), cut(after)];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const [x, y] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  const middle: CodeLine[] = [];
  if (x.length > MOST || y.length > MOST) middle.push(...x.map((l): CodeLine => ['-', l]), ...y.map((l): CodeLine => ['+', l]));
  else {
    // long[i][j]: how many lines x from i and y from j have in common.
    const long = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) long[i]![j] = x[i] === y[j] ? long[i + 1]![j + 1]! + 1 : Math.max(long[i + 1]![j]!, long[i]![j + 1]!);
    let [i, j] = [0, 0];
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        middle.push([' ', x[i++]!]);
        j++;
      } else if (i < x.length && (j >= y.length || long[i + 1]![j]! >= long[i]![j + 1]!)) middle.push(['-', x[i++]!]);
      else middle.push(['+', y[j++]!]);
    }
  }
  const all: CodeLine[] = [...(start ? [[' ', a[start - 1]!] as CodeLine] : []), ...middle, ...(end ? [[' ', a.at(-end)!] as CodeLine] : [])];
  const near = (i: number) => all[i]?.[0] === '+' || all[i]?.[0] === '-';
  return middle.length ? all.filter(([sign], i) => sign !== ' ' || near(i - 1) || near(i + 1)) : [];
}

const same = (a: End, b: End) => a[0] === b[0] && a[1] === b[1];
const joins = (project: Project, w: Wire) => project.wires.some((x) => (same(x.from, w.from) && same(x.to, w.to)) || (same(x.from, w.to) && same(x.to, w.from)));

/** Says what a change would do, before it is done. */
export function changesOf(before: Project, after: Project, items: Items, lang: Lang): Changes {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const lines: Changes['lines'] = [];
  const programs: Changes['programs'] = [];
  const [old, now] = [new Map(before.items.map((p) => [p.uid, p])), new Map(after.items.map((p) => [p.uid, p]))];
  const names = new Map([...namesOf(before, items, lang), ...namesOf(after, items, lang)]);
  const plain = (p: Placed) => {
    const item = items.get(p.item);
    return item ? nameOf(p, item)[lang] : p.item;
  };
  const all = [...new Map([...old, ...now]).values()];
  /** Without its value while there is only one of its kind. */
  const name = (p: Placed): string => (all.filter((q) => plain(q) === plain(p)).length === 1 ? plain(p) : (names.get(p.uid) ?? plain(p)));
  const end = ([uid, pin]: End): string => {
    const p = now.get(uid) ?? old.get(uid);
    if (!p) return pin;
    return `${name(p)} (${pin})`;
  };

  for (const p of before.items) if (!now.has(p.uid)) lines.push({ sign: '-', words: `${t('Kaldırılacak', 'Take away')}: ${names.get(p.uid) ?? plain(p)}` });
  for (const p of after.items) {
    const was = old.get(p.uid);
    const item = items.get(p.item);
    if (!was) lines.push({ sign: '+', words: `${t('Konacak', 'Add')}: ${names.get(p.uid) ?? plain(p)}` });
    else {
      const [from, to] = item ? [settingsOf(item, was.props, lang).join(', '), settingsOf(item, p.props, lang).join(', ')] : ['', ''];
      if (from !== to) lines.push({ sign: '~', words: t(`${plain(p)}: ${from} yerine ${to}`, `${plain(p)}: ${to} instead of ${from}`) });
      if (was.name !== p.name && p.name) lines.push({ sign: '~', words: t(`Yeni adı: ${p.name}`, `New name: ${p.name}`) });
      if (was.at.join() !== p.at.join() || was.rot !== p.rot) lines.push({ sign: '~', words: t(`Yeri değişecek: ${name(p)}`, `Moves: ${name(p)}`) });
    }
    if (was && languageOf(item, was.language) !== languageOf(item, p.language)) lines.push({ sign: '~', words: t(`${name(p)}: programın dili ${p.language === 'python' ? 'MicroPython' : 'Arduino'} olacak`, `${name(p)}: the program will be in ${p.language === 'python' ? 'MicroPython' : 'Arduino C++'}`) });
    const code = codeDiff(was?.code ?? '', p.code ?? '');
    if (code.length) programs.push({ name: name(p), lines: code });
    for (const f of was?.files ?? []) if (!p.files?.some((n) => n.name === f.name)) lines.push({ sign: '-', words: `${t('Silinecek dosya', 'File taken away')}: ${f.name} (${name(p)})` });
    for (const f of p.files ?? []) {
      const old = was?.files?.find((o) => o.name === f.name);
      if (!old) lines.push({ sign: '+', words: `${t('Yeni dosya', 'New file')}: ${f.name} (${name(p)})` });
      const text = codeDiff(old?.text ?? '', f.text);
      if (text.length) programs.push({ name: `${name(p)}, ${f.name}`, lines: text });
    }
  }
  // Wires of a part that goes away go with it.
  for (const w of before.wires) if (now.has(w.from[0]) && now.has(w.to[0]) && !joins(after, w)) lines.push({ sign: '-', words: `${t('Sökülecek kablo', 'Wire taken away')}: ${end(w.from)} – ${end(w.to)}` });
  for (const w of after.wires) if (!joins(before, w)) lines.push({ sign: '+', words: `${t('Yeni kablo', 'New wire')}: ${end(w.from)} – ${end(w.to)}` });
  if (before.name !== after.name && after.name) lines.push({ sign: '~', words: t(`Devrenin adı "${after.name}" olacak`, `The circuit will be named "${after.name}"`) });
  return { lines, programs };
}
