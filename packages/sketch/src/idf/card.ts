import { takes } from '../core.ts';
import { CARD_BYTES } from '../devices/store-card.ts';
import type { Disk } from '../devices/store-files.ts';
import { cardOnLanes, cardOverSpi, CLASSIC } from '../libraries/store-fs.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { fields, handleOf, log, put } from './kit.ts';
import { ERRORS } from './mode.ts';
import { closest, spiBus } from './spi.ts';

/** sdmmc_cmd.h and the two ways to a memory card: driver/sdspi_host.h over SPI, and driver/sdmmc_host.h over lines of its own. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_SUPPORTED: CANNOT, ESP_ERR_TIMEOUT: LATE } = ERRORS;
const TAG = 'vfs_fat_sdmmc';
const [ONE, FOUR, , SPI] = [1, 2, 4, 8];
/** Where the slots lie in the numbers that programs use, and the speeds of a card in kHz. */
const [USUAL, FAST] = [20_000, 40_000];

/** A card that answers. */
export interface Card {
  files: () => Disk | undefined;
  hertz: number;
}
interface Ways {
  /** Devices on SPI, by the number that the program gets: the bus and the select pin. */
  spi: Map<number, { host: number; cs: number }>;
  /** Slots with their lines: clock, command and one or four for data. */
  slots: Map<number, number[]>;
  on: boolean;
  cards: WeakMap<object, Card>;
}
const ways = new WeakMap<Machine, Ways>();
const waysOf = (m: Machine): Ways => {
  let w = ways.get(m);
  if (!w) ways.set(m, (w = { spi: new Map(), slots: new Map(), on: false, cards: new WeakMap() }));
  return w;
};
/** What stands behind an sdmmc_card_t. */
export const cardOf = (m: Machine, card: Ref): Card | undefined => waysOf(m).cards.get(fields(card));
export const leaveCard = (m: Machine, card: Ref): void => void waysOf(m).cards.delete(fields(card));

const blocks = (m: Machine): number => {
  m.world.note('card blocks', 'Hafıza kartının blokları burada tek tek okunmaz ve yazılmaz, yalnız dosyaları kullanılır. esp_vfs_fat.h ile bağla, sonra fopen kullan.', 'The single blocks of a memory card cannot be read or written here, only its files. Mount it with esp_vfs_fat.h and use fopen.');
  return CANNOT;
};

/** driver/sdspi_host.h */
export const SDSPI: Library = {
  functions: {
    'esp_err_t sdspi_host_init()': () => OK,
    'esp_err_t sdspi_host_deinit()': (m: Machine) => (waysOf(m).spi.clear(), OK),
    'esp_err_t sdspi_host_init_device(const sdspi_device_config_t* config, int* handle)': (m: Machine, config: Ref, handle: unknown) => {
      const [host, cs] = fields(config) as [number, number];
      if (!spiBus(m, host)) {
        m.world.note('sdspi bus', 'SD kart SPI hattını kendisi açmaz. Önce spi_bus_initialize(host.slot, &bus_cfg, SDSPI_DEFAULT_DMA); yaz.', 'The SD card does not open the SPI bus itself. Write spi_bus_initialize(host.slot, &bus_cfg, SDSPI_DEFAULT_DMA); first.');
        return STATE;
      }
      const { spi } = waysOf(m);
      let n = 0;
      while (spi.has(n)) n++;
      spi.set(n, { host, cs });
      put(handle, n);
      return OK;
    },
    'esp_err_t sdspi_host_remove_device(int handle)': (m: Machine, n: number) => (waysOf(m).spi.delete(n) ? OK : WRONG),
  },
  code: 'typedef int sdspi_dev_handle_t;\nstruct sdspi_device_config_t { spi_host_device_t host_id; gpio_num_t gpio_cs; gpio_num_t gpio_cd; gpio_num_t gpio_wp; gpio_num_t gpio_int; bool gpio_wp_polarity; uint16_t duty_cycle_pos; };',
  constants: { SDSPI_SLOT_NO_CS: -1, SDSPI_SLOT_NO_CD: -1, SDSPI_SLOT_NO_WP: -1, SDSPI_SLOT_NO_INT: -1, SDSPI_IO_ACTIVE_LOW: 0 },
  needs: ['esp_err.h', 'sd_protocol_types.h', 'driver/gpio.h', 'driver/spi_master.h'],
};

