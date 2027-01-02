import { describe, expect, test } from 'vitest';
import { station } from './idf-station.ts';
import { ESP32, Lab, ROUTER } from './net-lab.ts';
import { Trial } from './show.ts';

const C3 = 'espressif/esp32-c3-devkitm-1';
const idle = 'static void work(void) { }';
/** A program without a word about the network, and then these lines. */
const app = (lines: string, more = ''): string => `
#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_wifi.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "nvs_flash.h"
${more}
void app_main(void)
{
${lines}
}
`;
const UP = `    ESP_ERROR_CHECK(nvs_flash_init());
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());`;
const INIT = `    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&cfg));`;

describe('a station', () => {
  test('joins with an event group, and asks the network what it is', () => {
    const lab = new Lab({ u: { item: ESP32, source: station(`
static void work(void)
{
    wifi_ap_record_t ap;
    ESP_ERROR_CHECK(esp_wifi_sta_get_ap_info(&ap));
    printf("%s channel %d auth %d strong %d\\n", (char *)ap.ssid, ap.primary, ap.authmode, ap.rssi > -70);
    esp_netif_ip_info_t ip;
    ESP_ERROR_CHECK(esp_netif_get_ip_info(netif, &ip));
    char text[16];
    printf("gw %s mask " IPSTR " key %s\\n", esp_ip4addr_ntoa(&ip.gw, text, sizeof(text)), IP2STR(&ip.netmask), esp_netif_get_ifkey(netif));
    esp_netif_dns_info_t dns;
    ESP_ERROR_CHECK(esp_netif_get_dns_info(netif, ESP_NETIF_DNS_MAIN, &dns));
    printf("dns " IPSTR "\\n", IP2STR(&dns.ip.u_addr.ip4));
    printf("again: %s\\n", esp_err_to_name(esp_wifi_connect()));
    ESP_ERROR_CHECK(esp_wifi_disconnect());
}`, { retries: 0 }) } });
    lab.run(4);
    const text = lab.lines().join('\n');
    expect(text).toMatch(/I \(\d+\) wifi: mode : sta \(([0-9a-f]{2}:){5}[0-9a-f]{2}\)/);
    expect(text).toMatch(/wifi: state: init -> auth \(b0\)\n.*state: auth -> assoc \(0\)\n.*state: assoc -> run \(10\)\n.*connected with Coff-WiFi, aid = 1, channel 6, BW20/);
    expect(text).toContain('esp_netif_handlers: sta ip: 192.168.1.100, mask: 255.255.255.0, gw: 192.168.1.1');
    expect(text).toContain('app: got ip:192.168.1.100');
    expect(text).toContain('Coff-WiFi channel 6 auth 3 strong 1');
    expect(text).toContain('gw 192.168.1.1 mask 255.255.255.0 key WIFI_STA_DEF\ndns 192.168.1.1');
    expect(text).toContain('again: ESP_ERR_WIFI_CONN');
    expect(text).toContain('lost Coff-WiFi, reason 8');
    expect(lab.notes()).toBe('');
  });

  test('takes the wrong password and a missing network for what they are, and only tries again when the program says so', () => {
    const wrong = new Lab({ u: { item: ESP32, source: station(idle, { password: 'notright1', retries: 2 }) } }).run(16);
    expect(wrong.lines().filter((l) => l.includes('reason 15'))).toHaveLength(3);
    expect(wrong.lines().at(-1)).toContain('no way into Coff-WiFi');
    expect(wrong.notes()).toContain('The password for the network "Coff-WiFi" is wrong. Here it is "coffcoff".');
    const gone = new Lab({ u: { item: ESP32, source: station(idle, { name: 'Attic', retries: 1 }) }, r: { item: ROUTER, props: { name: 'Garden', password: 'greengreen' } } }).run(8);
    expect(gone.lines().filter((l) => l.includes('lost Attic, reason 201'))).toHaveLength(2);
    expect(gone.turkish()).toContain('"Attic" adında bir ağ burada yok.');
  });

  test('hears that the router has gone, and is back with it', () => {
    const props = { name: 'Garden', password: 'greengreen' };
    const lab = new Lab({ u: { item: ESP32, source: station(idle, { name: 'Garden', password: 'greengreen', retries: 99 }) }, r: { item: ROUTER, props } }).run(3);
    expect(lab.lines().join('\n')).toContain('connected with Garden');
    lab.sense('r', { unplugged: 1 }).run(12);
    expect(lab.lines().join('\n')).toMatch(/state: run -> init \(c800\)\n.*lost Garden, reason 200[\s\S]*lost Garden, reason 201/);
    const before = lab.lines().length;
    lab.sense('r', { unplugged: 0 }).run(8);
    expect(lab.lines().slice(before).join('\n')).toContain('got ip:');
  });

  test('with an address of its own asks nobody for one', () => {
    const lab = new Lab({ u: { item: C3, source: station(`
static void work(void)
{
    esp_netif_ip_info_t ip;
    esp_netif_get_ip_info(netif, &ip);
    printf("static " IPSTR "\\n", IP2STR(&ip.ip));
    const char *name;
    esp_netif_get_hostname(netif, &name);
    printf("name %s\\n", name);
}`, { before: `
    esp_netif_ip_info_t own = { 0 };
    own.ip.addr = esp_ip4addr_aton("192.168.1.50");
    own.netmask.addr = ESP_IP4TOADDR(255, 255, 255, 0);
    esp_netif_set_ip4_addr(&own.gw, 192, 168, 1, 1);
    printf("too early: %s\\n", esp_err_to_name(esp_netif_set_ip_info(netif, &own)));
    ESP_ERROR_CHECK(esp_netif_dhcpc_stop(netif));
    printf("twice: %s\\n", esp_err_to_name(esp_netif_dhcpc_stop(netif)));
    ESP_ERROR_CHECK(esp_netif_set_ip_info(netif, &own));
    esp_netif_dns_info_t dns = { .ip = { .u_addr = { .ip4 = { .addr = ESP_IP4TOADDR(8, 8, 8, 8) } }, .type = ESP_IPADDR_TYPE_V4 } };
    ESP_ERROR_CHECK(esp_netif_set_dns_info(netif, ESP_NETIF_DNS_MAIN, &dns));
    ESP_ERROR_CHECK(esp_netif_set_hostname(netif, "window"));` }) } }).run(3);
    const text = lab.lines().join('\n');
    expect(text).toContain('too early: ESP_ERR_ESP_NETIF_DHCP_NOT_STOPPED\ntwice: ESP_ERR_ESP_NETIF_DHCP_ALREADY_STOPPED');
    expect(text).toContain('static 192.168.1.50\nname window');
    const host = lab.net.boards.find((h) => h.uid === 'u')!;
    expect([host.link?.ip, host.name, host.ways?.names]).toEqual(['192.168.1.50', 'window', '8.8.8.8']);
  });

  test('keeps the network over a restart, as the driver stores it in the flash', () => {
    const lab = new Lab({ u: { item: ESP32, source: app(`${UP}
    esp_netif_create_default_wifi_sta();
${INIT}
    wifi_config_t c;
    ESP_ERROR_CHECK(esp_wifi_get_config(WIFI_IF_STA, &c));
    printf("knows '%s'\\n", (char *)c.sta.ssid);
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    if (c.sta.ssid[0] == 0) {
        wifi_config_t own = { .sta = { .ssid = "Coff-WiFi", .password = "coffcoff" } };
        ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &own));
        esp_restart();
    }
    ESP_ERROR_CHECK(esp_wifi_start());
    ESP_ERROR_CHECK(esp_wifi_connect());
    vTaskDelay(pdMS_TO_TICKS(1500));
    wifi_ap_record_t ap;
    printf("joined %s\\n", esp_wifi_sta_get_ap_info(&ap) == ESP_OK ? (char *)ap.ssid : "nothing");`) } }).run(3);
    expect(lab.lines().filter((l) => /^(knows|joined)/.test(l))).toEqual(["knows ''", "knows 'Coff-WiFi'", 'joined Coff-WiFi']);
  });
  test('is in a network and has one of its own at the same time', () => {
    const lab = new Lab({ u: { item: ESP32, source: app(`${UP}
    esp_netif_t *sta = esp_netif_create_default_wifi_sta();
    esp_netif_t *own = esp_netif_create_default_wifi_ap();
${INIT}
    wifi_config_t there = { .sta = { .ssid = "Coff-WiFi", .password = "coffcoff" } };
    wifi_config_t here = { .ap = { .ssid = "board", .password = "12345678", .max_connection = 4, .authmode = WIFI_AUTH_WPA2_PSK } };
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_APSTA));
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &there));
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_AP, &here));
    ESP_ERROR_CHECK(esp_wifi_start());
    ESP_ERROR_CHECK(esp_wifi_connect());
    vTaskDelay(pdMS_TO_TICKS(3500));
    esp_netif_ip_info_t a, b;
    esp_netif_get_ip_info(sta, &a);
    esp_netif_get_ip_info(own, &b);
    printf(IPSTR " " IPSTR "\\n", IP2STR(&a.ip), IP2STR(&b.ip));
    wifi_sta_list_t all;
    esp_wifi_ap_get_sta_list(&all);
    printf("guests %d\\n", all.num);`) } }).run(1.5);
    lab.net.joins(lab.net.phone, 'board', '12345678', lab.now, 1);
    lab.run(3);
    expect(lab.lines().slice(-2)).toEqual(['192.168.1.100 192.168.4.1', 'guests 1']);
  });
});

