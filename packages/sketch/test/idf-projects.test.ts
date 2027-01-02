import { describe, expect, it } from 'vitest';
import type { Item } from '@coff/catalog';
import { build as desk } from '../../project/test/desk.ts';
import { ABSENT } from '../src/idf/absent.ts';
import { ABSENT_MORE } from '../src/idf/absent-more.ts';
import { IDF } from '../src/idf/index.ts';
import { REFUSED } from '../src/idf/refused.ts';
import { build } from '../src/index.ts';
import { ESP32 } from './net-lab.ts';
import { Trial } from './show.ts';

/** What stands beside the program in a project of ESP-IDF: settings, lists of files, pages that go into the program. */

const C6 = 'espressif/esp32-c6-devkitc-1';
type Files = { name: string; text: string }[];
const board = (id: string): Item => desk({ u: id }, []).items.get(id)!;
const run = (source: string, files: Files = [], on = ESP32): string[] => new Trial({ u: on }, [], source, undefined, files).run(0.3).text.split(/\r?\n/);
const numbers = (names: string, files: Files = [], on = ESP32): string[] => run(`#include <stdio.h>\n#include "sdkconfig.h"\nvoid app_main(void) { ${names.split(' ').map((n) => `printf("%d\\n", (int)${n});`).join(' ')} }`, files, on);

describe('settings', () => {
  it('has those of a fresh project, for the chip on the desk', () => {
    expect(numbers('CONFIG_FREERTOS_HZ CONFIG_LOG_DEFAULT_LEVEL CONFIG_FREERTOS_NUMBER_OF_CORES CONFIG_IDF_TARGET_ESP32')).toEqual(['100', '3', '2', '1']);
    expect(numbers('CONFIG_FREERTOS_NUMBER_OF_CORES CONFIG_FREERTOS_UNICORE CONFIG_XTAL_FREQ', [], C6)).toEqual(['1', '1', '40']);
  });

  const KCONFIG = `menu "Lamp"
    choice LAMP_KIND
        prompt "What shines"
        default LAMP_STRIP if IDF_TARGET_ESP32C6
        default LAMP_LED
        config LAMP_LED
            bool "One light"
        config LAMP_STRIP
            bool "A strip"
            select LAMP_HAS_COLORS
    endchoice
    config LAMP_HAS_COLORS
        bool
        default n
    config LAMP_COUNT
        int "How many lights"
        depends on LAMP_STRIP
        default 8
    config LAMP_PIN
        int "Pin"
        range 0 48
        default 18 if IDF_TARGET_ESP32C6
        default 0
    config LAMP_NAME
        string "Name"
        default "desk"
endmenu
`;
  const LAMP = `#include <stdio.h>
void app_main(void) {
#ifdef CONFIG_LAMP_LED
  printf("light ");
#endif
#if CONFIG_LAMP_STRIP
  printf("strip of %d ", CONFIG_LAMP_COUNT);
#endif
#ifdef CONFIG_LAMP_HAS_COLORS
  printf("colors ");
#endif
  printf("%d %s\\n", CONFIG_LAMP_PIN, CONFIG_LAMP_NAME);
}`;
  const kconfig = { name: 'main/Kconfig.projbuild', text: KCONFIG };
  it('reads what the project offers in Kconfig, with choices, conditions and a 0', () => {
    expect(run(LAMP, [kconfig])).toEqual(['light 0 desk']);
    expect(run(LAMP, [kconfig], C6)).toEqual(['strip of 8 colors 18 desk']);
  });
  it('a switch brings those that it selects, wherever they stand', () => {
    const text = 'config B_LATE\n  bool\n  default n\nconfig A_FIRST\n  bool "a"\n  select B_LATE\n  select C_MORE if !IDF_TARGET_ESP32\n  select D_MORE if IDF_TARGET_ESP32\nconfig C_MORE\n  bool\nconfig D_MORE\n  bool\n';
    const show = `#include <stdio.h>\nvoid app_main(void) {\n${['B_LATE', 'C_MORE', 'D_MORE'].map((n) => `#ifdef CONFIG_${n}\n  printf("${n} ");\n#endif`).join('\n')}\n  printf(".\\n");\n}`;
    expect(run(show, [{ name: 'main/Kconfig.projbuild', text }])).toEqual(['.']);
    expect(run(show, [{ name: 'main/Kconfig.projbuild', text }, { name: 'sdkconfig.defaults', text: 'CONFIG_A_FIRST=y\n' }])).toEqual(['B_LATE D_MORE .']);
  });
  it('what somebody chose comes before that', () => {
    expect(run(LAMP, [kconfig, { name: 'sdkconfig.defaults', text: 'CONFIG_LAMP_STRIP=y\nCONFIG_LAMP_COUNT=3\nCONFIG_LAMP_NAME="hall"\n' }])).toEqual(['strip of 3 colors 0 hall']);
    expect(numbers('CONFIG_FREERTOS_HZ CONFIG_LOG_DEFAULT_LEVEL', [{ name: 'sdkconfig.defaults', text: 'CONFIG_FREERTOS_HZ=1000\nCONFIG_LOG_DEFAULT_LEVEL_WARN=y\n# CONFIG_LOG_DEFAULT_LEVEL_INFO is not set\n' }])).toEqual(['1000', '2']);
  });
});

describe('files that go into the program', () => {
  const PAGE = { name: 'main/page.html', text: '<p>şu</p>' };
  const SHOW = '#include <stdio.h>\nextern const char page_start[] asm("_binary_page_html_start");\nextern const char page_end[] asm("_binary_page_html_end");\nvoid app_main(void) { printf("%d %s\\n", (int)(page_end - page_start), page_start); }';
  const cmake = (how: string) => ({ name: 'main/CMakeLists.txt', text: `idf_component_register(SRCS "main.c" INCLUDE_DIRS "." ${how})\n` });
  it('a page with a zero behind it, and without one', () => {
    const text = (files: Files) => new Trial({ u: ESP32 }, [], SHOW, undefined, files).run(0.2).text;
    expect(text([PAGE, cmake('EMBED_TXTFILES "page.html"')])).toBe('11 <p>şu</p>');
    expect(text([PAGE, cmake('EMBED_FILES page.html')]).split(' ')[0]).toBe('10');
  });
  it('says when the page is missing, or not in the list of the project', () => {
    const built = (files: Files) => build(SHOW, board(ESP32), undefined, { files });
    expect(built([]).problem?.text.en).toContain('No file of the project');
    expect(built([PAGE, cmake('')]).program!.warnings.map((w) => w.text.en).join()).toContain('EMBED_TXTFILES "page.html"');
  });
});

describe('headers', () => {
  const all = Object.keys(IDF).filter((h) => h.endsWith('.h'));
  const refused = { ...ABSENT, ...ABSENT_MORE, ...REFUSED };
  it('are supported or refused, never both', () => {
    expect(Object.keys(refused).filter((h) => IDF[h] !== refused[h])).toEqual([]);
  });
  it('each one stands alone at the top of a program', () => {
    const item = board(ESP32);
    const broken = all.filter((h) => !(h in refused)).flatMap((h) => {
      const text = build(`#include "${h}"\nvoid app_main(void) {}`, item).problem?.text.en;
      // Some parts are only in other chips or not here yet, and say so.
      return text && !/^The ESP32 has no |chip|is a part of ESP-IDF that is not here yet/.test(text) ? [`${h}: ${text}`] : [];
    });
    expect(broken).toEqual([]);
  }, 120_000);
});