/** What driver/sdmmc_host.h and esp_vfs_fat.h both need. Chips without the part have the types only to say so. */
export const SDMMC_TYPES: Library = {
  functions: {
    'esp_err_t sdmmc_host_init()': (m: Machine) => {
      const { model } = m.world.chip;
      if (!['esp32', 'esp32-s3', 'esp32-p4'].includes(model)) {
        m.world.note('no sdmmc', `${model.toUpperCase()} içinde SDMMC bölümü yok. Kartı SPI ile bağla: esp_vfs_fat_sdspi_mount.`, `The ${model.toUpperCase()} has no SDMMC part. Connect the card over SPI: esp_vfs_fat_sdspi_mount.`);
        return CANNOT;
      }
      waysOf(m).on = true;
      return OK;
    },
    'esp_err_t sdmmc_host_init_slot(int slot, const sdmmc_slot_config_t* config)': (m: Machine, slot: number, config: Ref) => {
      const w = waysOf(m);
      const classic = m.world.chip.model === 'esp32';
      if (!w.on) return STATE;
      if (slot !== 0 && slot !== 1) return WRONG;
      if (classic && slot === 0) m.stop('SDMMC_HOST_SLOT_0 pinleri (6 ile 11 arası) çipin kendi belleğine bağlıdır, gerçek kart burada çöker. host.slot = SDMMC_HOST_SLOT_1 kullan.', 'The pins of SDMMC_HOST_SLOT_0 (6 to 11) belong to the memory of the chip itself, and a real board crashes here. Use host.slot = SDMMC_HOST_SLOT_1.');
      const asked = fields(config) as number[];
      const width = asked[12]!;
      if (width > (slot === 0 ? 8 : 4)) return WRONG;
      // The first ESP32 cannot move these pins, and does not look at what the program chose.
      if (classic && asked[0] !== 6 && asked.slice(0, 3).some((n, i) => n !== CLASSIC[i])) m.world.note('sd fixed', `Bu çipte SDMMC pinleri değişmez: CLK 14, CMD 15, D0 2, D1 4, D2 12, D3 13. Kart başka pinlerdeyse esp_vfs_fat_sdspi_mount kullan.`, 'On this chip the pins of SDMMC are fixed: CLK 14, CMD 15, D0 2, D1 4, D2 12, D3 13. Use esp_vfs_fat_sdspi_mount if the card hangs on others.');
      const pins = classic ? [...CLASSIC] : asked.slice(0, 6);
      const own = width === 1 ? pins.slice(0, 3) : pins;
      if (own.some((n) => n < 0)) return WRONG;
      w.slots.set(slot, own);
      return OK;
    },
    'esp_err_t sdmmc_host_deinit_slot(int slot)': (m: Machine, slot: number) => (waysOf(m).slots.delete(slot) ? OK : STATE),
    'esp_err_t sdmmc_host_deinit()': (m: Machine) => {
      const w = waysOf(m);
      if (!w.on) return STATE;
      w.on = false;
      w.slots.clear();
      return OK;
    },
  },
  constants: { SDMMC_HOST_SLOT_0: 0, SDMMC_HOST_SLOT_1: 1, SDMMC_SLOT_WIDTH_DEFAULT: 0, SDMMC_SLOT_NO_CD: -1, SDMMC_SLOT_NO_WP: -1, SDMMC_SLOT_FLAG_INTERNAL_PULLUP: 1, SDMMC_SLOT_FLAG_WP_ACTIVE_HIGH: 2, SDMMC_SLOT_FLAG_UHS1: 4 },
  code: 'struct sdmmc_slot_config_t { gpio_num_t clk; gpio_num_t cmd; gpio_num_t d0; gpio_num_t d1; gpio_num_t d2; gpio_num_t d3; gpio_num_t d4; gpio_num_t d5; gpio_num_t d6; gpio_num_t d7; gpio_num_t cd; gpio_num_t wp; uint8_t width; uint32_t flags; };',
  aliases: { sdmmc_slot_config_t: { gpio_cd: 'cd', gpio_wp: 'wp' } },
  needs: ['esp_err.h', 'sd_protocol_types.h', 'driver/gpio.h'],
};
export const SDMMC: Library = {
  needs: ['driver/sdmmc_types.h'],
  lacks: (macros) => (['ESP32', 'ESP32S3', 'ESP32P4'].some((chip) => macros[`CONFIG_IDF_TARGET_${chip}`]) ? undefined : { tr: '"driver/sdmmc_host.h": Bu çipte SDMMC bölümü yok. Hafıza kartını SPI ile bağla: driver/sdspi_host.h ve esp_vfs_fat_sdspi_mount.', en: '"driver/sdmmc_host.h": This chip has no SDMMC part. Connect the memory card over SPI: driver/sdspi_host.h and esp_vfs_fat_sdspi_mount.' }),
};