describe('what stops a program on a real board', () => {
  const stops = (source: string): { problem: string; notes: string } => {
    const t = new Trial({ u: ESP32 }, [], source);
    t.rig.run(0.5);
    return { problem: t.board.problem?.text.en ?? '', notes: t.notes.join('\n') };
  };
  test('no NVS', () => {
    const { problem, notes } = stops(app(`    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    esp_netif_create_default_wifi_sta();
${INIT}`));
    expect(problem).toContain('ESP_ERR_NVS_NOT_INITIALIZED');
    expect(notes).toContain('Write ESP_ERROR_CHECK(nvs_flash_init()); first in app_main.');
  });
  test('no esp_netif_init, no event loop, the same interface twice', () => {
    expect(stops(app(`    ESP_ERROR_CHECK(esp_event_loop_create_default());
    esp_netif_create_default_wifi_sta();`)).problem).toContain('tcpip_send_msg_wait_sem (Invalid mbox)');
    expect(stops(app(`    ESP_ERROR_CHECK(esp_netif_init());
    esp_netif_create_default_wifi_ap();`)).problem).toContain('There is no default event loop.');
    expect(stops(app(`${UP}
    esp_netif_create_default_wifi_sta();
    esp_netif_create_default_wifi_sta();`)).problem).toContain('There is a network interface "WIFI_STA_DEF" already');
  });
  test('the order of the calls', () => {
    const t = new Trial({ u: ESP32 }, [], app(`${UP}
    printf("%s\\n", esp_err_to_name(esp_wifi_set_mode(WIFI_MODE_STA)));
${INIT}
    wifi_config_t c = { .ap = { .ssid = "Short", .password = "1234", .authmode = WIFI_AUTH_WPA2_PSK } };
    printf("%s\\n", esp_err_to_name(esp_wifi_connect()));
    printf("%s\\n", esp_err_to_name(esp_wifi_set_config(WIFI_IF_AP, &c)));
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_AP));
    printf("%s\\n", esp_err_to_name(esp_wifi_set_config(WIFI_IF_AP, &c)));
    ESP_ERROR_CHECK(esp_wifi_start());
    printf("%s\\n", esp_err_to_name(esp_wifi_scan_start(NULL, false)));
    printf("%s\\n", esp_err_to_name(esp_wifi_deinit()));
    int8_t power;
    ESP_ERROR_CHECK(esp_wifi_set_max_tx_power(50));
    ESP_ERROR_CHECK(esp_wifi_get_max_tx_power(&power));
    printf("%d %s\\n", power, esp_err_to_name(esp_wifi_set_max_tx_power(100)));`));
    t.rig.run(0.5);
    expect(t.text.split('\n').filter((l) => !/^[IWE] /.test(l))).toEqual(['ESP_ERR_WIFI_NOT_INIT', 'ESP_ERR_WIFI_NOT_STARTED', 'ESP_ERR_WIFI_MODE', 'ESP_ERR_WIFI_PASSWORD', 'ESP_ERR_WIFI_MODE', 'ESP_ERR_WIFI_NOT_STOPPED', '44 ESP_ERR_INVALID_ARG']);
  });
});

