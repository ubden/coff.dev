import type { Lang } from '@coff/catalog';
import { changedChip, CHIP_ROOM, isChipName, withoutChip, type ChipFiles, type Mistake, type Project } from '@coff/project';
import { ownItem } from '@coff/sketch';
import type { Schema } from './schema.ts';
import { tellItem } from './tell.ts';
import { Wrong } from './wrong.ts';

/** What the tool `write_chip` takes. */
export interface ChipWish {
  name: string;
  /** chip.json, as a text or as the object itself. */
  description?: string | object;
  /** chip.c */
  program?: string;
  remove?: boolean;
}

export const CHIP_WISH: Record<string, Schema> = {
  name: { type: 'string', maxLength: 200, description: 'Small letters, digits and "-", such as "light-sensor". The part is then "own/light-sensor".' },
  description: {
    description:
      'chip.json, whole: {"name": "Light sensor", "pins": ["VCC", "GND", "SCL", "SDA"], "controls": [{"id": "lux", "label": "Light", "type": "range", "min": 0, "max": 1000, "step": 1, "start": 200, "unit": "lx"}], "display": {"width": 64, "height": 32}, "look": {"kind": "board", "color": "blue"}, "electric": {"supplyVolts": [3, 5.5], "inputVoltsMax": 5.5}}. "pins" go down the left side and then up the right one, or {"left": [], "right": [], "top": [], "bottom": []}. A GND pin is needed, and without power the chip does nothing. Types of controls: "range", "switch", "choice" with "options"; the program reads them with attr_init and attr_read. "kind": "board" or "dip". Only name and pins have to be there.',
    anyOf: [{ type: 'object' }, { type: 'string' }],
  },
  program: {
    type: 'string',
    description:
      'chip.c, whole: C with #include "wokwi-api.h" and void chip_init(void). pin_init, pin_read, pin_write, pin_mode, pin_watch, pin_dac_write, pin_adc_read, attr_init, attr_read, timer_init, timer_start (microseconds), get_sim_nanos, i2c_init, spi_init, spi_start, uart_init, uart_write, framebuffer_init, buffer_write work as documented for chips of Wokwi. printf writes into the log of the chip, which run_circuit shows.',
  },
  remove: { type: 'boolean', description: 'Takes the chip out of the project, with its parts and their wires' },
};

const list = (mistakes: readonly Pick<Mistake, 'line' | 'text'>[], file: string, lang: Lang): string[] => mistakes.map((m) => `${file}, ${lang === 'tr' ? 'satır' : 'line'} ${m.line}: ${m.text[lang]}`);

/** Puts a chip into a project or changes one there. What is not named stays as it is, and nothing is done when something is wrong. */
export function changeChip(project: Project, { name, description, program, remove }: ChipWish, lang: Lang): { project: Project; told: string[] } {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const old = project.chips && Object.hasOwn(project.chips, name) ? project.chips[name] : undefined;
  if (remove) {
    if (!old) throw new Wrong(t(`projede "${name}" adında bir çip yok`, `the project has no chip "${name}"`));
    return { project: withoutChip(project, name), told: [t(`own/${name} kaldırıldı`, `own/${name} is gone`)] };
  }
  if (typeof name !== 'string' || !isChipName(name)) throw new Wrong(t('çipin adı küçük harf, rakam ve "-" işaretinden oluşur', 'the name of a chip has small letters, digits and "-"'));
  const chip: ChipFiles = {
    ...old,
    description: description === undefined ? (old?.description ?? '') : typeof description === 'string' ? description : `${JSON.stringify(description, null, 2)}\n`,
    program: program ?? old?.program ?? '',
  };
  if (!old && (description === undefined || program === undefined)) throw new Wrong(t('yeni bir çip için hem "description" hem "program" gerekir', 'a new chip needs both "description" and "program"'));
  if (chip.description.length > CHIP_ROOM.description || chip.program.length > CHIP_ROOM.program) throw new Wrong(t('çipin dosyaları çok büyük', 'the files of the chip are too big'));
  if (!old && Object.keys(project.chips ?? {}).length >= CHIP_ROOM.chips) throw new Wrong(t(`bir projede en çok ${CHIP_ROOM.chips} çip olur`, `a project holds ${CHIP_ROOM.chips} chips at most`));
  const { item, mistakes, problem, warnings } = ownItem(name, chip);
  const wrong = [...list(mistakes.filter((m) => !m.note), 'chip.json', lang), ...(problem ? list([problem], 'chip.c', lang) : [])];
  if (wrong.length || !item) throw new Wrong(wrong.join('\n'));
  // A wire cannot stay at a pin that the chip does not have any more.
  const { project: after, off } = old ? changedChip(project, name, chip) : { project: { ...project, chips: { ...project.chips, [name]: chip } }, off: [] };
  const loose = off.map((w) => `${w.from.join('.')} – ${w.to.join('.')}`).join(', ');
  return { project: after, told: [tellItem(item, lang), ...list(mistakes, 'chip.json', lang), ...list(warnings, 'chip.c', lang), ...(loose ? [t(`Pini artık olmadığı için sökülen kablolar: ${loose}`, `Wires that came off because their pin is gone: ${loose}`)] : [])] };
}