/** sd_protocol_types.h. The functions of the host are not in the struct: programs hand it on and change only its numbers. */
export const SD_TYPES: Library = {
  code: `typedef int sdmmc_erase_arg_t; typedef int sdmmc_delay_phase_t; typedef void *sd_pwr_ctrl_handle_t;
struct sdmmc_csd_t { int csd_ver; int mmc_ver; int capacity; int sector_size; int read_block_len; int card_command_class; int tr_speed; };
struct sdmmc_cid_t { int mfg_id; int oem_id; char name[8]; int revision; int serial; int date; };
struct sdmmc_scr_t { uint32_t sd_spec; uint32_t erase_mem_state; uint32_t bus_width; };
struct sdmmc_ssr_t { uint32_t alloc_unit_kb; uint32_t erase_size_au; uint32_t cur_bus_width; };
struct sdmmc_host_t { uint32_t flags; int slot; int max_freq_khz; float io_voltage; int driver_strength; int current_limit; int command_timeout_ms; int input_delay_phase; sd_pwr_ctrl_handle_t pwr_ctrl_handle; };
struct sdmmc_card_t { sdmmc_host_t host; uint32_t ocr; sdmmc_cid_t cid; sdmmc_csd_t csd; sdmmc_scr_t scr; sdmmc_ssr_t ssr; uint16_t rca; uint32_t max_freq_khz; int real_freq_khz; uint32_t is_mem; uint32_t is_sdio; uint32_t is_mmc; uint32_t num_io_functions; uint32_t log_bus_width; uint32_t is_ddr; uint32_t is_uhs1; };`,
  constants: { SDMMC_HOST_FLAG_1BIT: ONE, SDMMC_HOST_FLAG_4BIT: FOUR, SDMMC_HOST_FLAG_8BIT: 4, SDMMC_HOST_FLAG_SPI: SPI, SDMMC_HOST_FLAG_DDR: 16, SDMMC_HOST_FLAG_DEINIT_ARG: 32, SDMMC_FREQ_DEFAULT: USUAL, SDMMC_FREQ_HIGHSPEED: FAST, SDMMC_FREQ_PROBING: 400, SDMMC_FREQ_52M: 52_000, SDMMC_FREQ_26M: 26_000, SDMMC_DELAY_PHASE_0: 0, SDMMC_ERASE_ARG: 0, SDMMC_DISCARD_ARG: 1 },
  needs: ['esp_err.h', 'freertos/FreeRTOS.h'],
};

