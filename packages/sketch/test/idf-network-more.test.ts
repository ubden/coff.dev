import { describe, expect, it } from 'vitest';
import { said, station } from './idf-station.ts';
import { ESP32, Lab, ROUTER } from './net-lab.ts';

/** Things that programs for ESP-IDF do on the network, as the projects of other people do them. */

const C6 = 'espressif/esp32-c6-devkitc-1';
const JOINS = `#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_wifi.h"
#include "nvs_flash.h"
#include "lwip/sockets.h"
#include "lwip/netdb.h"
`;
/** A program with the helper that the official examples join with. */
const helper = (work: string, heads = '') => `${JOINS}${heads}#include "protocol_examples_common.h"
void app_main(void) {
  ESP_ERROR_CHECK(nvs_flash_init()); ESP_ERROR_CHECK(esp_netif_init()); ESP_ERROR_CHECK(esp_event_loop_create_default());
  ESP_ERROR_CHECK(example_connect());
  ${work}
}`;
const HOME = { item: ROUTER, props: { name: 'myssid', password: 'mypassword' } };

describe('joining with the helper of the examples', () => {
  it('uses the names of its own settings, and writes what the real one writes', () => {
    const lab = new Lab({ u: { item: ESP32, source: helper('printf("in\\n");') }, r: HOME }).run(5);
    const text = lab.lines().join('\n');
    expect(text).toMatch(/example_connect: Start example_connect\./);
    expect(text).toMatch(/example_connect: Got IPv4 event: Interface "example_netif_sta" address: 192\.168\.1\.\d+/);
    expect(lab.lines().at(-1)).toBe('in');
  });
  it('other names stand in sdkconfig.defaults', () => {
    const files = [{ name: 'sdkconfig.defaults', text: 'CONFIG_EXAMPLE_WIFI_SSID="Coff-WiFi"\nCONFIG_EXAMPLE_WIFI_PASSWORD="coffcoff"\n' }];
    const lab = new Lab({ u: { item: ESP32, source: helper('printf("in\\n");'), files }, r: { item: ROUTER } }).run(5);
    expect(lab.lines().at(-1)).toBe('in');
  });
});

describe('a network of its own', () => {
  const OWN = `${JOINS}#include "esp_mac.h"
static void on(void *arg, esp_event_base_t base, int32_t id, void *data) {
  if (id == WIFI_EVENT_AP_STACONNECTED) { wifi_event_ap_staconnected_t *e = data; printf("guest " MACSTR " %d\\n", MAC2STR(e->mac), e->aid); }
}
void app_main(void) {
  nvs_flash_init(); esp_netif_init(); esp_event_loop_create_default(); esp_netif_create_default_wifi_ap();
  wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT(); esp_wifi_init(&cfg);
  esp_event_handler_instance_register(WIFI_EVENT, ESP_EVENT_ANY_ID, &on, NULL, NULL);
  wifi_config_t c = { .ap = { .ssid = "Shed", .ssid_len = 4, .channel = 6, .password = "shedshed", .max_connection = 2, .authmode = WIFI_AUTH_WPA3_PSK, .sae_pwe_h2e = WPA3_SAE_PWE_BOTH, .pmf_cfg = { .required = true }, .bss_max_idle_cfg = { .period = WIFI_AP_DEFAULT_MAX_IDLE_PERIOD, .protected_keep_alive = 1 } } };
  ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_AP)); ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_AP, &c)); ESP_ERROR_CHECK(esp_wifi_start());
}`;
  it('with the settings of a newer chip, and another board joins it', () => {
    const lab = new Lab({ u: { item: C6, source: OWN }, g: { item: ESP32, source: station('static void work(void) {}', { name: 'Shed', password: 'shedshed' }) } }).run(6);
    expect(lab.lines().filter((l) => l.startsWith('guest'))[0]).toMatch(/^guest ([0-9a-f]{2}:){5}[0-9a-f]{2} 1$/);
    expect(said(lab, 'g').join('\n')).toContain('got ip:192.168.4.2');
  });
});

