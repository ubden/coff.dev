import { expect, test } from 'vitest';
import { load } from '../../project/test/desk.ts';
import { flashOf, keepStored, storedIn } from '../src/devices/store-files.ts';
import { build } from '../src/index.ts';
import { Lab } from './net-lab.ts';
import { Trial } from './show.ts';

const ESP = 'espressif/esp32-devkitc-v4';
const S3 = 'sparkfun/thing-plus-esp32-s3';
const CAM = 'ai-thinker/esp32-cam';
const CARD = 'generic/microsd-module';
const WIRES = ['u:5V s:VCC', 'u:GND1 s:GND', 'u:GPIO18 s:SCK', 'u:GPIO23 s:MOSI', 'u:GPIO19 s:MISO', 'u:GPIO5 s:CS'];

/** A project with room for files in its flash. */
const area = (kind: string, settings = ''): { name: string; text: string }[] => [
  { name: 'partitions.csv', text: `# Name, Type, SubType, Offset, Size\nnvs, data, nvs, 0x9000, 0x6000,\nphy_init, data, phy, 0xf000, 0x1000,\nfactory, app, factory, 0x10000, 1M,\nstorage, data, ${kind}, , 0xF0000,\n` },
  { name: 'sdkconfig.defaults', text: `CONFIG_PARTITION_TABLE_CUSTOM=y\n${settings}` },
];
const HEAD = '#include <stdio.h>\n#include <string.h>\n#include <errno.h>\n#include <unistd.h>\n#include <fcntl.h>\n#include <sys/stat.h>\n#include <dirent.h>\n#include "freertos/FreeRTOS.h"\n#include "freertos/task.h"\n#include "esp_err.h"\n#include "esp_log.h"\n#include "esp_system.h"\n';
const LITTLE = `${HEAD}#include "esp_littlefs.h"
static void open_files(void) {
  esp_vfs_littlefs_conf_t conf = { .base_path = "/littlefs", .partition_label = "storage", .format_if_mount_failed = true, .dont_mount = false };
  ESP_ERROR_CHECK(esp_vfs_littlefs_register(&conf));
}
`;
const little = (body: string): string => `${LITTLE}void app_main(void) {\n  open_files();\n${body}\n}`;
const flash = (t: Trial) => flashOf({ net: t.rig.net, uid: 'u' });
/** The lines of a program, without those that the system writes. */
const said = (t: Trial): string[] => t.text.split('\n').map((l) => l.trim()).filter((l) => !/^[EWI] \(\d+\) (esp_littlefs|vfs_fat\w*|SPIFFS|sdmmc_common): /.test(l));
const run = (source: string, files = area('littlefs'), seconds = 2): Trial => new Trial({ u: ESP }, [], source, undefined, files).run(seconds);

