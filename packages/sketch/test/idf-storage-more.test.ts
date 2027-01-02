import { describe, expect, it } from 'vitest';
import { ESP32 } from './net-lab.ts';
import { Trial } from './show.ts';

/** Partitions of a project, and what the storage of ESP-IDF says about itself. */

type Files = { name: string; text: string }[];
const run = (body: string, files: Files = [], seconds = 1, heads = ''): string[] =>
  new Trial({ u: ESP32 }, [], `#include <stdio.h>\n#include <string.h>\n#include "nvs_flash.h"\n#include "nvs.h"\n#include "esp_log.h"\n#include "esp_partition.h"\n${heads}void app_main(void) {\n${body}\n}`, undefined, files).run(seconds).text.split(/\r?\n/);
const TABLE: Files = [
  { name: 'partitions.csv', text: '# Name, Type, SubType, Offset, Size\nnvs,data,nvs,0x9000,0x6000,\nphy_init,data,phy,0xf000,0x1000,\nfactory,app,factory,0x10000,1M,\nsecond,data,nvs,,0x6000,\nstorage,data,spiffs,,0xF0000,\n' },
  { name: 'sdkconfig.defaults', text: 'CONFIG_PARTITION_TABLE_CUSTOM=y\nCONFIG_ESPTOOLPY_FLASHSIZE_4MB=y\n' },
];

describe('settings that stay (NVS)', () => {
  it('a second partition keeps its own, and both can be gone through', () => {
    const body = `nvs_flash_init(); printf("%s %s\\n", esp_err_to_name(nvs_flash_init_partition("second")), esp_err_to_name(nvs_flash_init_partition("third")));
nvs_handle_t a, b; nvs_open("pet", NVS_READWRITE, &a); nvs_open_from_partition("second", "pet", NVS_READWRITE, &b);
nvs_set_u8(a, "legs", 4); nvs_set_u8(b, "legs", 2); nvs_set_str(b, "name", "Kiki"); nvs_commit(a); nvs_commit(b);
uint8_t v = 0; nvs_get_u8(a, "legs", &v); printf("%d ", v); nvs_get_u8(b, "legs", &v); printf("%d\\n", v);
nvs_iterator_t it = NULL; esp_err_t r = nvs_entry_find("second", "pet", NVS_TYPE_ANY, &it);
while (r == ESP_OK) { nvs_entry_info_t i; nvs_entry_info(it, &i); printf("%s/%s %d\\n", i.namespace_name, i.key, i.type == NVS_TYPE_STR); r = nvs_entry_next(&it); }
printf("%s\\n", esp_err_to_name(r)); nvs_release_iterator(it);
r = nvs_entry_find(NVS_DEFAULT_PART_NAME, NULL, NVS_TYPE_STR, &it); printf("%s %d\\n", esp_err_to_name(r), it == NULL);`;
    expect(run(body, TABLE)).toEqual(['ESP_OK ESP_ERR_NOT_FOUND', '4 2', 'pet/legs 0', 'pet/name 1', 'ESP_ERR_NVS_NOT_FOUND', 'ESP_ERR_NVS_NOT_FOUND 1']);
  });
});

