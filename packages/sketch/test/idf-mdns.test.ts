import { describe, expect, it } from 'vitest';
import { said, station } from './idf-station.ts';
import { ESP32, Lab, ROUTER } from './net-lab.ts';

/** Names in the network at home, with the calls and the order of the example of the component. */

const SHOW = `static const char *ip_protocol_str[] = {"V4", "V6", "MAX"};
static void mdns_print_results(mdns_result_t *results)
{
    mdns_result_t *r = results;
    mdns_ip_addr_t *a = NULL;
    int i = 1, t;
    while (r) {
        if (r->esp_netif) printf("%d: Interface: %s, Type: %s, TTL: %" PRIu32 "\\n", i++, esp_netif_get_ifkey(r->esp_netif), ip_protocol_str[r->ip_protocol], r->ttl);
        if (r->instance_name) printf("  PTR : %s.%s.%s\\n", r->instance_name, r->service_type, r->proto);
        if (r->hostname) printf("  SRV : %s.local:%u\\n", r->hostname, r->port);
        if (r->txt_count) {
            printf("  TXT : [%zu] ", r->txt_count);
            for (t = 0; t < r->txt_count; t++) printf("%s=%s(%d); ", r->txt[t].key, r->txt[t].value ? r->txt[t].value : "NULL", r->txt_value_len[t]);
            printf("\\n");
        }
        a = r->addr;
        while (a) {
            if (a->addr.type == ESP_IPADDR_TYPE_V6) printf("  AAAA: " IPV6STR "\\n", IPV62STR(a->addr.u_addr.ip6));
            else printf("  A   : " IPSTR "\\n", IP2STR(&(a->addr.u_addr.ip4)));
            a = a->next;
        }
        r = r->next;
    }
}
static void query_mdns_service(const char *service_name, const char *proto)
{
    mdns_result_t *results = NULL;
    esp_err_t err = mdns_query_ptr(service_name, proto, 3000, 20, &results);
    if (err) { ESP_LOGE(TAG, "Query Failed: %s", esp_err_to_name(err)); return; }
    if (!results) { ESP_LOGW(TAG, "No results found!"); return; }
    mdns_print_results(results);
    mdns_query_results_free(results);
}
static void query_mdns_host(const char *host_name)
{
    struct esp_ip4_addr addr;
    addr.addr = 0;
    esp_err_t err = mdns_query_a(host_name, 2000, &addr);
    if (err) {
        if (err == ESP_ERR_NOT_FOUND) { ESP_LOGW(TAG, "%s: Host was not found!", esp_err_to_name(err)); return; }
        ESP_LOGE(TAG, "Query Failed: %s", esp_err_to_name(err));
        return;
    }
    ESP_LOGI(TAG, "Query A: %s.local resolved to: " IPSTR, host_name, IP2STR(&addr));
}`;
const LAMP = station(
  `static void initialise_mdns(void)
{
    ESP_ERROR_CHECK(mdns_init());
    ESP_ERROR_CHECK(mdns_hostname_set("lamp"));
    ESP_ERROR_CHECK(mdns_instance_name_set("Lamp on the desk"));
    mdns_txt_item_t serviceTxtData[3] = { {"board", "esp32"}, {"u", "user"}, {"p", "password"} };
    ESP_ERROR_CHECK(mdns_service_add("Lamp-WebServer", "_http", "_tcp", 80, serviceTxtData, 3));
    ESP_ERROR_CHECK(mdns_service_subtype_add_for_host("Lamp-WebServer", "_http", "_tcp", NULL, "_server"));
    ESP_ERROR_CHECK(mdns_service_txt_item_set("_http", "_tcp", "path", "/foobar"));
    ESP_ERROR_CHECK(mdns_service_txt_item_set_with_explicit_value_len("_http", "_tcp", "u", "admin", strlen("admin")));
}
static void work(void) {}`,
  { heads: '#include "mdns.h"' },
).replace('ESP_ERROR_CHECK(esp_event_loop_create_default());', 'ESP_ERROR_CHECK(esp_event_loop_create_default());\n    initialise_mdns();');