test('SPIFFS: prepared the first time, a file that is written, renamed and read', () => {
  const source = `${HEAD}#include "esp_spiffs.h"
static const char *TAG = "store";
void app_main(void) {
  esp_vfs_spiffs_conf_t conf = { .base_path = "/spiffs", .partition_label = NULL, .max_files = 5, .format_if_mount_failed = true };
  esp_err_t ret = esp_vfs_spiffs_register(&conf);
  if (ret != ESP_OK) { ESP_LOGE(TAG, "Failed (%s)", esp_err_to_name(ret)); return; }
  size_t total = 0, used = 0;
  ret = esp_spiffs_info(conf.partition_label, &total, &used);
  printf("total %d used %d\\n", total, used);
  printf("again %s\\n", esp_err_to_name(esp_vfs_spiffs_register(&conf)));
  FILE *f = fopen("/spiffs/hello.txt", "w");
  if (f == NULL) return;
  fprintf(f, "Warm in here: %d.%d\\n", 23, 5);
  fclose(f);
  struct stat st;
  if (stat("/spiffs/foo.txt", &st) == 0) unlink("/spiffs/foo.txt");
  if (rename("/spiffs/hello.txt", "/spiffs/foo.txt") != 0) return;
  f = fopen("/spiffs/foo.txt", "r");
  char line[64];
  fgets(line, sizeof(line), f);
  fclose(f);
  char *pos = strchr(line, '\\n');
  if (pos) *pos = '\\0';
  printf("read '%s'\\n", line);
  if (mkdir("/spiffs/log", 0775) != 0) printf("mkdir: %s\\n", strerror(errno));
  f = fopen("/spiffs/log/a.txt", "w");
  fclose(f);
  DIR *dir = opendir("/spiffs");
  struct dirent *e;
  while ((e = readdir(dir)) != NULL) printf("%s\\n", e->d_name);
  closedir(dir);
  f = fopen("/spiffs/a-name-that-is-much-too-long-for-it.txt", "w");
  printf("long %d\\n", f != NULL);
  esp_vfs_spiffs_unregister(conf.partition_label);
  printf("mounted %d\\n", esp_spiffs_mounted(NULL));
}`;
  const t = run(source, area('spiffs'), 14);
  expect(t.text).toMatch(/^W \(\d+\) SPIFFS: mount failed, -10025\. formatting\.\.\./);
  // The room in 960 KB is the one that the real driver tells.
  expect(said(t)).toEqual(['total 896321 used 0', 'again ESP_ERR_INVALID_STATE', "read 'Warm in here: 23.5'", 'mkdir: Not supported', 'foo.txt', 'log/a.txt', 'long 0', 'mounted 0']);
  expect(t.notes.join('\n')).toMatch(/SPIFFS knows no folders[\s\S]*too long/);
  expect(t.notes.join('\n')).toContain('takes about 12 seconds on a real board too');
});

test('a project without room for files says which lines it needs', () => {
  const spiffs = `${HEAD}#include "esp_spiffs.h"\nvoid app_main(void) { esp_vfs_spiffs_conf_t c = { .base_path = "/spiffs", .max_files = 5 }; printf("%s\\n", esp_err_to_name(esp_vfs_spiffs_register(&c))); }`;
  const none = run(spiffs, [], 0.2);
  expect(none.text).toContain('SPIFFS: spiffs partition could not be found');
  expect(said(none)).toEqual(['ESP_ERR_NOT_FOUND']);
  expect(none.notes[0]).toContain('"storage, data, spiffs, , 0xF0000,"');
  expect(none.notes[0]).toContain('CONFIG_PARTITION_TABLE_CUSTOM=y');
  // The list is there, but nobody told the build to take it.
  expect(run(spiffs, area('spiffs').slice(0, 1), 0.2).notes[0]).toContain('its settings do not use it');
  expect(run(spiffs, area('littlefs'), 0.2).notes[0]).toContain('Add the line storage, data, spiffs, , 0xF0000, to partitions.csv');
  // Not prepared, and the program does not want it to be.
  const empty = run(spiffs, area('spiffs'), 0.2);
  expect(said(empty)).toEqual(['ESP_FAIL']);
  expect(empty.notes[0]).toContain('.format_if_mount_failed = true');
  const wrong = (files: { name: string; text: string }[]): string | undefined => build(spiffs, load(ESP), undefined, { files }).problem?.text.en;
  expect(wrong(area('spiffs').slice(1))).toContain('the project has no such file');
  const big = area('spiffs').map((f) => ({ ...f, text: f.text.replace('0xF0000', '2M') }));
  expect(wrong(big)).toContain('Write CONFIG_ESPTOOLPY_FLASHSIZE_4MB=y into sdkconfig.defaults.');
  expect(wrong([big[0]!, { ...big[1]!, text: `${big[1]!.text}CONFIG_ESPTOOLPY_FLASHSIZE_4MB=y\n` }])).toBeUndefined();
});