describe('the table of partitions', () => {
  it('is the one of the project, and only when the settings say so', () => {
    const body = 'const esp_partition_t *p = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_DATA_SPIFFS, NULL); if (p) printf("%s %x %x\\n", p->label, (unsigned)p->address, (unsigned)p->size); else printf("none\\n");';
    expect(run(body, TABLE)).toEqual(['storage 116000 f0000']);
    expect(run(body, TABLE.slice(0, 1))).toEqual(['none']);
  });
  it('one that is larger than the flash of the project is refused', () => {
    expect(() => run('', [TABLE[0]!, { name: 'sdkconfig.defaults', text: 'CONFIG_PARTITION_TABLE_CUSTOM=y\n' }])).toThrow('CONFIG_ESPTOOLPY_FLASHSIZE_4MB=y');
  });
  it('SPIFFS tells how large it is and how much is taken', () => {
    const body = `esp_vfs_spiffs_conf_t c = { .base_path = "/spiffs", .max_files = 5, .format_if_mount_failed = true }; printf("%s\\n", esp_err_to_name(esp_vfs_spiffs_register(&c)));
size_t all = 0, used = 1; esp_spiffs_info(NULL, &all, &used); printf("%d %d\\n", (int)all, (int)used);
FILE *f = fopen("/spiffs/a.txt", "w"); fprintf(f, "pears"); fclose(f); esp_spiffs_info(NULL, &all, &used); printf("%d\\n", used > 0); printf("%s\\n", esp_err_to_name(esp_spiffs_check(NULL)));`;
    const text = run(body, TABLE, 20, '#include "esp_spiffs.h"\n').filter((l) => !/^[IWE] \(/.test(l));
    expect(text[0]).toBe('ESP_OK');
    expect(text[1]).toMatch(/^\d{6} 0$/);
    expect(text.slice(2)).toEqual(['1', 'ESP_OK']);
  });
});

describe('bytes in a part of the flash', () => {
  const RAW: Files = [{ name: 'partitions.csv', text: 'nvs,data,nvs,0x9000,0x6000,\nfactory,app,factory,0x10000,1M,\nnotes,data,,,0x20000,\nown,0x40,0x07,,0x1000,\n' }, TABLE[1]!];
  const FIND = 'const esp_partition_t *p = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_ANY, "notes");\n';
  it('are 0xFF after erasing, and stay over a restart', () => {
    const body = `${FIND}char t[12] = {0}; if (esp_reset_reason() == ESP_RST_SW) { esp_partition_read(p, 5000, t, 5); printf("%s\\n", t); return; }
ESP_ERROR_CHECK(esp_partition_erase_range(p, 4096, p->erase_size)); esp_partition_read(p, 5000, t, 2); printf("%02x%02x\\n", (uint8_t)t[0], (uint8_t)t[1]);
ESP_ERROR_CHECK(esp_partition_write(p, 5000, "pears", 5)); esp_restart();`;
    expect(run(body, RAW, 1, '#include "esp_system.h"\n')).toEqual(['ffff', 'pears']);
  });
  it('writing twice only takes ones away, and a note says so', () => {
    const t = new Trial({ u: ESP32 }, [], `#include <stdio.h>\n#include "esp_partition.h"\nvoid app_main(void) { ${FIND} uint8_t a = 0xF0, b = 0x3C; esp_partition_write(p, 0, &a, 1); esp_partition_write(p, 0, &b, 1); esp_partition_read(p, 0, &a, 1); printf("%02x\\n", a); }`, undefined, RAW).run(0.5);
    expect(t.text).toBe('30');
    expect(t.notes.join()).toContain('esp_partition_erase_range');
  });
  it('the limits are those of the real one', () => {
    const body = `${FIND}char t[4]; printf("%s %s %s %s\\n", esp_err_to_name(esp_partition_read(p, p->size + 1, t, 1)), esp_err_to_name(esp_partition_write(p, p->size - 1, t, 2)), esp_err_to_name(esp_partition_erase_range(p, 0, 10)), esp_err_to_name(esp_partition_erase_range(p, 10, 4096)));`;
    expect(run(body, RAW)).toEqual(['ESP_ERR_INVALID_ARG ESP_ERR_INVALID_SIZE ESP_ERR_INVALID_SIZE ESP_ERR_INVALID_ARG']);
  });
  it('the running program cannot be overwritten', () => {
    expect(() => run('const esp_partition_t *p = esp_partition_find_first(ESP_PARTITION_TYPE_APP, ESP_PARTITION_SUBTYPE_ANY, NULL); esp_partition_erase_range(p, 0, 4096);', RAW)).toThrow('The running program itself');
  });
  it('a walk through all parts, also one with a type of its own', () => {
    const body = 'for (esp_partition_iterator_t i = esp_partition_find(ESP_PARTITION_TYPE_ANY, ESP_PARTITION_SUBTYPE_ANY, NULL); i; i = esp_partition_next(i)) { const esp_partition_t *p = esp_partition_get(i); printf("%s %x %x\\n", p->label, p->type, p->subtype); }';
    expect(run(body, RAW)).toEqual(['nvs 1 2', 'factory 0 0', 'notes 1 6', 'own 40 7']);
  });
});
