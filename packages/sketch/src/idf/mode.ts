import type { Machine } from '../machine.ts';
import type { Partition } from '../partitions.ts';
import { LCD_MACROS } from './lcd-macros.ts';
import { MCPWM_MACROS } from './mcpwm-macros.ts';
import { oldMacros } from './old-macros.ts';
import { cardMacros, NET_MACROS } from './macros.ts';
import { capsOf } from './soc-caps.ts';
import { socMacros } from './soc.ts';
import { i2sMacros } from './i2s-macros.ts';
import { touchMacros } from './touch-macros.ts';

/** A program that begins with `app_main()`, as ESP-IDF has them, and not with setup() and loop(): what its settings say. */
export interface App {
  /** Ticks of FreeRTOS in a second. */
  hertz: number;
  /** Lines of ESP_LOG… that are shown, and those that are in the program at all: 1 errors to 5 everything. */
  log: number;
  most: number;
  /** Bytes for app_main(). */
  stack: number;
  /** Megahertz of the processor. */
  mhz: number;
  /** Megabytes of flash that the program counts on. */
  flash: number;
  /** The task watchdog that is on from the beginning: how long it waits, which cores it looks at, and whether it starts the board again. */
  dog?: { ms: number; cores: number; panic: boolean };
  /** What the project chose, as menuconfig writes it: CONFIG_… */
  set: Record<string, string>;
  /** How the flash is shared out, and a list for that which the settings do not use. */
  table: Partition[];
  unused?: string;
}
const apps = new WeakMap<Machine, App>();
export const appOf = (m: Machine): App | undefined => apps.get(m);
export const markApp = (m: Machine, app: App): void => void apps.set(m, app);

const row = <P extends string, const N extends readonly string[]>(prefix: P, from: number, names: N): Record<`${P}${N[number]}`, number> =>
  Object.fromEntries(names.map((name, i) => [prefix + name, from + i])) as Record<`${P}${N[number]}`, number>;

/** What the functions of ESP-IDF give back, by name: esp_err.h and the headers of its parts. */
export const ERRORS = {
  ESP_OK: 0,
  ESP_FAIL: -1,
  ...row('ESP_ERR_', 0x101, ['NO_MEM', 'INVALID_ARG', 'INVALID_STATE', 'INVALID_SIZE', 'NOT_FOUND', 'NOT_SUPPORTED', 'TIMEOUT', 'INVALID_RESPONSE', 'INVALID_CRC', 'INVALID_VERSION', 'INVALID_MAC', 'NOT_FINISHED', 'NOT_ALLOWED']),
  ...row('ESP_ERR_NVS_', 0x1100, ['BASE', 'NOT_INITIALIZED', 'NOT_FOUND', 'TYPE_MISMATCH', 'READ_ONLY', 'NOT_ENOUGH_SPACE', 'INVALID_NAME', 'INVALID_HANDLE', 'REMOVE_FAILED', 'KEY_TOO_LONG', 'PAGE_FULL', 'INVALID_STATE', 'INVALID_LENGTH', 'NO_FREE_PAGES', 'VALUE_TOO_LONG', 'PART_NOT_FOUND', 'NEW_VERSION_FOUND']),
  ...row('ESP_ERR_WIFI_', 0x3000, ['BASE', 'NOT_INIT', 'NOT_STARTED', 'NOT_STOPPED', 'IF', 'MODE', 'STATE', 'CONN', 'NVS', 'MAC', 'SSID', 'PASSWORD', 'TIMEOUT', 'WAKE_FAIL', 'WOULD_BLOCK', 'NOT_CONNECT']),
  ...row('ESP_ERR_WIFI_', 0x3012, ['POST', 'INIT_STATE', 'STOP_STATE', 'NOT_ASSOC', 'TX_DISALLOW']),
  ...row('ESP_ERR_ESPNOW_', 0x3064, ['BASE', 'NOT_INIT', 'ARG', 'NO_MEM', 'FULL', 'NOT_FOUND', 'INTERNAL', 'EXIST', 'IF', 'CHAN']),
  ...row('ESP_ERR_ESP_NETIF_', 0x5000, ['BASE', 'INVALID_PARAMS', 'IF_NOT_READY', 'DHCPC_START_FAILED', 'DHCP_ALREADY_STARTED', 'DHCP_ALREADY_STOPPED', 'NO_MEM', 'DHCP_NOT_STOPPED', 'DRIVER_ATTACH_FAILED', 'INIT_FAILED', 'DNS_NOT_CONFIGURED', 'MLD6_FAILED', 'IP6_ADDR_FAILED', 'DHCPS_START_FAILED', 'TX_FAILED']),
  ...row('ESP_ERR_HTTP_', 0x7000, ['BASE', 'MAX_REDIRECT', 'CONNECT', 'WRITE_DATA', 'FETCH_HEADER', 'INVALID_TRANSPORT', 'CONNECTING', 'EAGAIN', 'CONNECTION_CLOSED', 'NOT_MODIFIED', 'RANGE_NOT_SATISFIABLE']),
  ...row('ESP_ERR_ESP_TLS_', 0x8000, ['BASE', 'CANNOT_RESOLVE_HOSTNAME', 'CANNOT_CREATE_SOCKET', 'UNSUPPORTED_PROTOCOL_FAMILY', 'FAILED_CONNECT_TO_HOST', 'SOCKET_SETOPT_FAILED', 'CONNECTION_TIMEOUT', 'SE_FAILED', 'TCP_CLOSED_FIN']),
  ...row('ESP_ERR_MBEDTLS_SSL_', 0x8017, ['SETUP_FAILED', 'WRITE_FAILED']),
  ...row('ESP_ERR_MBEDTLS_SSL_', 0x801a, ['HANDSHAKE_FAILED']),
  ...row('ESP_ERR_HTTPD_', 0xb000, ['BASE', 'HANDLERS_FULL', 'HANDLER_EXISTS', 'INVALID_REQ', 'RESULT_TRUNC', 'RESP_HDR', 'RESP_SEND', 'ALLOC_MEM', 'TASK']),
};