test('LittleFS: a number that grows with each start, in a folder', () => {
  const t = run(little(`
  if (mkdir("/littlefs/log", 0775) != 0) printf("mkdir: %s\\n", strerror(errno));
  int starts = 0;
  FILE *f = fopen("/littlefs/log/starts.txt", "r+");
  if (f) { fscanf(f, "%d", &starts); rewind(f); } else f = fopen("/littlefs/log/starts.txt", "w");
  fprintf(f, "%d\\n", ++starts);
  fclose(f);
  printf("starts %d\\n", starts);
  FILE *left = fopen("/littlefs/left.txt", "w");
  fprintf(left, "never closed");
  if (starts < 3) { vTaskDelay(pdMS_TO_TICKS(100)); esp_restart(); }
  struct stat st;
  stat("/littlefs/left.txt", &st);
  printf("left %ld\\n", (long)st.st_size);`));
  expect(said(t)).toEqual(['starts 1', 'mkdir: File exists', 'starts 2', 'mkdir: File exists', 'starts 3', 'left 0']);
  expect(t.text.match(/formatting/g)).toHaveLength(1);
  expect(t.notes).toEqual(['/littlefs/left.txt was not closed before the board started again, so what was written last is lost. Write fclose(f); after writing.']);
  // The window of the board and the project see the same files.
  expect(flash(t).disk!.list().map((f) => f.path)).toEqual(['/log/starts.txt', '/left.txt']);
  expect(new TextDecoder().decode(flash(t).disk!.read('/log/starts.txt'))).toBe('3\n');
  const later = new Trial({ u: ESP }, [], little(''), undefined, area('littlefs'));
  keepStored(t.rig, later.rig);
  later.run(0.2);
  expect(flash(later).disk!.list()).toHaveLength(2);
  expect(later.text).not.toContain('formatting');
});

test('reading and writing as in C', () => {
  const t = run(little(`
  FILE *f = fopen("/littlefs/a.txt", "w+");
  fputs("one 1\\ntwo 2\\nthree 3", f);
  printf("%ld", ftell(f));
  rewind(f);
  char line[6];
  while (fgets(line, sizeof line, f)) printf("[%s]", line);
  printf(" %d %d\\n", feof(f) != 0, fgetc(f));
  fseek(f, 4, SEEK_SET);
  int c = fgetc(f);
  ungetc('7', f);
  char word[8]; int n;
  printf("%c %d ", c, fscanf(f, "%d", &n));
  printf("%d ", n);
  while (fscanf(f, "%7s %d", word, &n) == 2) printf("%s=%d ", word, n);
  printf("%d\\n", feof(f) != 0);
  fclose(f);
  f = fopen("/littlefs/a.txt", "a");
  fputc('!', f);
  printf("%d ", fgetc(f));
  printf("%d\\n", ferror(f) != 0);
  fclose(f);
  typedef struct { uint16_t id; float value; } row_t;
  row_t rows[3] = { { 1, 1.5f }, { 2, -2.25f }, { 3, 1000 } };
  f = fopen("/littlefs/rows.bin", "wb");
  printf("%d ", (int)fwrite(rows, sizeof(row_t), 3, f));
  fclose(f);
  f = fopen("/littlefs/rows.bin", "rb");
  fseek(f, 0, SEEK_END);
  long size = ftell(f);
  fseek(f, sizeof(row_t), SEEK_SET);
  row_t back[2];
  printf("%ld %d %d %.2f ", size, (int)fread(back, sizeof(row_t), 2, f), back[0].id, back[0].value);
  printf("%d\\n", (int)fread(back, sizeof(row_t), 2, f));
  fclose(f);
  f = fopen("/littlefs/none.txt", "r");
  if (f == NULL) printf("%d %s\\n", errno, strerror(errno));
  int fd = open("/littlefs/log.bin", O_RDWR | O_CREAT | O_TRUNC, 0666);
  printf("%d ", write(fd, "hello", 5));
  printf("%d ", (int)lseek(fd, 8, SEEK_SET));
  write(fd, "x", 1);
  struct stat st;
  fstat(fd, &st);
  printf("%ld ", (long)st.st_size);
  lseek(fd, 3, SEEK_SET);
  char part[9] = { 0 };
  printf("%d %s %d\\n", read(fd, part, 8), part, part[3]);
  close(fd);
  printf("%d %s\\n", close(fd), strerror(errno));`));
  expect(said(t)).toEqual(['19[one 1][', '][two 2][', '][three][ 3] 1 -1', '1 1 7 two=2 three=3 1', '-1 1', '3 24 2 2 -2.25 0', '2 No such file or directory', '5 8 9 6 lo 0', '-1 Bad file number']);
  expect(t.notes.join(' ')).toContain('was opened only for writing');
});

