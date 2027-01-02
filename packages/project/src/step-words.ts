import type { Text } from '@coff/catalog';
import type { Step } from './lanes.ts';
import { mainOf } from './files.ts';
import { isIdf } from './idf-folder.ts';
import { tellFloor, tellScene } from './floor-words.ts';
import { namesOf } from './list.ts';
import type { Items, Placed, Project, Wire } from './project.ts';

// What a step did, in the words of its list: "Moved: LED". Found by comparing the two ends, so no place in the program has to say it.

const both = (tr: string, en: string): Text => ({ tr, en });
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** "LED", "LED and Resistor", "LED and 3 more". */
function some(names: readonly Text[]): Text {
  const [a, b] = names;
  if (!a) return both('', '');
  if (!b) return a;
  if (names.length === 2) return both(`${a.tr} ve ${b.tr}`, `${a.en} and ${b.en}`);
  return both(`${a.tr} ve ${names.length - 1} parça daha`, `${a.en} and ${names.length - 1} more`);
}

const did = (tr: string, en: string, what: Text): Text => both(`${tr}: ${what.tr}`, `${en}: ${what.en}`);
const wires = (n: number): Text => (n === 1 ? both('kablo', 'wire') : both(`${n} kablo`, `${n} wires`));

/** Names of parts as the lists show them, numbered where there are several of a kind. */
function caller(project: Project, items: Items): (uid: string) => Text {
  const [tr, en] = [namesOf(project, items, 'tr'), namesOf(project, items, 'en')];
  return (uid) => both(tr.get(uid) ?? uid, en.get(uid) ?? uid);
}

/** What was done to the files of one program. */
function programWords(name: Text, a: Placed, b: Placed): Text | undefined {
  if (a.language !== b.language) return b.language === 'python' ? did('MicroPython oldu', 'Now in MicroPython', name) : did('Arduino oldu', 'Now for Arduino', name);
  const [old, now] = [new Map(a.files?.map((f) => [f.name, f.text])), new Map(b.files?.map((f) => [f.name, f.text]))];
  const gone = [...old.keys()].filter((n) => !now.has(n));
  const made = [...now.keys()].filter((n) => !old.has(n));
  const file = (n: string): Text => both(n, n);
  // One that goes while another with the same text comes has a new name.
  if (gone.length && gone.length === made.length && gone.every((n) => made.some((m) => now.get(m) === old.get(n)))) {
    if (gone.length > 1) return both(`Yeri değişti: ${gone.length} dosya`, `Moved: ${gone.length} files`);
    const [from, to] = [gone[0]!, made[0]!];
    return from.split('/').at(-1) === to.split('/').at(-1) ? both(`Dosya taşındı: ${from}, yeni yeri ${to}`, `Moved the file ${from} to ${to}`) : both(`Dosyanın adı değişti: ${from}, yeni adı ${to}`, `Renamed the file ${from} to ${to}`);
  }
  if (made.length) return did('Yeni dosya', 'New file', made.length > 1 ? both(`${made.length} dosya`, `${made.length} files`) : file(made[0]!));
  if (gone.length) return did('Silinen dosya', 'Deleted the file', gone.length > 1 ? both(`${gone.length} dosya`, `${gone.length} files`) : file(gone[0]!));
  const changed = [...now].filter(([n, text]) => old.get(n) !== text).map(([n]) => n);
  if (a.code !== b.code) changed.unshift(mainOf(b.language, isIdf(b.code ?? '', b.files)));
  return changed.length ? did('Değişen dosya', 'Changed the file', changed.length > 1 ? both(`${changed.length} dosya`, `${changed.length} files`) : file(changed[0]!)) : undefined;
}

function wireWords(before: readonly Wire[], after: readonly Wire[]): Text | undefined {
  const old = new Map(before.map((w) => [w.id, w]));
  const now = new Map(after.map((w) => [w.id, w]));
  const made = after.filter((w) => !old.has(w.id)).length;
  const gone = before.filter((w) => !now.has(w.id)).length;
  if (made && !gone) return did('Eklendi', 'Added', wires(made));
  if (gone && !made) return did('Silindi', 'Deleted', wires(gone));
  const changed = after.filter((w) => old.has(w.id) && !same(w, old.get(w.id)));
  const differs = (k: keyof Wire): boolean => changed.some((w) => !same(w[k], old.get(w.id)![k]));
  if (!changed.length) return undefined;
  if (differs('color')) return did('Rengi değişti', 'Changed the colour', wires(changed.length));
  if (differs('from') || differs('to')) return did('Yeri değişti', 'Moved', wires(changed.length));
  return did('Yolu değişti', 'Changed the way', wires(changed.length));
}

