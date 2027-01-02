import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { useDriver } from './console.ts';
import { ERRORS } from './mode.ts';
import { installed, openPort } from './uart.ts';

/**
 * driver/uart_vfs.h and esp_vfs_dev.h: whether printf and fgets use the driver of the serial line. With the driver a
 * program waits for what is typed, without it there is EOF at once.
 */

/** The line to which the computer is connected. */
const CONSOLE = 0;
const use = (m: Machine, n: number): void => {
  if (n !== CONSOLE) return m.world.note(`vfs uart ${n}`, `printf ve fgets burada hep UART_NUM_0 ile çalışır. UART_NUM_${n} için uart_read_bytes ve uart_write_bytes kullan.`, `printf and fgets always work with UART_NUM_0 here. Use uart_read_bytes and uart_write_bytes for UART_NUM_${n}.`);
  if (!installed(m, n)) m.stop('uart_vfs_dev_use_driver satırından önce uart_driver_install(UART_NUM_0, 256, 0, 0, NULL, 0) yaz. Gerçek kartta sürücü olmadan fgets hata verir.', 'Write uart_driver_install(UART_NUM_0, 256, 0, 0, NULL, 0) in front of uart_vfs_dev_use_driver. On a real board fgets fails without the driver.');
  useDriver(m, true);
};
const leave = (m: Machine, n: number): void => void (n === CONSOLE && useDriver(m, false));
/** The key Enter and "\n" both end a line here, whichever letters the terminal sends. */
const ends = (_m: Machine, n: number, how: number): number => (n < 0 || n > 2 || how < 0 || how > 2 ? -1 : 0);
const names = (front: string, back: string): Functions => ({
  [`void ${front}use_driver(int port)`]: use,
  [`void ${front}use_nonblocking(int port)`]: leave,
  [`int ${front}port_set_rx_line_endings(int port, int how)`]: ends,
  [`int ${front}port_set_tx_line_endings(int port, int how)`]: ends,
  [`void ${back}()`]: () => 0,
});
const LINES: Library = { constants: { ESP_LINE_ENDINGS_CRLF: 0, ESP_LINE_ENDINGS_CR: 1, ESP_LINE_ENDINGS_LF: 2 }, code: 'typedef int esp_line_endings_t;' };
export const UART_VFS: Library = { ...LINES, functions: names('uart_vfs_dev_', 'uart_vfs_dev_register') };
/** The same under the names of older versions. */
export const VFS_DEV: Library = {
  ...LINES,
  functions: {
    ...names('esp_vfs_dev_uart_', 'esp_vfs_dev_uart_register'),
    'void esp_vfs_dev_uart_set_rx_line_endings(int how)': () => 0,
    'void esp_vfs_dev_uart_set_tx_line_endings(int how)': () => 0,
  },
  needs: ['esp_vfs.h'],
};

/** What example_configure_stdin_stdout() does: the driver for the line of the computer, and stdin that waits. */
export const useKeyboard = (m: Machine): number => {
  if (!installed(m, CONSOLE)) openPort(m, CONSOLE, 256);
  useDriver(m, true);
  return ERRORS.ESP_OK;
};