test('folders, and what each place says when something does not work', () => {
  const t = run(little(`
  printf("%d ", mkdir("/littlefs/a", 0775));
  FILE *f = fopen("/littlefs/a/b.txt", "w"); fputs("hi", f);
  printf("%d %s / ", unlink("/littlefs/a/b.txt"), strerror(errno));
  fclose(f);
  printf("%d %s / ", rmdir("/littlefs/a"), strerror(errno));
  printf("%d %s / ", unlink("/littlefs/a"), strerror(errno));
  printf("%d %s\\n", rmdir("/littlefs/a/b.txt"), strerror(errno));
  f = fopen("/littlefs/new.txt", "w"); fputs("new", f); fclose(f);
  printf("%d ", rename("/littlefs/new.txt", "/littlefs/a/b.txt"));
  struct stat st;
  stat("/littlefs/a/b.txt", &st);
  printf("%ld %d ", (long)st.st_size, access("/littlefs/new.txt", F_OK));
  stat("/littlefs/a", &st);
  printf("%d %d\\n", S_ISDIR(st.st_mode), S_ISREG(st.st_mode));
  DIR *d = opendir("/littlefs/a"); struct dirent *e;
  while ((e = readdir(d))) printf("%s %d\\n", e->d_name, e->d_type == DT_REG);
  closedir(d);
  printf("%d\\n", opendir("/littlefs/none") == NULL);
  if (!fopen("/littlefs/x/y.txt", "w")) perror("y");
  if (!fopen("/littlefs/NEW/../a", "q")) perror("q");
  if (!fopen("/sdcard/a.txt", "r")) perror("sd");`));
  expect(t.text).toContain('esp_littlefs: Failed to unlink path "/a/b.txt". Has open FD.');
  expect(said(t).slice(1)).toEqual(['-1 Device or resource busy / -1 Directory not empty / -1 Is a directory / -1 Not a directory', '0 3 -1 1 0', 'b.txt 1', '1', 'y: No such file or directory', 'q: Invalid argument', 'sd: No such file or directory']);
  const notes = t.notes.join('\n');
  expect(notes).toContain('There is no folder /littlefs/x. Write mkdir("/littlefs/x", 0775); first.');
  expect(notes).toContain('There is no place for files at "/sdcard/a.txt". These are the paths that there are: "/littlefs".');
  expect(notes).toContain('"r" reads, "w" writes an empty file');
});

const card = (body: string, { cs = 5, bus = true } = {}): string => `${HEAD}#include "esp_vfs_fat.h"
#include "sdmmc_cmd.h"
#define MOUNT_POINT "/sdcard"
static const char *TAG = "card";
void app_main(void) {
  esp_err_t ret;
  esp_vfs_fat_sdmmc_mount_config_t mount_config = { .format_if_mount_failed = false, .max_files = 2, .allocation_unit_size = 16 * 1024 };
  sdmmc_card_t *card;
  const char mount_point[] = MOUNT_POINT;
  sdmmc_host_t host = SDSPI_HOST_DEFAULT();
  spi_bus_config_t bus_cfg = { .mosi_io_num = 23, .miso_io_num = 19, .sclk_io_num = 18, .quadwp_io_num = -1, .quadhd_io_num = -1, .max_transfer_sz = 4000 };
  ${bus ? 'ret = spi_bus_initialize(host.slot, &bus_cfg, SDSPI_DEFAULT_DMA);' : ''}
  sdspi_device_config_t slot_config = SDSPI_DEVICE_CONFIG_DEFAULT();
  slot_config.gpio_cs = ${cs};
  slot_config.host_id = host.slot;
  ret = esp_vfs_fat_sdspi_mount(mount_point, &host, &slot_config, &mount_config, &card);
  if (ret != ESP_OK) { ESP_LOGE(TAG, "%s", esp_err_to_name(ret)); return; }
${body}
  esp_vfs_fat_sdcard_unmount(mount_point, card);
  spi_bus_free(host.slot);
  printf("closed %d\\n", fopen(MOUNT_POINT"/a.txt", "r") == NULL);
}`;
const withCard = (source: string, files: { name: string; text: string }[] = [], wires = WIRES): Trial => new Trial({ u: ESP, s: CARD }, wires, source, undefined, files).run(3);

