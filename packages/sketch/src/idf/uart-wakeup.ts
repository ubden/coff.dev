import { charsText } from '../compile.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { fields, log } from './kit.ts';
import { ERRORS } from './mode.ts';
import { portOf } from './uart.ts';

/** driver/uart_wakeup.h: what on the serial line wakes a chip from a light sleep. esp_sleep_enable_uart_wakeup(…) turns it on. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_NOT_SUPPORTED: NEVER } = ERRORS;
const [CHANGES, COUNT, START, WORD] = [0, 1, 2, 3];
/** UART_SCLK_XTAL */
const CRYSTAL = 10;

export const UART_WAKEUP: Library = {
  functions: {
    'esp_err_t uart_wakeup_setup(int port, const uart_wakeup_cfg_t* config)': (m: Machine, port: number, config: unknown) => {
      if (!(config instanceof Ref)) return log(m, 1, 'uart_wakeup', 'uart_wakeup_setup(58): cfg is NULL'), WRONG;
      const line = portOf(m, port);
      if (!line) return WRONG;
      const [mode, changes, count, word] = fields(config) as [number, number, number, unknown];
      if (mode === CHANGES) return changes >= 3 && changes <= 0x3ff ? ((line.wakes = changes), OK) : WRONG;
      if (!/c5|c6|h2|p4/.test(m.world.chip.model)) return m.world.note('uart wakes by', 'Bu çipi seri hatta yalnız UART_WK_MODE_ACTIVE_THRESH uyandırır: cfg.wakeup_mode değerini ona, cfg.rx_edge_threshold değerini 3 yap.', 'On the serial line only UART_WK_MODE_ACTIVE_THRESH wakes this chip: set cfg.wakeup_mode to it and cfg.rx_edge_threshold to 3.'), WRONG;
      if (line.clock !== CRYSTAL) {
        m.world.note('uart wakes clock', 'Uykuda UART saati durur, bu yol kristali ister: uart_config_t içine .source_clk = UART_SCLK_XTAL yaz.', 'The clock of the UART stops while the chip sleeps, and this way needs the crystal: write .source_clk = UART_SCLK_XTAL into uart_config_t.');
        return log(m, 1, 'uart_wakeup', 'uart_wakeup_setup(67): failed to setup uart wakeup due to the clock source is not XTAL!'), NEVER;
      }
      if (mode === COUNT) return count <= 127 ? OK : WRONG;
      if (mode === WORD) {
        const text = charsText(m, new Ref(word as unknown[], 0));
        return text && !text.endsWith('*') ? OK : WRONG;
      }
      return mode === START ? OK : WRONG;
    },
    'esp_err_t uart_wakeup_clear(int port, int mode)': () => OK,
  },
  constants: { UART_WK_MODE_ACTIVE_THRESH: CHANGES, UART_WK_MODE_FIFO_THRESH: COUNT, UART_WK_MODE_START_BIT: START, UART_WK_MODE_CHAR_SEQ: WORD },
  code: 'typedef int uart_wakeup_mode_t;\nstruct uart_wakeup_cfg_t { uart_wakeup_mode_t wakeup_mode; uint16_t rx_edge_threshold; uint16_t rx_fifo_threshold; char wake_chars_seq[5]; };',
  needs: ['driver/uart.h'],
};