describe('mdns.h', () => {
  it('a board finds another one by its name and by what it offers', () => {
    const asks = station(`${SHOW}
static void work(void)
{
    ESP_ERROR_CHECK(mdns_init());
    vTaskDelay(pdMS_TO_TICKS(3000));
    query_mdns_host("lamp");
    query_mdns_service("_http", "_tcp");
    int64_t t = esp_timer_get_time();
    query_mdns_service("_printer", "_tcp");
    printf("after %d s\\n", (int)((esp_timer_get_time() - t) / 1000000));
    query_mdns_host("nobody");
    mdns_search_once_t *s = mdns_query_async_new("lamp", NULL, NULL, MDNS_TYPE_A, 1000, 1, NULL);
    mdns_result_t *result = NULL;
    printf("%d\\n", mdns_query_async_get_results(s, 0, &result, NULL));
    while (!mdns_query_async_get_results(s, 50, &result, NULL)) {}
    printf(IPSTR "\\n", IP2STR(&result->addr->addr.u_addr.ip4));
    printf("%s\\n", esp_err_to_name(mdns_query_async_delete(s)));
}`, { heads: '#include <inttypes.h>\n#include "mdns.h"' });
    const sketch = `#include <WiFi.h>
#include <ESPmDNS.h>
void setup() { WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(50); MDNS.begin("garden"); MDNS.addService("http", "tcp", 8080); }
void loop() { delay(100); }`;
    const lab = new Lab({ u: { item: ESP32, source: asks }, l: { item: ESP32, source: LAMP }, g: { item: ESP32, source: sketch }, r: { item: ROUTER } });
    lab.run(16);
    const ip = (uid: string) => [...lab.net.boards].find((h) => h.uid === uid)!.link!.ip;
    const rows = said(lab).slice(2);
    expect(rows[0]).toBe(`I Query A: lamp.local resolved to: ${ip('l')}`);
    const text = rows.join('\n');
    for (const block of [
      ['PTR : Lamp-WebServer._http._tcp', 'SRV : lamp.local:80', 'TXT : [4] path=/foobar(7); board=esp32(5); u=admin(5); p=password(8);', `A   : ${ip('l')}`],
      ['PTR : garden._http._tcp', 'SRV : garden.local:8080', `A   : ${ip('g')}`],
    ]) expect(text).toContain([': Interface: WIFI_STA_DEF, Type: V4, TTL: 120', ...block].join('\n'));
    expect(rows.slice(-6)).toEqual(['W No results found!', 'after 3 s', 'W ESP_ERR_NOT_FOUND: Host was not found!', '0', ip('l'), 'ESP_OK']);
    expect(lab.notes()).toContain('mdns_hostname_set("nobody")');
  });
  it('the name opens the page, and a second board of the same name gets a number', () => {
    const page = `#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
WebServer server(80);
void setup() { Serial.begin(115200); WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(50); delay(3000); MDNS.begin("other"); Serial.println(MDNS.queryHost("lamp").toString()); Serial.println(MDNS.queryHost("lamp-2").toString()); }
void loop() { server.handleClient(); }`;
    const lab = new Lab({ u: { item: ESP32, source: LAMP }, l: { item: ESP32, source: LAMP }, g: { item: ESP32, source: page } });
    lab.run(8);
    expect(lab.lines('g').every((t) => /^192\.168\.1\.\d+$/.test(t))).toBe(true);
    expect(new Set(lab.lines('g')).size).toBe(2);
    expect(lab.notes('u') + lab.notes('l')).toContain('"lamp-2"');
  });
  it('says no in the wrong order', () => {
    const lab = new Lab({ u: { item: ESP32, source: `#include <stdio.h>
#include "esp_err.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "mdns.h"
void app_main(void) {
  esp_ip4_addr_t a;
  printf("%s\\n", esp_err_to_name(mdns_init()));
  esp_event_loop_create_default();
  printf("%s\\n", esp_err_to_name(mdns_query_a("x", 100, &a)));
  printf("%s\\n", esp_err_to_name(mdns_init()));
  printf("%s\\n", esp_err_to_name(mdns_service_add(NULL, "_http", "_tcp", 80, NULL, 0)));
  printf("%s\\n", esp_err_to_name(mdns_hostname_set("lamba.local")));
  printf("%s\\n", esp_err_to_name(mdns_service_add(NULL, "_http", "_tcp", 80, NULL, 0)));
  printf("%s\\n", esp_err_to_name(mdns_service_add(NULL, "_http", "_tcp", 81, NULL, 0)));
  printf("%s\\n", esp_err_to_name(mdns_service_port_set("_ftp", "_tcp", 81)));
}` } });
    lab.run(1);
    expect(said(lab).filter((t) => t.startsWith('ESP_'))).toEqual(['ESP_ERR_INVALID_STATE', 'ESP_ERR_INVALID_STATE', 'ESP_OK', 'ESP_ERR_INVALID_ARG', 'ESP_OK', 'ESP_OK', 'ESP_ERR_INVALID_ARG', 'ESP_ERR_NOT_FOUND']);
    expect(lab.notes()).toContain('mdns_hostname_set("lamba")');
  });
});