test('a memory card over SPI, with the short names of FAT', () => {
  const body = `
  sdmmc_card_print_info(stdout, card);
  FILE *f = fopen(MOUNT_POINT"/log.txt", "w");
  fprintf(f, "Hello %s", card->cid.name);
  fclose(f);
  printf("%d\\n", rename(MOUNT_POINT"/log.txt", MOUNT_POINT"/new.txt"));
  f = fopen(MOUNT_POINT"/temperatures.csv", "w");
  if (f) { fputs("t", f); fclose(f); } else printf("%s\\n", strerror(errno));
  DIR *d = opendir(MOUNT_POINT); struct dirent *e;
  while ((e = readdir(d))) printf("%s\\n", e->d_name);
  closedir(d);
  FILE *a = fopen(MOUNT_POINT"/1.txt", "w"), *b = fopen(MOUNT_POINT"/2.txt", "w"), *c = fopen(MOUNT_POINT"/3.txt", "w");
  printf("%d %d %d %s\\n", a != NULL, b != NULL, c != NULL, strerror(errno));
  fclose(a); fclose(b);`;
  const t = withCard(card(body));
  expect(said(t)).toEqual(['Name: COFF', 'Type: SDHC', 'Speed: 20.00 MHz (limit: 20.00 MHz)', 'Size: 7629MB', 'CSD: ver=2, sector_size=512, capacity=15624192 read_bl_len=9', 'SSR: bus_width=1', '0', 'Invalid argument', 'NEW.TXT', '1 1 0 Too many open files in system', 'closed 1']);
  expect(t.text).toContain('E (40) vfs_fat: open: no free file descriptors'.slice(7));
  expect(t.notes.join('\n')).toMatch(/CONFIG_FATFS_LFN_HEAP=y[\s\S]*At most 2 files can be open at \/sdcard/);
  const files = storedIn(t.rig.wiring.device('s')!)!.files!;
  expect(new TextDecoder().decode(files.read('/NEW.TXT'))).toBe('Hello COFF ');
  expect(said(withCard(card(body), [{ name: 'sdkconfig.defaults', text: 'CONFIG_FATFS_LFN_HEAP=y\n' }])).slice(7, 9)).toEqual(['new.txt', 'temperatures.csv']);
});

test('a memory card that does not answer', () => {
  const empty = withCard(card(''), [], []);
  expect(empty.text).toMatch(/sdmmc_common: sdmmc_init_ocr: send_op_cond \(1\) returned 0x107\nE \(\d+\) vfs_fat_sdmmc: sdmmc_card_init failed \(0x107\)\.\nE \(\d+\) card: ESP_ERR_TIMEOUT/);
  expect(empty.notes[0]).toContain('The card module belongs to these pins: CS 5, SCK 18, MOSI 23, MISO 19.');
  expect(withCard(card('', { cs: 4 })).notes.join(' ')).toContain('its CS is connected to GPIO5, but the program uses pin GPIO4');
  const closed = withCard(card('', { bus: false }));
  expect(closed.text).toMatch(/Failed to attach sdspi device onto an SPI bus \(rc=0x103\)[\s\S]*slot init failed \(0x103\)\.\nE \(\d+\) card: ESP_ERR_INVALID_STATE/);
  expect(closed.notes[0]).toContain('spi_bus_initialize');
});

