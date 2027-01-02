import { putChars } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { ERRORS, appOf } from './mode.ts';
import { useKeyboard } from './uart-vfs.ts';

/** protocol_examples_common.h: the helper with which the examples of ESP-IDF join a network in a single line. */

const { ESP_OK: OK } = ERRORS;
/** What menuconfig has chosen for the project, or the value that Kconfig of the helper begins with. */
const chosen = (m: Machine, name: string, usual: string): string => appOf(m)?.set[`CONFIG_EXAMPLE_${name}`]?.replace(/^"(.*)"$/, '$1') ?? usual;

export const CONNECT: Library = {
  functions: {
    'esp_err_t __example_words(char* name, char* password)': (m: Machine, name: unknown, password: unknown) => {
      putChars(m, name, chosen(m, 'WIFI_SSID', 'myssid'), 32);
      putChars(m, password, chosen(m, 'WIFI_PASSWORD', 'mypassword'), 64);
      if (appOf(m)?.set['CONFIG_EXAMPLE_WIFI_SSID'] === undefined) {
        m.world.note('example ssid', 'example_connect() ağın adını proje ayarlarından alır. sdkconfig.defaults dosyasına CONFIG_EXAMPLE_WIFI_SSID="ağının adı" ve CONFIG_EXAMPLE_WIFI_PASSWORD="parolası" yaz. Şimdilik "myssid" ve "mypassword" kullanıldı.', 'example_connect() takes the name of the network from the settings of the project. Write CONFIG_EXAMPLE_WIFI_SSID="its name" and CONFIG_EXAMPLE_WIFI_PASSWORD="its password" into the file sdkconfig.defaults. For now "myssid" and "mypassword" were used.');
      }
      return OK;
    },
    'esp_err_t example_configure_stdin_stdout()': useKeyboard,
    'int __example_tries()': (m: Machine) => Number(chosen(m, 'WIFI_CONN_MAX_RETRY', '6')) || 0,
  },
  code: `static esp_netif_t *__example_netif = NULL;
static EventGroupHandle_t __example_events = NULL;
static int __example_lost = 0;
static void __example_on_event(void *arg, esp_event_base_t base, int32_t id, void *data) {
  if (base == IP_EVENT) {
    ip_event_got_ip_t *got = (ip_event_got_ip_t *)data;
    __example_lost = 0;
    ESP_LOGI("example_connect", "Got IPv4 event: Interface \\"%s\\" address: %d.%d.%d.%d", esp_netif_get_desc(got->esp_netif), (int)(got->ip_info.ip.addr & 255), (int)((got->ip_info.ip.addr >> 8) & 255), (int)((got->ip_info.ip.addr >> 16) & 255), (int)((got->ip_info.ip.addr >> 24) & 255));
    xEventGroupSetBits(__example_events, 1);
    return;
  }
  wifi_event_sta_disconnected_t *gone = (wifi_event_sta_disconnected_t *)data;
  if (++__example_lost > __example_tries()) {
    ESP_LOGI("example_connect", "WiFi Connect failed %d times, stop reconnect.", __example_lost);
    xEventGroupSetBits(__example_events, 2);
    return;
  }
  ESP_LOGI("example_connect", "Wi-Fi disconnected %d, trying to reconnect...", gone->reason);
  esp_wifi_connect();
}
bool example_is_our_netif(const char *prefix, esp_netif_t *netif) { return strncmp(prefix, esp_netif_get_desc(netif), strlen(prefix) - 1) == 0; }
esp_netif_t *get_example_netif_from_desc(const char *desc) { return __example_netif != NULL && strcmp(desc, "example_netif_sta") == 0 ? __example_netif : NULL; }
void example_print_all_netif_ips(const char *prefix) {
  if (__example_netif == NULL) return;
  esp_netif_ip_info_t ip;
  ESP_LOGI("example_connect", "Connected to %s", esp_netif_get_desc(__example_netif));
  esp_netif_get_ip_info(__example_netif, &ip);
  ESP_LOGI("example_connect", "- IPv4 address: %d.%d.%d.%d,", (int)(ip.ip.addr & 255), (int)((ip.ip.addr >> 8) & 255), (int)((ip.ip.addr >> 16) & 255), (int)((ip.ip.addr >> 24) & 255));
}
static void __example_check(esp_err_t e) { if (e != ESP_OK) { ESP_LOGE("example_connect", "%s", esp_err_to_name(e)); abort(); } }
esp_err_t example_connect() {
  ESP_LOGI("example_connect", "Start example_connect.");
  wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
  __example_check(esp_wifi_init(&cfg));
  esp_netif_inherent_config_t shape = ESP_NETIF_INHERENT_DEFAULT_WIFI_STA();
  shape.if_desc = "example_netif_sta";
  shape.route_prio = 128;
  __example_netif = esp_netif_create_wifi(WIFI_IF_STA, &shape);
  esp_wifi_set_default_wifi_sta_handlers();
  __example_check(esp_wifi_set_storage(WIFI_STORAGE_RAM));
  __example_check(esp_wifi_set_mode(WIFI_MODE_STA));
  __example_check(esp_wifi_start());
  wifi_config_t wish = {};
  __example_words((char *)wish.sta.ssid, (char *)wish.sta.password);
  wish.sta.scan_method = WIFI_ALL_CHANNEL_SCAN;
  __example_events = xEventGroupCreate();
  __example_lost = 0;
  __example_check(esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, &__example_on_event, NULL));
  __example_check(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, &__example_on_event, NULL));
  ESP_LOGI("example_connect", "Connecting to %s...", (const char *)wish.sta.ssid);
  __example_check(esp_wifi_set_config(WIFI_IF_STA, &wish));
  __example_check(esp_wifi_connect());
  ESP_LOGI("example_connect", "Waiting for IP(s)");
  if (xEventGroupWaitBits(__example_events, 3, pdFALSE, pdFALSE, portMAX_DELAY) & 2) return ESP_FAIL;
  example_print_all_netif_ips("example_netif_sta");
  return ESP_OK;
}
esp_err_t example_disconnect() {
  esp_event_handler_unregister(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, &__example_on_event);
  esp_event_handler_unregister(IP_EVENT, IP_EVENT_STA_GOT_IP, &__example_on_event);
  esp_wifi_disconnect();
  esp_err_t e = esp_wifi_stop();
  if (e == ESP_ERR_WIFI_NOT_INIT) return ESP_OK;
  __example_check(e);
  __example_check(esp_wifi_deinit());
  __example_check(esp_wifi_clear_default_wifi_driver_and_handlers(__example_netif));
  esp_netif_destroy(__example_netif);
  __example_netif = NULL;
  return ESP_OK;
}`,
  needs: ['esp_err.h', 'esp_log.h', 'esp_event.h', 'esp_netif.h', 'esp_wifi.h', 'freertos/event_groups.h', 'string.h', 'stdlib.h'],
};