const POINT = (own = ''): string => app(`${UP}
    esp_netif_t *ap = esp_netif_create_default_wifi_ap();
${INIT}
    ESP_ERROR_CHECK(esp_event_handler_instance_register(WIFI_EVENT, ESP_EVENT_ANY_ID, &on_wifi, NULL, NULL));
    ESP_ERROR_CHECK(esp_event_handler_instance_register(IP_EVENT, IP_EVENT_AP_STAIPASSIGNED, &on_ip, NULL, NULL));
    ${own}
    wifi_config_t wifi_config = {
        .ap = { .ssid = "Roof", .ssid_len = strlen("Roof"), .channel = 11, .password = "rooftop99", .max_connection = 4, .authmode = WIFI_AUTH_WPA2_PSK, .pmf_cfg = { .required = true } },
    };
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_AP));
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_AP, &wifi_config));
    ESP_ERROR_CHECK(esp_wifi_start());
    vTaskDelay(pdMS_TO_TICKS(1500));
    wifi_sta_list_t list;
    ESP_ERROR_CHECK(esp_wifi_ap_get_sta_list(&list));
    printf("%d guest, %d\\n", list.num, list.sta[0].rssi < -20);
    ESP_ERROR_CHECK(esp_wifi_deauth_sta(1));`, `
static void on_wifi(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    if (id == WIFI_EVENT_AP_STACONNECTED) {
        wifi_event_ap_staconnected_t *event = (wifi_event_ap_staconnected_t *)data;
        ESP_LOGI("ap", "station " MACSTR " join, AID=%d", MAC2STR(event->mac), event->aid);
    } else if (id == WIFI_EVENT_AP_STADISCONNECTED) {
        wifi_event_ap_stadisconnected_t *event = (wifi_event_ap_stadisconnected_t *)data;
        ESP_LOGI("ap", "station " MACSTR " leave, AID=%d", MAC2STR(event->mac), event->aid);
    }
}
static void on_ip(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    ESP_LOGI("ap", "gave " IPSTR, IP2STR(&((ip_event_ap_staipassigned_t *)data)->ip));
}`);

