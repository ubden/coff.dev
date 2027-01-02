import { CHIPS } from './soc.ts';

/** The settings of a project, as menuconfig has them: what the kit begins with, what `Kconfig` files of the project offer, and what somebody chose in `sdkconfig`. */

type Names = Record<string, string>;
export type Files = readonly { name: string; text: string }[];

const on = (names: string): Names => Object.fromEntries(names.split(' ').map((name) => [name, '1']));

/** What a fresh project of ESP-IDF 5.5 has, without `CONFIG_`: the settings that programs read. IPv6 and Bluetooth are not here, so they are off. */
function fresh(model: string): Names {
  const chip = model.replace('-', '');
  const risc = !['esp32', 'esp32s2', 'esp32s3'].includes(chip);
  const two = ['esp32', 'esp32s3', 'esp32p4'].includes(chip);
  const mhz = ({ esp32h2: 96, esp32p4: 360, esp32c2: 120 } as Record<string, number>)[chip] ?? 160;
  const crystal = (CHIPS[chip]?.crystal ?? 40e6) / 1e6;
  const usb = risc ? chip !== 'esp32c2' : chip === 'esp32s3';
  return {
    IDF_TARGET_ARCH: risc ? '"riscv"' : '"xtensa"', [`IDF_TARGET_ARCH_${risc ? 'RISCV' : 'XTENSA'}`]: '1',
    FREERTOS_HZ: '100', FREERTOS_NUMBER_OF_CORES: two ? '2' : '1', ...(!two && { FREERTOS_UNICORE: '1' }),
    FREERTOS_MAX_TASK_NAME_LEN: '16', FREERTOS_IDLE_TASK_STACKSIZE: '1536', FREERTOS_THREAD_LOCAL_STORAGE_POINTERS: '1', FREERTOS_TASK_NOTIFICATION_ARRAY_ENTRIES: '1', FREERTOS_ISR_STACKSIZE: '1536',
    FREERTOS_TIMER_TASK_PRIORITY: '1', FREERTOS_TIMER_TASK_STACK_DEPTH: '2048', FREERTOS_TIMER_QUEUE_LENGTH: '10', FREERTOS_NO_AFFINITY: '0x7FFFFFFF',
    ...on('FREERTOS_CHECK_STACKOVERFLOW_CANARY FREERTOS_USE_TIMERS FREERTOS_SUPPORT_STATIC_ALLOCATION'),
    ESP_DEFAULT_CPU_FREQ_MHZ: String(mhz), [`ESP_DEFAULT_CPU_FREQ_MHZ_${mhz}`]: '1', XTAL_FREQ: String(crystal), [`XTAL_FREQ_${crystal}`]: '1',
    ESP_MAIN_TASK_STACK_SIZE: '3584', ESP_MAIN_TASK_AFFINITY: '0x0', ESP_MAIN_TASK_AFFINITY_CPU0: '1', ESP_SYSTEM_EVENT_QUEUE_SIZE: '32', ESP_SYSTEM_EVENT_TASK_STACK_SIZE: '2304', ESP_MINIMAL_SHARED_STACK_SIZE: '2048', ESP_IPC_TASK_STACK_SIZE: chip === 'esp32s3' ? '1280' : '1024',
    ESP_TIMER_TASK_STACK_SIZE: '3584', ...on('ESP_SYSTEM_PANIC_PRINT_REBOOT ESP_EVENT_POST_FROM_ISR ESP_EVENT_POST_FROM_IRAM_ISR'),
    ...on('ESP_INT_WDT ESP_TASK_WDT_EN ESP_TASK_WDT_INIT ESP_TASK_WDT_CHECK_IDLE_TASK_CPU0'), ...(two && on('ESP_INT_WDT_CHECK_CPU1 ESP_TASK_WDT_CHECK_IDLE_TASK_CPU1')), ESP_INT_WDT_TIMEOUT_MS: '300', ESP_TASK_WDT_TIMEOUT_S: '5',
    ...on('ESP_CONSOLE_UART_DEFAULT ESP_CONSOLE_UART'), ESP_CONSOLE_UART_NUM: '0', ESP_CONSOLE_ROM_SERIAL_PORT_NUM: '0', ESP_CONSOLE_UART_BAUDRATE: '115200', ...(usb && on('ESP_CONSOLE_SECONDARY_USB_SERIAL_JTAG ESP_CONSOLE_USB_SERIAL_JTAG_ENABLED')),
    LOG_DEFAULT_LEVEL: '3', LOG_DEFAULT_LEVEL_INFO: '1', LOG_MAXIMUM_LEVEL: '3', LOG_MAXIMUM_EQUALS_DEFAULT: '1', ...on('LOG_TIMESTAMP_SOURCE_RTOS LOG_VERSION_1'), LOG_VERSION: '1',
    ...on('COMPILER_OPTIMIZATION_DEBUG COMPILER_OPTIMIZATION_ASSERTIONS_ENABLE HEAP_POISONING_DISABLED'), COMPILER_OPTIMIZATION_ASSERTION_LEVEL: '2',
    ...on('VFS_SUPPORT_IO VFS_SUPPORT_DIR VFS_SUPPORT_SELECT VFS_SUPPORT_TERMIOS VFS_INITIALIZE_DEV_NULL'), VFS_MAX_COUNT: '8',
    PARTITION_TABLE_SINGLE_APP: '1', PARTITION_TABLE_FILENAME: '"partitions_singleapp.csv"', PARTITION_TABLE_CUSTOM_FILENAME: '"partitions.csv"', PARTITION_TABLE_OFFSET: '0x8000', PARTITION_TABLE_MD5: '1',
    ESPTOOLPY_FLASHSIZE: '"2MB"', ESPTOOLPY_FLASHSIZE_2MB: '1', ESPTOOLPY_FLASHMODE: '"dio"', ESPTOOLPY_FLASHMODE_DIO: '1',
    FATFS_VOLUME_COUNT: '2', FATFS_LFN_NONE: '1', FATFS_SECTOR_4096: '1', FATFS_CODEPAGE: '437', FATFS_CODEPAGE_437: '1', FATFS_TIMEOUT_MS: '10000', FATFS_PER_FILE_CACHE: '1',
    WL_SECTOR_SIZE: '4096', WL_SECTOR_SIZE_4096: '1', SPIFFS_MAX_PARTITIONS: '3', SPIFFS_PAGE_SIZE: '256', SPIFFS_OBJ_NAME_LEN: '32', SPIFFS_META_LENGTH: '4', ...on('SPIFFS_CACHE SPIFFS_USE_MAGIC SPIFFS_USE_MAGIC_LENGTH SPIFFS_USE_MTIME'),
    ESP_PHY_MAX_WIFI_TX_POWER: '20', ESP_PHY_MAX_TX_POWER: '20',
    ...(chip !== 'esp32h2' && chip !== 'esp32p4' && {
      ...on('ESP_WIFI_ENABLED ESP_WIFI_NVS_ENABLED ESP_WIFI_DYNAMIC_TX_BUFFER ESP_WIFI_AMPDU_TX_ENABLED ESP_WIFI_AMPDU_RX_ENABLED ESP_WIFI_IRAM_OPT ESP_WIFI_RX_IRAM_OPT ESP_WIFI_ENABLE_WPA3_SAE ESP_WIFI_ENABLE_SAE_H2E ESP_WIFI_ENABLE_SAE_PK ESP_WIFI_SOFTAP_SAE_SUPPORT ESP_WIFI_ENABLE_WPA3_OWE_STA ESP_WIFI_STA_DISCONNECTED_PM_ENABLE ESP_WIFI_GMAC_SUPPORT ESP_WIFI_SOFTAP_SUPPORT ESP_WIFI_MBEDTLS_CRYPTO'),
      ...(['esp32c5', 'esp32c6', 'esp32c61'].includes(chip) && { ESP_WIFI_BSS_MAX_IDLE_SUPPORT: '1' }),
      ESP_WIFI_STATIC_RX_BUFFER_NUM: '10', ESP_WIFI_DYNAMIC_RX_BUFFER_NUM: '32', ESP_WIFI_DYNAMIC_TX_BUFFER_NUM: '32', ESP_WIFI_TX_BUFFER_TYPE: '1', ESP_WIFI_TX_BA_WIN: '6', ESP_WIFI_RX_BA_WIN: '6', ESP_WIFI_MGMT_SBUF_NUM: '32', ESP_WIFI_SOFTAP_BEACON_MAX_LEN: '752', ESP_WIFI_ESPNOW_MAX_ENCRYPT_NUM: chip === 'esp32c2' ? '2' : '7',
    }),
    ...on('ESP_NETIF_TCPIP_LWIP ESP_NETIF_REPORT_DATA_TRAFFIC LWIP_ENABLE LWIP_IPV4 LWIP_SO_REUSE LWIP_SO_REUSE_RXTOALL LWIP_DHCPS LWIP_DHCP_DOES_ARP_CHECK'), ESP_NETIF_IP_LOST_TIMER_INTERVAL: '120',
    LWIP_LOCAL_HOSTNAME: '"espressif"', LWIP_MAX_SOCKETS: '10', LWIP_TCP_MSS: '1440', LWIP_TCP_SND_BUF_DEFAULT: '5760', LWIP_TCP_WND_DEFAULT: '5760', LWIP_TCP_RECVMBOX_SIZE: '6', LWIP_UDP_RECVMBOX_SIZE: '6', LWIP_TCPIP_RECVMBOX_SIZE: '32', LWIP_TCPIP_TASK_PRIO: '18', LWIP_TCPIP_TASK_STACK_SIZE: '3072',
    LWIP_SNTP_MAX_SERVERS: '1', LWIP_SNTP_UPDATE_DELAY: '3600000', LWIP_DHCPS_LEASE_UNIT: '60', LWIP_DHCPS_MAX_STATION_NUM: '8',
    HTTPD_MAX_REQ_HDR_LEN: '1024', HTTPD_MAX_URI_LEN: '512', HTTPD_ERR_RESP_NO_DELAY: '1', HTTPD_PURGE_BUF_LEN: '32', HTTPD_SERVER_EVENT_POST_TIMEOUT: '2000',
    ESP_HTTP_CLIENT_ENABLE_HTTPS: '1', ESP_TLS_USING_MBEDTLS: '1',
    ...on('MBEDTLS_CERTIFICATE_BUNDLE MBEDTLS_CERTIFICATE_BUNDLE_DEFAULT_FULL MBEDTLS_HAVE_TIME MBEDTLS_TLS_CLIENT MBEDTLS_TLS_SERVER MBEDTLS_TLS_ENABLED MBEDTLS_SSL_PROTO_TLS1_2'),
    ...on('MQTT_PROTOCOL_311 MQTT_TRANSPORT_SSL MQTT_TRANSPORT_WEBSOCKET MQTT_TRANSPORT_WEBSOCKET_SECURE'),
  };
}