test('a memory card with lines of its own', () => {
  const sdmmc = (slot: string): string => `${HEAD}#include "esp_vfs_fat.h"
#include "sdmmc_cmd.h"
#include "driver/sdmmc_host.h"
void app_main(void) {
  esp_vfs_fat_sdmmc_mount_config_t mount_config = { .format_if_mount_failed = false, .max_files = 5, .allocation_unit_size = 16 * 1024 };
  sdmmc_card_t *card;
  sdmmc_host_t host = SDMMC_HOST_DEFAULT();
  sdmmc_slot_config_t slot_config = SDMMC_SLOT_CONFIG_DEFAULT();
  ${slot}
  slot_config.flags |= SDMMC_SLOT_FLAG_INTERNAL_PULLUP;
  esp_err_t ret = esp_vfs_fat_sdmmc_mount("/sdcard", &host, &slot_config, &mount_config, &card);
  printf("%s\\n", esp_err_to_name(ret));
  if (ret != ESP_OK) return;
  FILE *f = fopen("/sdcard/a.txt", "w"); fputs("x", f); fclose(f);
  printf("%d %d %lu %d\\n", access("/sdcard/a.txt", F_OK), 1 << card->log_bus_width, card->max_freq_khz, card->real_freq_khz);
}`;
  const on = (board: string, slot: string): Trial => new Trial({ u: board }, [], sdmmc(slot)).run(1);
  const four = on(CAM, 'host.max_freq_khz = SDMMC_FREQ_HIGHSPEED;');
  expect(said(four)).toEqual(['ESP_OK', '0 4 40000 40000']);
  expect(said(on(CAM, 'slot_config.width = 1;'))).toEqual(['ESP_OK', '0 1 20000 20000']);
  const s3 = 'slot_config.width = 4; slot_config.clk = 38; slot_config.cmd = 34; slot_config.d0 = 39; slot_config.d1 = 40; slot_config.d2 = 47; slot_config.d3 = 33;';
  expect(said(on(S3, s3))).toEqual(['ESP_OK', '0 4 20000 20000']);
  expect(said(on(S3, 'slot_config.width = 1;'))).toEqual(['ESP_ERR_TIMEOUT']);
  expect(build(sdmmc(''), load('espressif/esp32-c3-devkitm-1')).problem?.text.en).toContain('This chip has no SDMMC part');
});

test('FAT in the flash, spread out by wear levelling', () => {
  const source = `${HEAD}#include "esp_vfs.h"
#include "esp_vfs_fat.h"
static wl_handle_t s_wl_handle = WL_INVALID_HANDLE;
const char *base_path = "/spiflash";
void app_main(void) {
  const esp_vfs_fat_mount_config_t mount_config = { .max_files = 4, .format_if_mount_failed = true, .allocation_unit_size = CONFIG_WL_SECTOR_SIZE, .use_one_fat = false };
  esp_err_t err = esp_vfs_fat_spiflash_mount_rw_wl(base_path, "storage", &mount_config, &s_wl_handle);
  if (err != ESP_OK) return;
  printf("handle %d\\n", s_wl_handle);
  uint64_t total, free;
  esp_vfs_fat_info(base_path, &total, &free);
  printf("%llu %llu\\n", total, free);
  FILE *f = fopen("/spiflash/hello.txt", "wb");
  fprintf(f, "written using ESP-IDF %s\\n", esp_get_idf_version());
  fclose(f);
  char line[128];
  f = fopen("/spiflash/hello.txt", "rb");
  fgets(line, sizeof(line), f);
  fclose(f);
  printf("%s", line);
  ESP_ERROR_CHECK(esp_vfs_fat_spiflash_unmount_rw_wl(base_path, s_wl_handle));
}`;
  const t = run(source, area('fat'));
  expect(t.text).toMatch(/W \(\d+\) vfs_fat_spiflash: FatFS mount \(f_mount\) failed with error: "No filesystem detected" \[13\]\. Retrying after format\.\.\.\nI \(\d+\) vfs_fat_spiflash: Formatting FATFS partition, allocation unit size=4096\nI \(\d+\) vfs_fat_spiflash: Mounting again/);
  expect(said(t)).toEqual(['handle 0', '937984 937984', expect.stringMatching(/^written using ESP-IDF v5\.5/)]);
  expect(flash(t).format).toBe('fat');
});