describe('packets between two boards', () => {
  const SERVER = helper(`int s = socket(AF_INET, SOCK_DGRAM, IPPROTO_IP); struct sockaddr_in me = { .sin_family = AF_INET, .sin_port = htons(3333), .sin_addr.s_addr = htonl(INADDR_ANY) };
  bind(s, (struct sockaddr *)&me, sizeof(me)); char text[64]; struct sockaddr_storage from;
  socklen_t size = sizeof(from);
  int n = recvfrom(s, text, sizeof(text) - 1, 0, (struct sockaddr *)&from, &size); text[n] = 0; char who[20]; inet_ntoa_r(((struct sockaddr_in *)&from)->sin_addr, who, sizeof(who)); printf("%s from %s\\n", text, who);
  sendto(s, "fine", 4, 0, (struct sockaddr *)&from, sizeof(struct sockaddr_in));`);
  const CLIENT = helper(`struct addrinfo hints = { .ai_family = AF_INET, .ai_socktype = SOCK_DGRAM }, *to; vTaskDelay(100); printf("%d\\n", getaddrinfo("192.168.1.100", "3333", &hints, &to));
  int s = socket(to->ai_family, to->ai_socktype, 0); struct timeval t = { .tv_sec = 2 }; setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &t, sizeof(t));
  sendto(s, "hello", 5, 0, to->ai_addr, to->ai_addrlen); char text[20] = {0}; int n = recv(s, text, 19, 0); printf("%d %s\\n", n, text); n = recv(s, text, 19, 0); printf("%d %d\\n", n, errno == EAGAIN);`);
  it('the one that waits sees who sent it', () => {
    const lab = new Lab({ u: { item: ESP32, source: SERVER }, c: { item: ESP32, source: CLIENT }, r: HOME }).run(9);
    expect(lab.lines().at(-1)).toBe('hello from 192.168.1.101');
    expect(lab.lines('c').slice(-3)).toEqual(['0', '4 fine', '-1 1']);
  });
});

describe('the time from the network', () => {
  const ASK = (more = '') => helper(`esp_sntp_config_t c = ESP_NETIF_SNTP_DEFAULT_CONFIG("pool.ntp.org"); ${more} esp_netif_sntp_init(&c);
  printf("%s\\n", esp_err_to_name(esp_netif_sntp_sync_wait(pdMS_TO_TICKS(15000)))); setenv("TZ", "TRT-3", 1); tzset();
  time_t now; time(&now); struct tm t; localtime_r(&now, &t); printf("%d\\n", t.tm_year > 120); esp_netif_sntp_deinit();`, '#include <time.h>\n#include <sys/time.h>\n#include "esp_netif_sntp.h"\n#include "esp_sntp.h"\n');
  it('comes once, and a function of the program hears of it', () => {
    const source = ASK('c.sync_cb = told;').replace('void app_main', 'static void told(struct timeval *tv) { printf("told %d\\n", tv->tv_sec > 1600000000); }\nvoid app_main');
    expect(new Lab({ u: { item: ESP32, source }, r: HOME }).run(8).lines().filter((l) => !/^[IWE] \(/.test(l))).toEqual(expect.arrayContaining(['told 1', 'ESP_OK', '1']));
  });
  it('a clock that runs a little wrong is moved slowly', () => {
    const source = `${JOINS}#include <sys/time.h>\nvoid app_main(void) { struct timeval t = { .tv_sec = 1700000000 }, d = { .tv_sec = 1 }, left, now; settimeofday(&t, NULL); adjtime(&d, NULL); vTaskDelay(100); adjtime(NULL, &left); gettimeofday(&now, NULL); int ms = (int)(now.tv_sec - 1700000000) * 1000 + now.tv_usec / 1000; printf("%d %d\\n", (int)left.tv_sec * 1000 + (int)left.tv_usec / 1000, ms); }`;
    const [left, ms] = new Lab({ u: { item: ESP32, source } }).run(1.5).lines()[0]!.split(' ').map(Number);
    expect(left).toBeGreaterThan(950);
    expect(left).toBeLessThan(1000);
    expect(ms! - 1000 + left!).toBeCloseTo(1000, -2);
  });
});

describe('what a board in the simulator cannot do', () => {
  it('listening to the packets of others, and another address of its own', () => {
    const source = `${JOINS}#include "esp_mac.h"
static void heard(void *b, wifi_promiscuous_pkt_type_t t) { const wifi_promiscuous_pkt_t *p = b; printf("%d\\n", p->rx_ctrl.rssi); }
void app_main(void) { nvs_flash_init(); esp_event_loop_create_default(); wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT(); esp_wifi_init(&cfg); esp_wifi_set_mode(WIFI_MODE_NULL); uint8_t mac[6]; esp_read_mac(mac, ESP_MAC_BASE); mac[5]++; esp_base_mac_addr_set(mac); esp_wifi_start(); esp_wifi_set_promiscuous_rx_cb(&heard); printf("on\\n"); }`;
    const lab = new Lab({ u: { item: ESP32, source } }).run(1, false);
    expect(`${lab.board().problem?.text.en ?? ''} ${lab.notes()}`).toMatch(/packets/);
    expect(lab.notes()).toMatch(/MAC/);
    expect(lab.turkish()).toMatch(/MAC/);
  });
});