export const SDMMC_CMD: Library = {
  functions: {
    /** Looks for a card. Gives its speed in kHz with four lines as a number below zero, or 0. */
    'int __card_find(sdmmc_card_t* card, uint32_t flags, int slot, int most, void* power)': (m: Machine, card: Ref, flags: number, slot: number, most: number, power: unknown) => {
      const w = waysOf(m);
      const limit = Math.max(400, Math.min(FAST, most));
      const overSpi = (flags & SPI) !== 0;
      let files: Card['files'] | undefined;
      let lines = 1;
      let speed = limit;
      if (overSpi) {
        const device = w.spi.get(slot);
        const bus = device && spiBus(m, device.host);
        if (!bus) return 0;
        speed = closest(80e6, limit * 1000) / 1000;
        files = cardOverSpi(m, { sck: bus.pins.clock, mosi: bus.pins.mosi, miso: bus.pins.miso }, device.cs);
      } else {
        const pins = w.slots.get(slot);
        if (!pins) return 0;
        // The slot of an ESP32-P4 board gets its voltage from the chip itself, and only when the program asks for it.
        if (m.world.chip.model === 'esp32-p4' && !power) {
          m.world.note('sd power', 'ESP32-P4 kartın gerilimini kendi içinden verir, ama program bunu açmadı. sd_pwr_ctrl_new_on_chip_ldo ile aç ve host.pwr_ctrl_handle içine yaz. Kart üreticisinin örneğinde kanal 4 kullanılır.', 'The ESP32-P4 itself gives the voltage for the card, but the program did not switch it on. Do it with sd_pwr_ctrl_new_on_chip_ldo and put the result into host.pwr_ctrl_handle. The boards of Espressif use channel 4.');
          return takes(m, 2000, 100_000), 0;
        }
        const own = flags & FOUR ? pins : pins.slice(0, 3);
        if (own.length > 3) lines = 4;
        files = cardOnLanes(m, own, { who: 'SDMMC', one: 'slot_config.width = 1;' });
      }
      // It asks a few times before it gives up.
      if (!files) return takes(m, 2000, 100_000), 0;
      takes(m, 2000, 20_000);
      w.cards.set(fields(card), { files, hertz: speed * 1000 * lines });
      return lines > 1 ? -speed : speed;
    },
    /** What the driver says when the slot (1) or the card (2) does not begin. */
    'void __card_says(int which, int e)': (m: Machine, which: number, e: number) => {
      if (e === OK) return;
      const code = `0x${e.toString(16)}`;
      if (which === 1 && e === STATE) log(m, 1, TAG, `Failed to attach sdspi device onto an SPI bus (rc=${code}), please initialize the bus first and check the device parameters.`);
      if (which === 2) log(m, 1, 'sdmmc_common', `sdmmc_init_ocr: send_op_cond (1) returned ${code}`);
      log(m, 1, TAG, `${which === 1 ? 'slot init' : 'sdmmc_card_init'} failed (${code}).`);
    },
    'esp_err_t sdmmc_get_status(sdmmc_card_t* card)': (m: Machine, card: Ref) => (cardOf(m, card)?.files() ? OK : LATE),
    'esp_err_t sdmmc_read_sectors(sdmmc_card_t* card, any to, size_t from, size_t count)': blocks,
    'esp_err_t sdmmc_write_sectors(sdmmc_card_t* card, any data, size_t from, size_t count)': blocks,
    'esp_err_t sdmmc_erase_sectors(sdmmc_card_t* card, size_t from, size_t count, int how)': blocks,
    'esp_err_t sdmmc_full_erase(sdmmc_card_t* card)': blocks,
  },
  // The card names itself with the bytes of its register CID, and it is one of version 2 with blocks of 512 bytes.
  code: `esp_err_t sdmmc_card_init(const sdmmc_host_t *host, sdmmc_card_t *card) {
  int speed = __card_find(card, host->flags, host->slot, host->max_freq_khz, host->pwr_ctrl_handle);
  if (speed == 0) return ESP_ERR_TIMEOUT;
  card->host = *host;
  card->ocr = 0xC0FF8000;
  card->cid.oem_id = 0x4346;
  strcpy(card->cid.name, "COFF ");
  card->cid.revision = 16;
  card->cid.serial = 257;
  card->cid.date = 433;
  card->csd.csd_ver = 1;
  card->csd.capacity = ${Math.floor(CARD_BYTES / 512 / 1024) * 1024};
  card->csd.sector_size = 512;
  card->csd.read_block_len = 9;
  card->csd.card_command_class = 0x5b5;
  card->csd.tr_speed = 25000000;
  card->scr.sd_spec = 2;
  card->scr.bus_width = 5;
  card->ssr.cur_bus_width = speed < 0 ? 2 : 0;
  card->log_bus_width = speed < 0 ? 2 : 0;
  card->real_freq_khz = speed < 0 ? -speed : speed;
  card->max_freq_khz = host->max_freq_khz < ${FAST} ? host->max_freq_khz : ${FAST};
  card->is_mem = 1;
  return ESP_OK;
}
void sdmmc_card_print_info(FILE *stream, const sdmmc_card_t *card) {
  fprintf(stream, "Name: %s\\n", card->cid.name);
  fprintf(stream, "Type: SDHC\\n");
  if (card->real_freq_khz < 1000) fprintf(stream, "Speed: %.2f kHz (limit: %.2f kHz)\\n", (float)card->real_freq_khz, (float)card->max_freq_khz);
  else fprintf(stream, "Speed: %.2f MHz (limit: %.2f MHz)\\n", card->real_freq_khz / 1000.0, card->max_freq_khz / 1000.0);
  fprintf(stream, "Size: %lluMB\\n", ((uint64_t)card->csd.capacity) * card->csd.sector_size / (1024 * 1024));
  fprintf(stream, "CSD: ver=%d, sector_size=%d, capacity=%d read_bl_len=%d\\n", card->csd.csd_ver + 1, card->csd.sector_size, card->csd.capacity, card->csd.read_block_len);
  fprintf(stream, "SSR: bus_width=%d\\n", card->ssr.cur_bus_width ? 4 : 1);
}`,
  needs: ['esp_err.h', 'sd_protocol_types.h', 'string.h', 'stdio.h'],
};
/** sd_pwr_ctrl_by_on_chip_ldo.h: the voltage for a card that comes out of an ESP32-P4. */
export const SD_POWER: Library = {
  functions: {
    'esp_err_t sd_pwr_ctrl_new_on_chip_ldo(const sd_pwr_ctrl_ldo_config_t* config, sd_pwr_ctrl_handle_t* to)': (_m: Machine, config: Ref, to: unknown) => {
      const [channel] = fields(config) as [number];
      if (channel < 1 || channel > 4) return WRONG;
      put(to, handleOf({ channel }));
      return OK;
    },
    'esp_err_t sd_pwr_ctrl_del_on_chip_ldo(sd_pwr_ctrl_handle_t handle)': () => OK,
  },
  code: 'struct sd_pwr_ctrl_ldo_config_t { int ldo_chan_id; };',
  needs: ['esp_err.h', 'sd_protocol_types.h'],
  lacks: (macros) => (macros['CONFIG_IDF_TARGET_ESP32P4'] ? undefined : { tr: '"sd_pwr_ctrl_by_on_chip_ldo.h": Kart gerilimini yalnız ESP32-P4 kendi içinden verir. Bu kartta bu satırlara gerek yok.', en: '"sd_pwr_ctrl_by_on_chip_ldo.h": Only an ESP32-P4 gives a card its voltage from inside the chip. This board does not need these lines.' }),
};
