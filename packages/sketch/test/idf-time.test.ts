import { describe, expect, it } from 'vitest';
import { said, station } from './idf-station.ts';
import { ESP32, Lab } from './net-lab.ts';

/** The time over the network, in programs that are built like the example of ESP-IDF. */

const HEADS = '#include <time.h>\n#include <sys/time.h>\n#include "esp_attr.h"\n#include "esp_sleep.h"\n#include "lwip/ip_addr.h"\n#include "esp_sntp.h"\n#include "esp_netif_sntp.h"';
/** 2 January 2027, 12:34:56 in Greenwich, and a bit. */
const NOON = Date.UTC(2027, 0, 2, 12, 34, 56) / 1000 + 0.25;
const run = (source: string, seconds: number, { clock = NOON } = {}) => {
  const lab = new Lab({ u: { item: ESP32, source } });
  lab.net.clock = () => clock + lab.now;
  lab.run(seconds);
  return Object.assign(lab, { said: said(lab).slice(2) });
};

const OBTAIN = `static void print_servers(void)
{
    ESP_LOGI(TAG, "List of configured NTP servers:");
    for (uint8_t i = 0; i < SNTP_MAX_SERVERS; ++i) {
        if (esp_sntp_getservername(i)) {
            ESP_LOGI(TAG, "server %d: %s", i, esp_sntp_getservername(i));
        } else {
            char buff[INET6_ADDRSTRLEN];
            ip_addr_t const *ip = esp_sntp_getserver(i);
            if (ipaddr_ntoa_r(ip, buff, INET6_ADDRSTRLEN) != NULL)
                ESP_LOGI(TAG, "server %d: %s", i, buff);
        }
    }
}
void time_sync_notification_cb(struct timeval *tv)
{
    ESP_LOGI(TAG, "Notification of a time synchronization event");
}
static void obtain_time(void)
{
    ESP_LOGI(TAG, "Initializing and starting SNTP");
    esp_sntp_config_t config = ESP_NETIF_SNTP_DEFAULT_CONFIG(CONFIG_SNTP_TIME_SERVER);
    config.sync_cb = time_sync_notification_cb;
    esp_netif_sntp_init(&config);
    print_servers();
    time_t now = 0;
    struct tm timeinfo = { 0 };
    int retry = 0;
    const int retry_count = 15;
    while (esp_netif_sntp_sync_wait(2000 / portTICK_PERIOD_MS) == ESP_ERR_TIMEOUT && ++retry < retry_count) {
        ESP_LOGI(TAG, "Waiting for system time to be set... (%d/%d)", retry, retry_count);
    }
    time(&now);
    localtime_r(&now, &timeinfo);
    esp_netif_sntp_deinit();
}`;
describe('esp_netif_sntp.h', () => {
  it('the program of the example: waits for the time, and two zones show it', () => {
    const lab = run(
      station(
        `#define CONFIG_SNTP_TIME_SERVER "pool.ntp.org"
RTC_DATA_ATTR static int boot_count = 0;
${OBTAIN}
static void work(void)
{
    ++boot_count;
    ESP_LOGI(TAG, "Boot count: %d", boot_count);
    time_t now;
    struct tm timeinfo;
    time(&now);
    localtime_r(&now, &timeinfo);
    if (timeinfo.tm_year < (2016 - 1900)) {
        ESP_LOGI(TAG, "Time is not set yet. Connecting to WiFi and getting time over NTP.");
        obtain_time();
        time(&now);
    }
    char strftime_buf[64];
    setenv("TZ", "EST5EDT,M3.2.0/2,M11.1.0", 1);
    tzset();
    localtime_r(&now, &timeinfo);
    strftime(strftime_buf, sizeof(strftime_buf), "%c", &timeinfo);
    ESP_LOGI(TAG, "The current date/time in New York is: %s", strftime_buf);
    setenv("TZ", "CST-8", 1);
    tzset();
    localtime_r(&now, &timeinfo);
    strftime(strftime_buf, sizeof(strftime_buf), "%c", &timeinfo);
    ESP_LOGI(TAG, "The current date/time in Shanghai is: %s", strftime_buf);
    const int deep_sleep_sec = 10;
    ESP_LOGI(TAG, "Entering deep sleep for %d seconds", deep_sleep_sec);
    esp_deep_sleep(1000000LL * deep_sleep_sec);
}`,
        { heads: HEADS },
      ),
      20,
    );
    const all = said(lab).filter((t) => !/connected|got ip/.test(t));
    const at = all.findIndex((t) => t.includes('New York'));
    expect(all.slice(0, 5)).toEqual(['I Boot count: 1', 'I Time is not set yet. Connecting to WiFi and getting time over NTP.', 'I Initializing and starting SNTP', 'I List of configured NTP servers:', 'I server 0: pool.ntp.org']);
    expect(all.slice(5, at - 1).every((t) => t.startsWith('I Waiting for system time to be set...'))).toBe(true);
    expect(all[at - 1]).toBe('I Notification of a time synchronization event');
    expect(all[at]).toMatch(/^I The current date\/time in New York is: Sat Jan {2}2 07:3[45]:\d\d 2027$/);
    expect(all[at + 1]).toMatch(/Shanghai is: Sat Jan {2}2 20:3[45]:\d\d 2027$/);
    // The clock goes on while the chip sleeps, so the second start does not ask again.
    expect(all[at + 3]).toBe('I Boot count: 2');
    expect(all[at + 4]).toContain('New York is: Sat Jan  2 07:35');
  });
  it('without a network it waits in vain, and too many servers are turned down', () => {
    const one = (name: string, config: string) => station(`static void work(void) { esp_wifi_stop(); ${config} esp_err_t e = esp_netif_sntp_init(&config); printf("%s\\n", esp_err_to_name(e)); printf("%s %s\\n", "${name}", esp_err_to_name(esp_netif_sntp_sync_wait(pdMS_TO_TICKS(1500)))); }`, { heads: HEADS });
    expect(run(one('wait', 'esp_sntp_config_t config = ESP_NETIF_SNTP_DEFAULT_CONFIG("pool.ntp.org");'), 20).said.slice(1)).toEqual(['ESP_OK', 'wait ESP_ERR_TIMEOUT']);
    const two = run(one('wait', 'esp_sntp_config_t config = ESP_NETIF_SNTP_DEFAULT_CONFIG_MULTIPLE(2, ESP_SNTP_SERVER_LIST("a.org", "b.org"));'), 4);
    expect(two.said.slice(1)).toEqual(['ESP_ERR_INVALID_ARG', 'wait ESP_ERR_INVALID_STATE']);
    expect(two.notes()).toContain('CONFIG_LWIP_SNTP_MAX_SERVERS=2');
  });
});