describe('an access point', () => {
  const guest = { item: ESP32, source: station(idle, { name: 'Roof', password: 'rooftop99', retries: 0 }) };
  test('sees who comes and who goes', () => {
    const lab = new Lab({ u: { item: C3, source: POINT() }, g: guest }).run(4);
    const text = lab.lines().join('\n');
    expect(text).toContain('DHCP server started on interface WIFI_AP_DEF with IP: 192.168.4.1');
    expect(text).toMatch(/wifi: station: ([0-9a-f:]{17}) join, AID=1, bgn, 20\n.*ap: station \1 join, AID=1\n.*IP is: 192\.168\.4\.2\n.*ap: gave 192\.168\.4\.2\n1 guest, 1\n[\s\S]*ap: station \1 leave, AID=1/);
    expect(lab.lines('g').join('\n')).toMatch(/channel 11[\s\S]*got ip:192\.168\.4\.2/);
  });
  test('with another address', () => {
    const lab = new Lab({ u: { item: ESP32, source: POINT(`
    esp_netif_ip_info_t info = { .ip = { .addr = ESP_IP4TOADDR(10, 0, 0, 1) }, .netmask = { .addr = ESP_IP4TOADDR(255, 255, 255, 0) }, .gw = { .addr = ESP_IP4TOADDR(10, 0, 0, 1) } };
    ESP_ERROR_CHECK(esp_netif_dhcps_stop(ap));
    ESP_ERROR_CHECK(esp_netif_set_ip_info(ap, &info));
    ESP_ERROR_CHECK(esp_netif_dhcps_start(ap));`) }, g: guest }).run(2);
    expect(lab.lines('g').join('\n')).toContain('sta ip: 10.0.0.2, mask: 255.255.255.0, gw: 10.0.0.1');
  });
});