/** The version of ESP-IDF that the Arduino core 3.3 stands on. */
export const VERSION = [5, 5, 1];

/** What the macros of esp_err.h and esp_check.h do. They have to leave the function around them, so they are written out in place. */
const CHECKS: Record<string, string> = {
  'ESP_RETURN_ON_ERROR(x, tag, format, ...)': 'do { esp_err_t err_rc_ = (x); if (err_rc_ != 0) { ESP_LOGE(tag, "%s(%d): " format, __FUNCTION__, __LINE__, ##__VA_ARGS__); return err_rc_; } } while (0)',
  'ESP_RETURN_ON_FALSE(a, err_code, tag, format, ...)': 'do { if (!(a)) { ESP_LOGE(tag, "%s(%d): " format, __FUNCTION__, __LINE__, ##__VA_ARGS__); return err_code; } } while (0)',
  'ESP_RETURN_VOID_ON_ERROR(x, tag, format, ...)': 'do { esp_err_t err_rc_ = (x); if (err_rc_ != 0) { ESP_LOGE(tag, "%s(%d): " format, __FUNCTION__, __LINE__, ##__VA_ARGS__); return; } } while (0)',
  'ESP_RETURN_VOID_ON_FALSE(a, tag, format, ...)': 'do { if (!(a)) { ESP_LOGE(tag, "%s(%d): " format, __FUNCTION__, __LINE__, ##__VA_ARGS__); return; } } while (0)',
  'ESP_GOTO_ON_ERROR(x, goto_tag, tag, format, ...)': 'do { esp_err_t err_rc_ = (x); if (err_rc_ != 0) { ESP_LOGE(tag, "%s(%d): " format, __FUNCTION__, __LINE__, ##__VA_ARGS__); ret = err_rc_; goto goto_tag; } } while (0)',
  'ESP_GOTO_ON_FALSE(a, err_code, goto_tag, tag, format, ...)': 'do { if (!(a)) { ESP_LOGE(tag, "%s(%d): " format, __FUNCTION__, __LINE__, ##__VA_ARGS__); ret = err_code; goto goto_tag; } } while (0)',
  '__containerof(ptr, type, member)': '((type *)__holder(ptr))',
  // FreeRTOSConfig.h: programs give lists this length.
  configMAX_TASK_NAME_LEN: '16',
  // esp_assert.h
  ESP_STATIC_ASSERT: 'static_assert',
  _Static_assert: 'static_assert',
  // assert.h, which esp_err.h brings along
  'assert(x)': '((x) ? (void)0 : __assert_func(__FILE__, __LINE__, __FUNCTION__, #x))',
  MACSTR: '"%02x:%02x:%02x:%02x:%02x:%02x"',
  'MAC2STR(a)': '(a)[0], (a)[1], (a)[2], (a)[3], (a)[4], (a)[5]',
};

/** What `#if` can ask for, and what has to be written out in place, on a board with this chip. */
export const idfMacros = (model: string): Record<string, string> => ({
  ...CHECKS,
  ...NET_MACROS,
  ...cardMacros(model),
  ...LCD_MACROS,
  ...MCPWM_MACROS,
  ...oldMacros(model),
  ...capsOf(model),
  ...socMacros(model),
  ...touchMacros(model), ...i2sMacros(model),
  // iot_servo.h of the component espressif/servo
  'SERVO_CONFIG_DEFAULT(mode, timer, chan, pin)': '{ .max_angle = 180, .min_width_us = 500, .max_width_us = 2500, .freq = 50, .speed_mode = (mode), .timer_number = (timer), .channel = (chan), .gpio_num = (pin) }',
  // driver/rmt_encoder.h: in front of a function that fills the memory of the channel
  RMT_ENCODER_FUNC_ATTR: '',
  CONFIG_IDF_TARGET: `"${model.replace('-', '')}"`,
  [`CONFIG_IDF_TARGET_${model.replace('-', '').toUpperCase()}`]: '1',
  ESP_IDF_VERSION_MAJOR: String(VERSION[0]),
  ESP_IDF_VERSION_MINOR: String(VERSION[1]),
  ESP_IDF_VERSION_PATCH: String(VERSION[2]),
  ESP_IDF_VERSION: String(VERSION.reduce((sum, n) => sum * 256 + n, 0)),
  'ESP_IDF_VERSION_VAL(major, minor, patch)': '(((major) << 16) | ((minor) << 8) | (patch))',
  ESP_PLATFORM: '1',
  'BIT(n)': '(1UL << (n))',
  'BIT64(n)': '(1ULL << (n))',
  'UART_HW_FIFO_LEN(n)': '128',
  ...(['esp32', 'esp32-s2'].includes(model) ? { ADC_CALI_SCHEME_LINE_FITTING_SUPPORTED: '1' } : { ADC_CALI_SCHEME_CURVE_FITTING_SUPPORTED: '1' }),
  IDF_VER: `"v${VERSION.join('.')}"`,
});
