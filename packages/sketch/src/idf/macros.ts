/** Macros of the headers for the network and the files that a program has to have written out in place. */
export const NET_MACROS: Record<string, string> = {
  // Programs write these as the length of a list, which has to be known before the headers are read.
  ESP_VFS_PATH_MAX: '15',
  INET_ADDRSTRLEN: '16',
  INET6_ADDRSTRLEN: '46',
  IP4ADDR_STRLEN_MAX: '16',
  IP6ADDR_STRLEN_MAX: '46',
  IPADDR_STRLEN_MAX: '46',
  MAX_SSID_LEN: '32',
  MAX_PASSPHRASE_LEN: '64',
  ESP_NOW_ETH_ALEN: '6',
  ESP_NOW_KEY_LEN: '16',
  HTTPD_MAX_REQ_HDR_LEN: 'CONFIG_HTTPD_MAX_REQ_HDR_LEN',
  HTTPD_MAX_URI_LEN: 'CONFIG_HTTPD_MAX_URI_LEN',
  CONFIG_HTTPD_MAX_REQ_HDR_LEN: '1024',
  CONFIG_HTTPD_MAX_URI_LEN: '512',
  ESP_ROM_MD5_DIGEST_LEN: '16',
  'ESP_EVENT_DECLARE_BASE(id)': 'extern esp_event_base_t const id',
  'ESP_EVENT_DEFINE_BASE(id)': 'esp_event_base_t const id = #id',
  // esp_netif_ip_addr.h
  IPSTR: '"%d.%d.%d.%d"',
  'IP2STR(ip)': 'esp_ip4_addr1_16(ip), esp_ip4_addr2_16(ip), esp_ip4_addr3_16(ip), esp_ip4_addr4_16(ip)',
  'esp_ip4_addr_get_byte(ip, n)': '((uint8_t)((ip)->addr >> (8 * (n))))',
  ...Object.fromEntries([1, 2, 3, 4].flatMap((n) => [[`esp_ip4_addr${n}(ip)`, `esp_ip4_addr_get_byte(ip, ${n - 1})`], [`esp_ip4_addr${n}_16(ip)`, `((uint16_t)esp_ip4_addr_get_byte(ip, ${n - 1}))`]])),
  IPV6STR: '"%04x:%04x:%04x:%04x:%04x:%04x:%04x:%04x"',
  'IPV62STR(ip)': '(unsigned)((esp_netif_htonl((ip).addr[0]) >> 16) & 0xffff), (unsigned)(esp_netif_htonl((ip).addr[0]) & 0xffff), (unsigned)((esp_netif_htonl((ip).addr[1]) >> 16) & 0xffff), (unsigned)(esp_netif_htonl((ip).addr[1]) & 0xffff), (unsigned)((esp_netif_htonl((ip).addr[2]) >> 16) & 0xffff), (unsigned)(esp_netif_htonl((ip).addr[2]) & 0xffff), (unsigned)((esp_netif_htonl((ip).addr[3]) >> 16) & 0xffff), (unsigned)(esp_netif_htonl((ip).addr[3]) & 0xffff)',
  'esp_netif_htonl(x)': '((((x) & 0xffUL) << 24) | (((x) & 0xff00UL) << 8) | (((x) & 0xff0000UL) >> 8) | (((x) & 0xff000000UL) >> 24))',
  'esp_netif_ip4_makeu32(a, b, c, d)': '(((uint32_t)((a) & 0xff) << 24) | ((uint32_t)((b) & 0xff) << 16) | ((uint32_t)((c) & 0xff) << 8) | (uint32_t)((d) & 0xff))',
  'ESP_IP4TOUINT32(a, b, c, d)': 'esp_netif_ip4_makeu32(a, b, c, d)',
  'ESP_IP4TOADDR(a, b, c, d)': 'esp_netif_ip4_makeu32(d, c, b, a)',
  'ESP_IP4ADDR_INIT(a, b, c, d)': '{ .u_addr = { .ip4 = { .addr = ESP_IP4TOADDR(a, b, c, d) } }, .type = ESP_IPADDR_TYPE_V4 }',
  // lwip/ip4_addr.h and lwip/ip_addr.h
  'IP4_ADDR(ipaddr, a, b, c, d)': '(ipaddr)->addr = ESP_IP4TOADDR(a, b, c, d)',
  'ip4_addr_get_u32(ipaddr)': '((ipaddr)->addr)',
  'ip4_addr_set_u32(ipaddr, n)': '((ipaddr)->addr = (n))',
  ...Object.fromEntries([1, 2, 3, 4].flatMap((n) => [[`ip4_addr${n}(ip)`, `esp_ip4_addr_get_byte(ip, ${n - 1})`], [`ip4_addr${n}_16(ip)`, `esp_ip4_addr${n}_16(ip)`]])),
  'inet_addr_to_ip4addr(target, source)': '((target)->addr = (source)->s_addr)',
  'inet_addr_from_ip4addr(target, source)': '((target)->s_addr = (source)->addr)',
  'ip_2_ip4(ip)': '(&((ip)->u_addr.ip4))',
  'IP_IS_V4(ip)': '((ip)->type == 0)',
  // lwip/netdb.h
  h_addr: 'h_addr_list[0]',
  // errno.h
  errno: '(*__errno())',
  // esp_wifi.h
  'WIFI_SCAN_PARAMS_DEFAULT_CONFIG()': '{ .scan_time.active.min = 0, .scan_time.active.max = 120, .scan_time.passive = 360, .home_chan_dwell_time = 30 }',
  // stdatomic.h and stdnoreturn.h
  'ATOMIC_VAR_INIT(value)': '(value)',
  ATOMIC_FLAG_INIT: '{ 0 }',
  _Atomic: '',
  noreturn: '',
  // lwip/inet.h
  s6_addr: 'un.u8_addr',
  // nvs_flash.h
  NVS_DEFAULT_PART_NAME: '"nvs"',
  // esp_http_server.h
  HTTPD_200: '"200 OK"',
  HTTPD_204: '"204 No Content"',
  HTTPD_207: '"207 Multi-Status"',
  HTTPD_400: '"400 Bad Request"',
  HTTPD_404: '"404 Not Found"',
  HTTPD_408: '"408 Request Timeout"',
  HTTPD_500: '"500 Internal Server Error"',
  HTTPD_TYPE_JSON: '"application/json"',
  HTTPD_TYPE_TEXT: '"text/html"',
  HTTPD_TYPE_OCTET: '"application/octet-stream"',
  // cJSON.h
  'cJSON_ArrayForEach(element, array)': 'for (element = (array != NULL) ? (array)->child : NULL; element != NULL; element = element->next)',
  'cJSON_SetIntValue(object, number)': '((object) ? (object)->valueint = (object)->valuedouble = (number) : (number))',
  'cJSON_SetNumberValue(object, number)': '((object != NULL) ? cJSON_SetNumberHelper(object, (double)number) : (number))',
  'cJSON_SetBoolValue(object, boolValue)': '((object != NULL && ((object)->type & (cJSON_False | cJSON_True))) ? (object)->type = ((object)->type & (~(cJSON_False | cJSON_True))) | ((boolValue) ? cJSON_True : cJSON_False) : cJSON_Invalid)',
  // ping/ping_sock.h
  'ESP_PING_DEFAULT_CONFIG()': '{ .count = 5, .interval_ms = 1000, .timeout_ms = 1000, .data_size = 64, .tos = 0, .ttl = 64, .target_addr = { .u_addr = { .ip4 = { .addr = 0 } }, .type = 0 }, .task_stack_size = 2560, .task_prio = 2, .interface = 0 }',
  // protocol_examples_common.h
  EXAMPLE_NETIF_DESC_STA: '"example_netif_sta"',
  EXAMPLE_INTERFACE: 'get_example_netif_from_desc(EXAMPLE_NETIF_DESC_STA)',
  'get_example_netif()': 'get_example_netif_from_desc(EXAMPLE_NETIF_DESC_STA)',
  'example_configure_stdin_stdout()': 'ESP_OK',
  // What menuconfig gives a project that did not change it.
  CONFIG_LWIP_IPV4: '1',
  CONFIG_EXAMPLE_CONNECT_WIFI: '1',
  CONFIG_EXAMPLE_CONNECT_IPV4: '1',
  // sys/stat.h
  'S_ISREG(mode)': '(((mode) & 0170000) == 0100000)',
  'S_ISDIR(mode)': '(((mode) & 0170000) == 0040000)',
  // The places for files. What menuconfig gives a project that did not change it.
  CONFIG_SPIFFS_OBJ_NAME_LEN: '32',
  CONFIG_SPIFFS_MAX_PARTITIONS: '3',
  CONFIG_LITTLEFS_OBJ_NAME_LEN: '64',
  CONFIG_FATFS_MAX_LFN: '255',
  CONFIG_WL_SECTOR_SIZE: '4096',
  'VFS_FAT_MOUNT_DEFAULT_CONFIG()': '{ .format_if_mount_failed = false, .max_files = 5, .allocation_unit_size = 0, .disk_status_check_enable = false, .use_one_fat = false }',
  // esp_sntp.h and esp_netif_sntp.h. The number of servers is a choice of the project.
  CONFIG_LWIP_SNTP_MAX_SERVERS: '1',
  SNTP_MAX_SERVERS: 'CONFIG_LWIP_SNTP_MAX_SERVERS',
  'ESP_SNTP_SERVER_LIST(...)': '{ __VA_ARGS__ }',
  'ESP_NETIF_SNTP_DEFAULT_CONFIG_MULTIPLE(servers_in_list, list_of_servers)': '{ .smooth_sync = false, .server_from_dhcp = false, .wait_for_sync = true, .start = true, .sync_cb = NULL, .renew_servers_after_new_IP = false, .ip_event_to_renew = IP_EVENT_STA_GOT_IP, .index_of_first_server = 0, .num_of_servers = (servers_in_list), .servers = list_of_servers, .__most = CONFIG_LWIP_SNTP_MAX_SERVERS }',
  'ESP_NETIF_SNTP_DEFAULT_CONFIG(server)': 'ESP_NETIF_SNTP_DEFAULT_CONFIG_MULTIPLE(1, {server})',
};
/** sys/param.h, for programs with app_main(). Sketches often have functions of their own with these names. */
export const PARAM_MACROS: Record<string, string> = { 'MIN(a, b)': '(((a) < (b)) ? (a) : (b))', 'MAX(a, b)': '(((a) > (b)) ? (a) : (b))' };
/** driver/sdspi_host.h and driver/sdmmc_host.h. The bus and the pins are others on each chip. */
const SLOT_PINS: Record<string, number[]> = {
  // Clock, command and eight lines for data of slot 0. The first ESP32 does not look at them, and slot 1 has pins of its own.
  esp32: [6, 11, 7, 8, 9, 10, 16, 17, 5, 18],
  'esp32-s3': [14, 15, 2, 4, 12, 13, 33, 34, 35, 36],
  'esp32-p4': [43, 44, 39, 40, 41, 42, 45, 46, 47, 48],
};
const SLOT_LINES = ['clk', 'cmd', 'd0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'];
export function cardMacros(model: string): Record<string, string> {
  const host = model === 'esp32-s2' ? 'SPI3_HOST' : 'SPI2_HOST';
  const pins = SLOT_PINS[model];
  return {
    SDSPI_DEFAULT_HOST: host,
    SDSPI_DEFAULT_DMA: ['esp32', 'esp32-s2'].includes(model) ? host : 'SPI_DMA_CH_AUTO',
    'SDSPI_HOST_DEFAULT()': `{ .flags = SDMMC_HOST_FLAG_SPI | SDMMC_HOST_FLAG_DEINIT_ARG, .slot = ${host}, .max_freq_khz = SDMMC_FREQ_DEFAULT, .io_voltage = 3.3f }`,
    'SDSPI_DEVICE_CONFIG_DEFAULT()': `{ .host_id = ${host}, .gpio_cs = GPIO_NUM_13, .gpio_cd = SDSPI_SLOT_NO_CD, .gpio_wp = SDSPI_SLOT_NO_WP, .gpio_int = GPIO_NUM_NC, .gpio_wp_polarity = SDSPI_IO_ACTIVE_LOW }`,
    ...(pins && {
      'SDMMC_HOST_DEFAULT()': '{ .flags = SDMMC_HOST_FLAG_8BIT | SDMMC_HOST_FLAG_4BIT | SDMMC_HOST_FLAG_1BIT | SDMMC_HOST_FLAG_DDR | SDMMC_HOST_FLAG_DEINIT_ARG, .slot = SDMMC_HOST_SLOT_1, .max_freq_khz = SDMMC_FREQ_DEFAULT, .io_voltage = 3.3f }',
      'SDMMC_SLOT_CONFIG_DEFAULT()': `{ ${pins.map((n, i) => `.${SLOT_LINES[i]} = GPIO_NUM_${n}`).join(', ')}, .cd = SDMMC_SLOT_NO_CD, .wp = SDMMC_SLOT_NO_WP, .width = SDMMC_SLOT_WIDTH_DEFAULT, .flags = 0 }`,
    }),
  };
}