test('looks around, waiting or not', () => {
  const lab = new Lab({ u: { item: ESP32, source: app(`${UP}
    esp_netif_create_default_wifi_sta();
${INIT}
    uint16_t number = 10;
    wifi_ap_record_t ap_info[10];
    uint16_t ap_count = 0;
    memset(ap_info, 0, sizeof(ap_info));
    ESP_ERROR_CHECK(esp_event_handler_instance_register(WIFI_EVENT, WIFI_EVENT_SCAN_DONE, &done, NULL, NULL));
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    ESP_ERROR_CHECK(esp_wifi_start());
    ESP_ERROR_CHECK(esp_wifi_scan_start(NULL, true));
    ESP_ERROR_CHECK(esp_wifi_scan_get_ap_num(&ap_count));
    ESP_ERROR_CHECK(esp_wifi_scan_get_ap_records(&number, ap_info));
    for (int i = 0; i < number; i++) printf("%s %d %d %d\\n", (char *)ap_info[i].ssid, ap_info[i].primary, ap_info[i].authmode, ap_info[i].pairwise_cipher == WIFI_CIPHER_TYPE_CCMP);
    wifi_scan_config_t scan = { .ssid = (uint8_t *)"Open door", .channel = 3, .show_hidden = true, .scan_type = WIFI_SCAN_TYPE_ACTIVE, .scan_time = { .active = { .min = 20, .max = 50 } } };
    ESP_ERROR_CHECK(esp_wifi_scan_start(&scan, false));
    printf("busy: %s\\n", esp_err_to_name(esp_wifi_scan_start(&scan, false)));`, `
static void done(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    printf("%d found at %lld\\n", ((wifi_event_sta_scan_done_t *)data)->number, (long long)(esp_log_timestamp() / 100));
}`) }, a: { item: ROUTER, props: { name: 'Garden', password: 'greengreen', channel: '1' } }, b: { item: ROUTER, at: [800, 0], props: { name: 'Open door', password: '', channel: '3' } } }).run(4);
  expect(lab.lines().filter((l) => !/^I /.test(l))).toEqual(['Garden 1 3 1', 'Open door 3 0 0', '2 found at 21', 'W (2140) wifi: sta_scan: STA is scanning', 'busy: ESP_ERR_WIFI_STATE', '1 found at 21']);
});

test('a sketch with WiFi.h may ask the driver as well', () => {
  const lab = new Lab({ u: { item: ESP32, source: `
#include <WiFi.h>
#include <esp_wifi.h>
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.begin("Coff-WiFi", "coffcoff");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  esp_wifi_set_ps(WIFI_PS_NONE);
  wifi_ap_record_t ap;
  Serial.println(esp_err_to_name(esp_wifi_sta_get_ap_info(&ap)));
  Serial.println((const char *)ap.ssid);
  wifi_config_t c;
  esp_wifi_get_config(WIFI_IF_STA, &c);
  Serial.println((const char *)c.sta.ssid);
  wifi_mode_t mode;
  esp_wifi_get_mode(&mode);
  Serial.println(mode == WIFI_MODE_STA);
}
void loop() {}` } }).run(5);
  expect(lab.lines()).toEqual(['ESP_OK', 'Coff-WiFi', 'Coff-WiFi', '1']);
});