const LEVELS = ['NONE', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'VERBOSE'];
/** Of these settings one holds at a time. `also`: what follows from it. */
const ONE_OF: readonly (readonly [names: RegExp, also?: (choice: string) => Names])[] = [
  [/^LOG_DEFAULT_LEVEL_(NONE|ERROR|WARN|INFO|DEBUG|VERBOSE)$/, (level) => ({ LOG_DEFAULT_LEVEL: String(LEVELS.indexOf(level)) })],
  [/^LOG_MAXIMUM_(EQUALS_DEFAULT|LEVEL_(?:NONE|ERROR|WARN|INFO|DEBUG|VERBOSE))$/, (level) => ({ LOG_MAXIMUM_LEVEL: String(LEVELS.indexOf(level.slice(6))) })],
  [/^ESPTOOLPY_FLASHSIZE_(\d+MB)$/, (size) => ({ ESPTOOLPY_FLASHSIZE: `"${size}"` })],
  [/^ESPTOOLPY_FLASHMODE_(QIO|QOUT|DIO|DOUT|OPI)$/, (way) => ({ ESPTOOLPY_FLASHMODE: way === 'DOUT' || way === 'OPI' ? '"dout"' : '"dio"' })],
  [/^ESP_DEFAULT_CPU_FREQ_MHZ_(\d+)$/, (mhz) => ({ ESP_DEFAULT_CPU_FREQ_MHZ: mhz })],
  [/^PARTITION_TABLE_(SINGLE_APP|SINGLE_APP_LARGE|TWO_OTA|TWO_OTA_LARGE|CUSTOM)$/, (kind) => (kind === 'CUSTOM' ? {} : { PARTITION_TABLE_FILENAME: `"partitions_${kind.toLowerCase().replace('single_app', 'singleapp')}.csv"` })],
  [/^FATFS_LFN_(NONE|HEAP|STACK)$/, (kind): Names => (kind === 'NONE' ? {} : { FATFS_MAX_LFN: '255', FATFS_API_ENCODING_ANSI_OEM: '1' })],
  [/^FATFS_SECTOR_(512|4096)$/],
  [/^FATFS_CODEPAGE_(\d+)$/, (page) => ({ FATFS_CODEPAGE: page })],
  [/^WL_SECTOR_SIZE_(512|4096)$/, (size) => ({ WL_SECTOR_SIZE: size })],
  [/^ESP_CONSOLE_(UART_DEFAULT|USB_CDC|USB_SERIAL_JTAG|UART_CUSTOM|NONE)$/, (kind) => (kind.startsWith('UART') ? { ESP_CONSOLE_UART: '1' } : { ESP_CONSOLE_UART_NUM: '-1' })],
  [/^ESP_CONSOLE_SECONDARY_(NONE|USB_SERIAL_JTAG)$/],
  [/^COMPILER_OPTIMIZATION_(DEBUG|SIZE|PERF|NONE)$/],
  [/^ESP_MAIN_TASK_AFFINITY_(CPU0|CPU1|NO_AFFINITY)$/, (core) => ({ ESP_MAIN_TASK_AFFINITY: core === 'CPU0' ? '0x0' : core === 'CPU1' ? '0x1' : '0x7FFFFFFF' })],
  [/^ESP_SYSTEM_PANIC_(PRINT_HALT|PRINT_REBOOT|SILENT_REBOOT|GDBSTUB)$/],
  [/^FREERTOS_CHECK_STACKOVERFLOW_(NONE|PTRVAL|CANARY)$/],
  [/^MBEDTLS_CERTIFICATE_BUNDLE_DEFAULT_(FULL|CMN|NONE)$/],
];

