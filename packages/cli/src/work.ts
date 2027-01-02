import type { Lang } from '@coff/catalog';
import { work as workOut, Wrong, type Done, type Opened, type Work as Task } from '@coff/assistant';
import type { Picture } from '@coff/project';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { differs, fromPng, toPng } from './png.ts';

/** Percent of the dots of a picture that may differ from the one on the disk. */
const ALIKE = 0.5;

export interface Work extends Omit<Task, 'looks' | 'records'> {
  /** File for a recording of the measured pins. */
  vcd?: string | undefined;
  /** Folder of the pictures that steps name, and whether to write them anew. */
  folder?: string;
  update?: boolean | undefined;
}

/** Lets a circuit work and tells what happened. Pictures and recordings are files here. */
export function work(opened: Opened, { vcd, folder = '.', update, ...task }: Work): Done {
  const { lang, measure } = task;
  if (vcd !== undefined && !measure?.length) throw new Wrong(lang === 'tr' ? 'kayıt için en az bir pin adı gerekiyor' : 'a recording needs the name of a pin at least');
  const done = workOut(opened, { ...task, records: vcd !== undefined, looks: (picture, file) => compare(picture, resolve(folder, file), !!update, lang) });
  if (vcd !== undefined) {
    mkdirSync(dirname(resolve(vcd)), { recursive: true });
    writeFileSync(vcd, done.vcd());
  }
  return done;
}

/** The picture on a display next to the one it should be, and what is wrong with it. The first time, or with `update`, it is written instead. */
function compare(picture: Picture | undefined, file: string, update: boolean, lang: Lang): string | undefined {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  if (!picture) return t('bir şey göstermiyor', 'shows nothing');
  if (update) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, toPng(picture));
    return undefined;
  }
  if (!existsSync(file)) return t(`${file} yok. "--update" onu yazar`, `there is no ${file}. "--update" writes it`);
  const wanted = fromPng(readFileSync(file));
  if (!wanted) return t(`${file} okunamıyor. 8 bitlik, renkli bir PNG olmalı`, `cannot read ${file}. It has to be a PNG with 8 bits for each color`);
  const share = differs(picture, wanted);
  if (share === undefined) return t(`${picture.width}×${picture.height} nokta gösteriyor, ${file} ise ${wanted.width}×${wanted.height}`, `shows ${picture.width}×${picture.height} dots, ${file} has ${wanted.width}×${wanted.height}`);
  const percent = Number(share.toPrecision(2));
  return share > ALIKE ? t(`noktaların yüzde ${percent} kadarı ${file} dosyasından farklı`, `${percent}% of the dots differ from ${file}`) : undefined;
}
