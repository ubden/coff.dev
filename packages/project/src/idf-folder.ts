import { byFileName, kindOf, type ProgramFile } from './files.ts';
import type { Placed } from './project.ts';

/** A program for ESP-IDF as the folder that its tools build: `main/main.c` with the files that tell them how. */

const begins = (text: string, name: string): boolean => new RegExp(`^[ \\t]*(?:extern[ \\t]+"C"[ \\t]*\\{?[ \\t]*)?void[ \\t]+${name}[ \\t]*\\(`, 'm').test(text.replace(/\/\*[\s\S]*?\*\//g, ''));

/** Whether a program begins with app_main() and has no setup(). */
export function isIdf(code: string, files: readonly ProgramFile[] = []): boolean {
  const all = [code, ...files.filter((f) => ['source', 'sketch'].includes(kindOf(f.name))).map((f) => f.text)];
  return all.some((t) => begins(t, 'app_main')) && !all.some((t) => begins(t, 'setup'));
}

/** Whether a board has a program. One for ESP-IDF may have all of it in `main/`. */
export const hasProgram = (placed: Pick<Placed, 'code' | 'files'>): boolean => !!placed.code?.trim() || (!!placed.files && isIdf('', placed.files));

/** The file that is the program of the board here. */
export const MAIN = /^main\/main\.(c|cpp)$/;

/** Headers that are no part of ESP-IDF, and the component that brings them. The calls of some changed with a new version. */
const COMPONENTS: readonly [header: RegExp, name: string, version: string, older?: [RegExp, string]][] = [
  [/led_strip\.h/, 'espressif/led_strip', '^3.0.0', [/\bled_pixel_format\b/, '^2.5.5']],
  [/(?:iot_button|button_gpio)\.h/, 'espressif/button', '^4.1.0', [/\bBUTTON_TYPE_GPIO\b/, '^3.5.0']],
  [/iot_knob\.h/, 'espressif/knob', '^1.0.0'],
  [/iot_servo\.h/, 'espressif/servo', '^1.0.0', [/\biot_servo_init\b/, '^0.1.0']],
  [/esp_lcd_ili9341\.h/, 'espressif/esp_lcd_ili9341', '^2.0.0'],
  [/esp_lcd_gc9a01\.h/, 'espressif/esp_lcd_gc9a01', '^2.0.0'],
  [/esp_lcd_sh1107\.h/, 'espressif/esp_lcd_sh1107', '^1.0.0'],
  [/mdns\.h/, 'espressif/mdns', '^1.0.0'],
  [/esp_littlefs\.h/, 'joltwallet/littlefs', '^1.0.0'],
  [/onewire_(?:bus|device|types|cmd|crc)\.h/, 'espressif/onewire_bus', '^1.1.0'],
  [/ds18b20\.h/, 'espressif/ds18b20', '^0.4.0'],
];

/** A source beside the program belongs to the component called main too. */
const placeOf = (name: string): string => (['source', 'header'].includes(kindOf(name)) && !name.includes('/') ? `main/${name}` : name);

/** Where the program itself stands in such a folder. */
export function idfMain(code: string, files: readonly ProgramFile[] = []): string {
  const taken = new Set(files.map((f) => placeOf(f.name)));
  let main = `main/main.${/\bextern\s+"C"/.test(code) ? 'cpp' : 'c'}`;
  while (taken.has(main)) main = main.replace('/', '/app_');
  return main;
}

/** All files of such a folder. What the person brought stays as it is, only what is missing is written. */
export function idfFiles(name: string, code: string, files: readonly ProgramFile[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of files) out.set(placeOf(f.name), f.text);
  if (code.trim()) out.set(idfMain(code, files), code);
  const add = (file: string, text: string): void => void (out.has(file) || out.set(file, text));
  add('CMakeLists.txt', `cmake_minimum_required(VERSION 3.16)\ninclude($ENV{IDF_PATH}/tools/cmake/project.cmake)\nproject(${name})\n`);
  add('main/CMakeLists.txt', 'idf_component_register(SRC_DIRS "." INCLUDE_DIRS ".")\n');
  const all = [...out].filter(([f]) => ['source', 'header'].includes(kindOf(f))).map(([, text]) => text).join('\n');
  const has = (header: RegExp): boolean => new RegExp(`^[ \\t]*#[ \\t]*include[ \\t]*[<"]${header.source}[>"]`, 'm').test(all);
  const needs = COMPONENTS.filter(([header]) => has(header)).filter(([, of]) => !files.some((f) => f.name.startsWith(`components/${of.split('/')[1]}/`)));
  // The helper of the official examples comes with ESP-IDF itself, in a folder that no project sees on its own.
  const helper = has(/protocol_examples_common\.h/) && !files.some((f) => f.name.startsWith('components/protocol_examples_common/')) ? '  protocol_examples_common:\n    path: ${IDF_PATH}/examples/common_components/protocol_examples_common\n' : '';
  if (needs.length || helper) add('main/idf_component.yml', `dependencies:\n${needs.map(([, of, version, older]) => `  ${of}: "${older?.[0].test(all) ? older[1] : version}"\n`).join('')}${helper}`);
  return out;
}

/** The program in such a folder. Undefined when there is none. What was only written for the tools, and would be written again, does not belong to it. */
export function readIdf(name: string, all: readonly ProgramFile[]): { code: string; files: ProgramFile[] } | undefined {
  if (!isIdf('', all)) return undefined;
  const main = all.find((f) => MAIN.test(f.name));
  const code = main?.text ?? '';
  const rest = all.filter((f) => f !== main);
  const ours = idfFiles(name, code, rest.filter((f) => !/(^|\/)(CMakeLists\.txt|idf_component\.yml)$/.test(f.name)));
  return { code, files: rest.filter((f) => ours.get(f.name) !== f.text || !/(^|\/)(CMakeLists\.txt|idf_component\.yml)$/.test(f.name)).sort(byFileName) };
}