/** One setting of a `Kconfig` file. */
interface Offer {
  name?: string;
  kind?: string;
  /** What has to hold, also for the menus and blocks around it. */
  needs: string[];
  defaults: [value: string, rule: string | undefined][];
  selects: [name: string, rule: string | undefined][];
  /** The choice that it is one of. */
  of?: Offer;
  all?: Offer[];
}
/** More lines than this no file of a project has. */
const MANY = 20_000;

/** Reads the files that say which settings a project has. */
function offered(files: Files): Offer[] {
  const found: Offer[] = [];
  for (const { text } of files.filter((f) => /(^|\/)Kconfig(\.projbuild)?$/.test(f.name))) {
    const around: { needs: string[]; choice?: Offer }[] = [{ needs: [] }];
    let now: Offer | undefined;
    /** How far in a text of help stands. It may begin with any word. */
    let help: number | undefined;
    const lines = text.replace(/\\\r?\n/g, ' ').split(/\r?\n/).slice(0, MANY);
    for (const line of lines) {
      if (!line.trim()) continue;
      const deep = /^\s*/.exec(line)![0].replaceAll('\t', '        ').length;
      if (help !== undefined) {
        if (help < 0) help = deep;
        if (deep >= help) continue;
        help = undefined;
      }
      const [, word, rest = ''] = /^\s*([\w-]+)\s*(.*?)\s*$/.exec(line.replace(/\s#\s.*$/, '')) ?? [];
      const inside = around.at(-1)!;
      const open = (more: Offer): void => void around.push({ needs: more.needs, ...(more.all && { choice: more }) });
      if (word === 'help' || word === '---help---') help = -1;
      else if (word === 'config' || word === 'menuconfig') {
        now = { name: rest, needs: [...inside.needs], defaults: [], selects: [], ...(inside.choice && { of: inside.choice }) };
        inside.choice?.all!.push(now);
        found.push(now);
      } else if (word === 'choice') {
        now = { ...(rest && { name: rest }), needs: [...inside.needs], defaults: [], selects: [], all: [] };
        found.push(now);
        open(now);
      } else if (word === 'menu') open((now = { needs: [...inside.needs], defaults: [], selects: [] }));
      else if (word === 'if') open((now = { needs: [...inside.needs, rest], defaults: [], selects: [] }));
      else if (word === 'endmenu' || word === 'endif' || word === 'endchoice') {
        if (around.length > 1) around.pop();
        now = undefined;
      } else if (now && /^(bool|int|hex|string|tristate)$/.test(word ?? '')) now.kind = word!;
      else if (now && word === 'depends') now.needs.push(rest.replace(/^on\s+/, ''));
      else if (now && (word === 'default' || word === 'def_bool' || word === 'select')) {
        const [, value = '', rule] = /^("(?:[^"\\]|\\.)*"|'[^']*'|\S+)(?:\s+if\s+(.+))?$/.exec(rest) ?? [];
        if (word === 'def_bool') now.kind = 'bool';
        if (value) (word === 'select' ? now.selects : now.defaults).push([value.replace(/^'(.*)'$/, '"$1"'), rule]);
      }
    }
  }
  return found;
}

/** Whether a rule such as `IDF_TARGET_ESP32 && !(SPIRAM || LOG_DEFAULT_LEVEL < 3)` holds. */
function holds(rule: string, value: (name: string) => string | undefined): boolean {
  const words = rule.match(/"[^"]*"|\w+|&&|\|\||!=|<=|>=|[!=<>()]/g) ?? [];
  let at = 0;
  const plain = (word: string): string => word.replace(/^"(.*)"$/, '$1');
  const term = (): boolean => {
    const word = words[at++];
    if (word === '!') return !term();
    if (word === '(') {
      const inner = either();
      at++;
      return inner;
    }
    if (word === undefined) return false;
    const own = /^("|\d)/.test(word) || word === 'y' || word === 'n' ? plain(word) : plain(value(word) ?? 'n').replace(/^1$/, 'y');
    if (!/^(!=|[<>]=?|=)$/.test(words[at] ?? '')) return own === 'y';
    const sign = words[at++]!;
    const next = words[at++] ?? '';
    const other = /^("|\d)/.test(next) || next === 'y' || next === 'n' ? plain(next) : plain(value(next) ?? 'n').replace(/^1$/, 'y');
    // A number that somebody set to 1 looks like a switch that is on.
    const [a, b] = [own, other].map((v) => Number(v === 'y' ? 1 : v));
    const same = own === other || a === b;
    return sign === '=' ? same : sign === '!=' ? !same : sign === '<' ? a! < b! : sign === '>' ? a! > b! : sign === '<=' ? a! <= b! : a! >= b!;
  };
  const both = (): boolean => {
    let yes = term();
    while (words[at] === '&&') {
      at++;
      yes = term() && yes;
    }
    return yes;
  };
  const either = (): boolean => {
    let yes = both();
    while (words[at] === '||') {
      at++;
      yes = both() || yes;
    }
    return yes;
  };
  return either();
}

/** The settings with `CONFIG_` in front. `set`: what the project says itself. `macros`: all of them, also what the kit begins with. `known`: macros of the board, among them the chip. */
export function settingsOf(files: Files, known: Names, model: string): { set: Names; macros: Names } {
  const kit = fresh(model);
  for (const [name, text] of Object.entries(known)) if (/^SOC_\w+$/.test(name)) kit[name] = text;
  const chosen = new Map<string, string | undefined>();
  const chip = model.replace('-', '');
  for (const name of ['sdkconfig.defaults', `sdkconfig.defaults.${chip}`, 'sdkconfig']) {
    const text = files.find((f) => f.name === name)?.text ?? '';
    for (const [, off, key, value] of text.matchAll(/^[ \t]*(?:#[ \t]*CONFIG_(\w+) is not set|CONFIG_(\w+)[ \t]*=[ \t]*(.*?))[ \t]*$/gm)) chosen.set(off ?? key!, off || value === 'n' ? undefined : value === 'y' ? '1' : value!);
  }
  const offers = offered(files);
  const set: Names = {};
  for (const [name, value] of chosen) if (value !== undefined) set[name] = value;
  const value = (name: string): string | undefined => (chosen.has(name) ? chosen.get(name) : (set[name] ?? kit[name] ?? known[`CONFIG_${name}`]));
  const may = (offer: Offer): boolean => offer.needs.every((rule) => holds(rule, value));
  const first = (offer: Offer): string | undefined => offer.defaults.find(([, rule]) => !rule || holds(rule, value))?.[0];
  /** Switches that are on because another one selects them, in this round and in the one before. */
  let [selected, before] = [new Set<string>(), new Set<string>()];
  const pull = (offer: Offer): void => {
    for (const [name, rule] of offer.selects) if (!rule || holds(rule, value)) selected.add(name);
  };
  const pick = (offer: Offer, text: string): void => {
    set[offer.name!] = text;
    pull(offer);
  };
  // One may ask for another one that stands further down.
  for (let round = 0; round < 3; round++) {
    [selected, before] = [new Set(), selected];
    for (const offer of offers) {
      if (offer.all) {
        const open = may(offer) ? offer.all.filter(may) : [];
        const now = offer.all.find((o) => chosen.get(o.name!)) ?? offer.all.find((o) => o.name === first(offer)) ?? open[0];
        for (const other of offer.all) if (other !== now || !may(offer)) delete set[other.name!];
        if (now && may(offer)) pick(now, '1');
      } else if (offer.name && !offer.of && (selected.has(offer.name) || before.has(offer.name))) pick(offer, '1');
      else if (offer.name && chosen.has(offer.name)) {
        if (chosen.get(offer.name) === '1') pull(offer);
      } else if (offer.name && !offer.of) {
        const text = may(offer) ? first(offer) : undefined;
        const bool = offer.kind === undefined ? /^"?[yn]"?$/.test(text ?? '') : offer.kind === 'bool';
        // The value of another setting.
        const own = text !== undefined && /^[A-Z_]\w*$/i.test(text) && !/^[yn]$/.test(text) ? (value(text) ?? (bool ? 'n' : text)) : text;
        if (bool ? /^("?y"?|1)$/.test(own ?? '') && text !== '1' : own !== undefined) pick(offer, bool ? '1' : own!);
        else if (offer.kind === 'string' && may(offer)) set[offer.name] ??= '""';
        else if (!bool || round) delete set[offer.name];
      }
    }
    for (const name of selected) set[name] ??= '1';
  }
  const all: Names = { ...kit };
  for (const [name, text] of chosen) if (text === undefined) delete all[name];
  for (const [names, also] of ONE_OF) {
    const one = Object.keys(set).find((name) => names.test(name));
    if (!one) continue;
    for (const name of Object.keys(all)) if (names.test(name)) delete all[name];
    Object.assign(all, also?.(names.exec(one)![1]!));
  }
  if (set['FREERTOS_UNICORE']) all['FREERTOS_NUMBER_OF_CORES'] = '1';
  Object.assign(all, set);
  if (all['LOG_MAXIMUM_EQUALS_DEFAULT']) all['LOG_MAXIMUM_LEVEL'] = all['LOG_DEFAULT_LEVEL']!;
  const named = (names: Names): Names => Object.fromEntries(Object.entries(names).map(([name, text]) => [`CONFIG_${name}`, text]));
  return { set: named(set), macros: named(all) };
}