/** What a step did, in a few words. */
export function tellStep({ before, after }: Pick<Step, 'before' | 'after'>, items: Items): Text {
  const [was, now] = [caller(before, items), caller(after, items)];
  const old = new Map(before.items.map((p) => [p.uid, p]));
  const there = new Set(after.items.map((p) => p.uid));
  const made = after.items.filter((p) => !old.has(p.uid));
  const gone = before.items.filter((p) => !there.has(p.uid));
  if (made.length && gone.length) return both(`Değişti: ${some(gone.map((p) => was(p.uid))).tr}, yerine ${some(made.map((p) => now(p.uid))).tr}`, `Replaced: ${some(gone.map((p) => was(p.uid))).en} with ${some(made.map((p) => now(p.uid))).en}`);
  if (made.length) return did('Eklendi', 'Added', some(made.map((p) => now(p.uid))));
  if (gone.length) return did('Silindi', 'Deleted', some(gone.map((p) => was(p.uid))));

  const changed = after.items.filter((p) => !same(p, old.get(p.uid)));
  const names = some(changed.map((p) => now(p.uid)));
  const differs = (k: keyof Placed): boolean => changed.some((p) => !same(p[k], old.get(p.uid)![k]));
  if (changed.length) {
    if (differs('item')) return both(`Değişti: ${some(changed.map((p) => was(p.uid))).tr}, yerine ${names.tr}`, `Replaced: ${some(changed.map((p) => was(p.uid))).en} with ${names.en}`);
    if (differs('rot')) return did('Döndürüldü', 'Turned', names);
    if (differs('at')) return did('Taşındı', 'Moved', names);
    if (differs('name')) return did('Adı değişti', 'Renamed', names);
    if (differs('feed')) return did('Beslemesi değişti', 'Changed the supply', names);
    if (differs('stored') || differs('keeps')) return did('Saklananlar değişti', 'Changed what it keeps', names);
    if (differs('code') || differs('files') || differs('language')) return programWords(names, old.get(changed[0]!.uid)!, changed[0]!) ?? did('Program değişti', 'Changed the program', names);
    return did('Ayarı değişti', 'Changed the settings', names);
  }
  const [has, had] = [after.libraries ?? [], before.libraries ?? []];
  if (!same(has, had)) {
    const [come, left] = [has.filter((l) => !had.some((o) => o.name === l.name)), had.filter((l) => !has.some((o) => o.name === l.name))];
    const list = (all: typeof has): Text => both(all.map((l) => l.name).join(', '), all.map((l) => l.name).join(', '));
    return come.length ? did('Eklenen kütüphane', 'Added the library', list(come)) : left.length ? did('Silinen kütüphane', 'Deleted the library', list(left)) : did('Değişen kütüphane', 'Changed the library', list(has.filter((l) => !same(l, had.find((o) => o.name === l.name)))));
  }
  if (before.way !== after.way || (after.wires.length > 1 && after.wires.length === before.wires.length && after.wires.every((w, i) => w.way !== before.wires[i]!.way))) return after.way === 'square' ? both('Kablolar düz çizgiyle döşendi', 'Laid the wires in straight lines') : both('Kablolar sarkık döşendi', 'Laid the wires as curves');
  const laid = wireWords(before.wires, after.wires);
  if (laid) return laid;
  if (before.name !== after.name) return both(`Projenin adı değişti: ${after.name}`, `Renamed the project: ${after.name}`);
  if (!same(before.chips, after.chips)) return both('Kendi çipin değişti', 'Changed a chip of your own');
  if (!same(before.drive, after.drive)) return tellFloor(before.drive, after.drive) ?? both('Robotun ayarı değişti', 'Changed the robot');
  if (!same(before.scene, after.scene)) return tellScene(before.scene, after.scene);
  if (!same(before.scope, after.scope)) return both('Osiloskobun ayarı değişti', 'Changed the oscilloscope');
  return both('Değişiklik', 'A change');
}