test('a FILE that did not open stops the board, and a closed one is told', () => {
  const t = new Trial({ u: ESP }, [], little('FILE *f = fopen("/littlefs/a.txt", "w"); fclose(f); fprintf(f, "x"); f = fopen("/littlefs/none.txt", "r"); char l[8]; fgets(l, 8, f); printf("never");'), undefined, area('littlefs'));
  t.rig.run(1);
  expect(t.board.problem?.text.en).toContain('fopen gave NULL');
  expect(t.notes.join(' ')).toContain('that it has closed with fclose');
  // printf and its relatives still go to the computer.
  expect(run(little('fprintf(stdout, "%d ", 5); fputs("a ", stderr); fwrite("bcd", 1, 2, stdout); putc(10, stdout); fflush(stdout);')).text).toMatch(/5 a bc$/);
});

test('an Arduino sketch that uses fopen hears of LittleFS and SD', () => {
  const t = new Trial({ u: ESP }, [], 'void setup() { Serial.begin(115200); FILE *f = fopen("/a.txt", "r"); Serial.println(f == NULL); }\nvoid loop() {}').run(0.5);
  expect(t.text).toBe('1');
  expect(t.notes[0]).toContain('open a file with LittleFS.open');
});

test('a page of the board that takes files and gives them back', () => {
  const source = `${HEAD.replace('#include "esp_err.h"', '#include <sys/param.h>\n#include "esp_vfs.h"')}#include "esp_littlefs.h"
#include "esp_wifi.h"
#include "esp_event.h"
#include "esp_http_server.h"
#include "nvs_flash.h"
#define PATH_MAX_LEN (ESP_VFS_PATH_MAX + CONFIG_LITTLEFS_OBJ_NAME_LEN)
#define ENDS(name, end) (strcasecmp(&name[strlen(name) - sizeof(end) + 1], end) == 0)
struct store { char base[ESP_VFS_PATH_MAX + 1]; char piece[1024]; };
static const char *TAG = "files";

static esp_err_t give(httpd_req_t *req) {
  struct store *s = (struct store *)req->user_ctx;
  char path[PATH_MAX_LEN];
  struct stat st;
  strlcpy(path, s->base, sizeof(path));
  strlcat(path, req->uri, sizeof(path));
  if (path[strlen(path) - 1] == '/') {
    DIR *dir = opendir(s->base);
    struct dirent *e;
    while ((e = readdir(dir)) != NULL) {
      httpd_resp_sendstr_chunk(req, e->d_name);
      httpd_resp_sendstr_chunk(req, "\\n");
    }
    closedir(dir);
    return httpd_resp_sendstr_chunk(req, NULL);
  }
  if (stat(path, &st) == -1) {
    ESP_LOGE(TAG, "no %s", path);
    return httpd_resp_send_err(req, HTTPD_404_NOT_FOUND, "no such file");
  }
  httpd_resp_set_type(req, ENDS(path, ".csv") ? "text/csv" : HTTPD_TYPE_OCTET);
  FILE *f = fopen(path, "r");
  size_t n;
  do {
    n = fread(s->piece, 1, sizeof(s->piece), f);
    if (httpd_resp_send_chunk(req, s->piece, n) != ESP_OK) break;
  } while (n != 0);
  fclose(f);
  ESP_LOGI(TAG, "gave %s (%ld bytes)", path, st.st_size);
  return ESP_OK;
}
static esp_err_t take(httpd_req_t *req) {
  struct store *s = (struct store *)req->user_ctx;
  char path[PATH_MAX_LEN];
  snprintf(path, sizeof(path), "%s%s", s->base, req->uri + sizeof("/put") - 1);
  FILE *f = fopen(path, "w");
  int left = req->content_len;
  while (left > 0) {
    int n = httpd_req_recv(req, s->piece, MIN(left, sizeof(s->piece)));
    if (n == HTTPD_SOCK_ERR_TIMEOUT) continue;
    if (n <= 0 || n != fwrite(s->piece, 1, n, f)) { fclose(f); unlink(path); return ESP_FAIL; }
    left -= n;
  }
  fclose(f);
  httpd_resp_set_status(req, "303 See Other");
  httpd_resp_set_hdr(req, "Location", "/");
  return httpd_resp_sendstr(req, "thanks");
}
void app_main(void) {
  static struct store *s;
  ESP_ERROR_CHECK(nvs_flash_init());
  ESP_ERROR_CHECK(esp_netif_init());
  ESP_ERROR_CHECK(esp_event_loop_create_default());
  esp_vfs_littlefs_conf_t conf = { .base_path = "/data", .partition_label = "storage", .format_if_mount_failed = true };
  ESP_ERROR_CHECK(esp_vfs_littlefs_register(&conf));
  esp_netif_create_default_wifi_ap();
  wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
  ESP_ERROR_CHECK(esp_wifi_init(&cfg));
  wifi_config_t own = { .ap = { .ssid = "files", .max_connection = 2, .authmode = WIFI_AUTH_OPEN } };
  ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_AP));
  ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_AP, &own));
  ESP_ERROR_CHECK(esp_wifi_start());
  s = calloc(1, sizeof(struct store));
  strlcpy(s->base, conf.base_path, sizeof(s->base));
  httpd_handle_t server = NULL;
  httpd_config_t config = HTTPD_DEFAULT_CONFIG();
  config.uri_match_fn = httpd_uri_match_wildcard;
  ESP_ERROR_CHECK(httpd_start(&server, &config));
  httpd_uri_t get = { .uri = "/*", .method = HTTP_GET, .handler = give, .user_ctx = s };
  httpd_uri_t post = { .uri = "/put/*", .method = HTTP_POST, .handler = take, .user_ctx = s };
  httpd_register_uri_handler(server, &get);
  httpd_register_uri_handler(server, &post);
}`;
  const l = new Lab({ u: { item: ESP, source, files: area('littlefs') } }).run(1);
  l.net.joins(l.net.phone, 'files', '', l.now, 1);
  l.run(2);
  const rows = Array.from({ length: 400 }, (_, i) => `${i},${20 + (i % 7)}`).join('\n');
  expect(l.ask('http://192.168.4.1/')).toMatchObject({ status: 200, body: '' });
  expect(l.ask('http://192.168.4.1/put/log.csv', { method: 'POST', body: rows }).status).toBe(303);
  expect(l.ask('http://192.168.4.1/').body).toBe('log.csv\n');
  const back = l.ask('http://192.168.4.1/log.csv');
  expect([back.body === rows, back.header('Content-Type')]).toEqual([true, 'text/csv']);
  expect(l.ask('http://192.168.4.1/none.txt')).toMatchObject({ status: 404, body: 'no such file' });
  expect(l.lines().slice(-3).map((x) => x.replace(/\(\d+\)/, '()'))).toEqual([`I () files: gave /data/log.csv (${rows.length} bytes)`, 'E () files: no /data/none.txt', 'W () httpd_txrx: httpd_resp_send_err: 404 Not Found - no such file']);
  expect(l.notes()).toBe('');
});

test('no hint on lines that every project of ESP-IDF has', () => {
  const app = (line: string) => build(`#include <dirent.h>\n#include "esp_wifi.h"\n#include "esp_http_client.h"\nstatic void on(void *arg, esp_event_base_t base, int32_t id, void *data) { ${line} }\nvoid app_main(void) {}`, load(ESP));
  const hints = (line: string) => { const b = app(line); return b.problem ? [b.problem.text.en] : b.program.warnings.map((w) => w.text.en); };
  expect(hints('if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) esp_wifi_connect();')).toEqual([]);
  expect(hints('struct dirent *e; DIR *d = opendir("/data"); while ((e = readdir(d))) puts(e->d_name);')).toEqual([]);
  expect(hints('if (id = 3) puts("x");')).toEqual(['A single "=" sets a value. Write "==" to compare.']);
  expect(hints('const char *word = "a"; if (word == base) puts("x");')[0]).toContain('strcmp');
});