it('the older way: a status, a function that hears of it, and fractions that fit together', () => {
  const lab = run(
    station(
      `static void heard(struct timeval *tv) { printf("heard %lld %ld\\n", (long long)tv->tv_sec, (long)(tv->tv_usec / 100000)); }
static void work(void)
{
    sntp_set_sync_interval(1000);
    printf("%d\\n", (int)sntp_get_sync_interval());
    esp_sntp_setoperatingmode(ESP_SNTP_OPMODE_POLL);
    esp_sntp_setservername(0, "time.google.com");
    sntp_set_time_sync_notification_cb(heard);
    esp_sntp_init();
    while (sntp_get_sync_status() == SNTP_SYNC_STATUS_RESET) vTaskDelay(pdMS_TO_TICKS(100));
    printf("%d\\n", sntp_get_sync_status());
    struct timeval a, b = { 0, 0 };
    int back = 0;
    for (int i = 0; i < 40; i++) {
        gettimeofday(&a, NULL);
        if (a.tv_sec < b.tv_sec || (a.tv_sec == b.tv_sec && a.tv_usec < b.tv_usec)) back++;
        b = a;
        vTaskDelay(5);
    }
    printf("back %d\\n", back);
    struct timeval set = { .tv_sec = 1000, .tv_usec = 500000 };
    settimeofday(&set, NULL);
    gettimeofday(&a, NULL);
    printf("%lld.%ld\\n", (long long)a.tv_sec, (long)(a.tv_usec / 100000));
}`,
      { heads: HEADS },
    ),
    12,
  );
  expect(lab.said[0]).toBe('15000');
  expect(lab.said[1]).toMatch(/^heard 17988933\d\d \d$/);
  expect(lab.said.slice(2)).toEqual(['0', 'back 0', '1000.5']);
  expect(lab.notes()).toContain('the clock of your computer');
});

it('a sketch hears of the time as well', () => {
  const sketch = `#include <WiFi.h>
#include "time.h"
#include "esp_sntp.h"
void heard(struct timeval *t) { Serial.println("Got time adjustment from NTP!"); }
void setup() {
  Serial.begin(115200);
  WiFi.begin("Coff-WiFi", "coffcoff");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  esp_sntp_servermode_dhcp(1);
  sntp_set_time_sync_notification_cb(heard);
  configTime(3600, 0, "pool.ntp.org");
}
void loop() { delay(100); }`;
  expect(run(sketch, 6).lines()).toEqual(['Got time adjustment from NTP!']);
});
