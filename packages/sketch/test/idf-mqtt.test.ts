import { describe, expect, it } from 'vitest';
import { said, station } from './idf-station.ts';
import { ESP32, Lab, ROUTER } from './net-lab.ts';

/** mqtt_client.h in programs that are built like the example of ESP-IDF. */

const HANDLER = `static void log_error_if_nonzero(const char *message, int error_code)
{
    if (error_code != 0) {
        ESP_LOGE(TAG, "Last error %s: 0x%x", message, error_code);
    }
}
static void mqtt_event_handler(void *handler_args, esp_event_base_t base, int32_t event_id, void *event_data)
{
    esp_mqtt_event_handle_t event = event_data;
    esp_mqtt_client_handle_t client = event->client;
    int msg_id;
    switch ((esp_mqtt_event_id_t)event_id) {
    case MQTT_EVENT_CONNECTED:
        ESP_LOGI(TAG, "MQTT_EVENT_CONNECTED");
        msg_id = esp_mqtt_client_publish(client, "/topic/qos1", "data_3", 0, 1, 0);
        ESP_LOGI(TAG, "sent publish successful, msg_id=%d", msg_id > 0);
        msg_id = esp_mqtt_client_subscribe(client, "/topic/qos0", 0);
        ESP_LOGI(TAG, "sent subscribe successful, msg_id=%d", msg_id > 0);
        msg_id = esp_mqtt_client_subscribe(client, "/topic/qos1", 1);
        ESP_LOGI(TAG, "sent subscribe successful, msg_id=%d", msg_id > 0);
        msg_id = esp_mqtt_client_unsubscribe(client, "/topic/qos1");
        ESP_LOGI(TAG, "sent unsubscribe successful, msg_id=%d", msg_id > 0);
        break;
    case MQTT_EVENT_DISCONNECTED:
        ESP_LOGI(TAG, "MQTT_EVENT_DISCONNECTED");
        break;
    case MQTT_EVENT_SUBSCRIBED:
        ESP_LOGI(TAG, "MQTT_EVENT_SUBSCRIBED, return code=0x%02x ", (uint8_t)*event->data);
        msg_id = esp_mqtt_client_publish(client, "/topic/qos0", "data", 0, 0, 0);
        ESP_LOGI(TAG, "sent publish successful, msg_id=%d", msg_id);
        break;
    case MQTT_EVENT_UNSUBSCRIBED:
        ESP_LOGI(TAG, "MQTT_EVENT_UNSUBSCRIBED");
        break;
    case MQTT_EVENT_PUBLISHED:
        ESP_LOGI(TAG, "MQTT_EVENT_PUBLISHED");
        break;
    case MQTT_EVENT_DATA:
        ESP_LOGI(TAG, "MQTT_EVENT_DATA");
        printf("TOPIC=%.*s\\r\\n", event->topic_len, event->topic);
        printf("DATA=%.*s\\r\\n", event->data_len, event->data);
        break;
    case MQTT_EVENT_ERROR:
        ESP_LOGI(TAG, "MQTT_EVENT_ERROR");
        if (event->error_handle->error_type == MQTT_ERROR_TYPE_TCP_TRANSPORT) {
            log_error_if_nonzero("reported from esp-tls", event->error_handle->esp_tls_last_esp_err);
            log_error_if_nonzero("reported from tls stack", event->error_handle->esp_tls_stack_err);
            log_error_if_nonzero("captured as transport's socket errno",  event->error_handle->esp_transport_sock_errno);
            ESP_LOGI(TAG, "Last errno string (%s)", strerror(event->error_handle->esp_transport_sock_errno));
        }
        break;
    default:
        ESP_LOGI(TAG, "Other event id:%d", event->event_id);
        break;
    }
}`;
/** The program of the example: `config` are its settings. */
const program = (config: string, more = '', handler = HANDLER) =>
  station(
    `${handler}
static void work(void)
{
    esp_mqtt_client_config_t mqtt_cfg = {
        ${config}
    };
    esp_mqtt_client_handle_t client = esp_mqtt_client_init(&mqtt_cfg);
    if (client == NULL) { printf("no client\\n"); return; }
    esp_mqtt_client_register_event(client, ESP_EVENT_ANY_ID, mqtt_event_handler, NULL);
    ESP_ERROR_CHECK(esp_mqtt_client_start(client));
    ${more}
}`,
    { heads: '#include "mqtt_client.h"\n#include "esp_crt_bundle.h"' },
  );
const run = (source: string, seconds: number, others = {}) => {
  const lab = new Lab({ u: { item: ESP32, source }, ...others }).run(seconds);
  return Object.assign(lab, { said: said(lab).slice(2) });
};
/** Lines of the client itself. */
const own = (lab: Lab) => lab.lines().map((t) => t.replace(/\x1b\[[\d;]*m/g, '').trim()).filter((t) => /^[EW] .*(mqtt_client|transport_base|esp-tls)/.test(t)).map((t) => t.replace(/ \(\d+\)/, ''));
/** Somebody else who writes to a topic and reads another one. */
const FRIEND = (work: string) => `#include <WiFi.h>
#include <PubSubClient.h>
WiFiClient net;
PubSubClient client(net);
void heard(char *topic, byte *words, unsigned int n) { Serial.print(topic); Serial.print("="); Serial.write(words, n); Serial.println(); }
void setup() {
  Serial.begin(115200);
  WiFi.begin("Coff-WiFi", "coffcoff");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  client.setServer("broker.hivemq.com", 1883);
  client.setBufferSize(4000);
  client.setCallback(heard);
  client.connect("friend");
  client.subscribe("room/#");
  unsigned long from = millis();
  while (millis() - from < 2500) { client.loop(); delay(10); }
  ${work}
}
void loop() { client.loop(); delay(5); }`;

describe('the program of the example', () => {
  it('connects, and everything is told in the order of the real one', () => {
    const lab = run(program('.broker.address.uri = "mqtt://mqtt.eclipseprojects.io",'), 6);
    expect(lab.said).toEqual([
      'I Other event id:7',
      'I MQTT_EVENT_CONNECTED',
      'I sent publish successful, msg_id=1',
      'I sent subscribe successful, msg_id=1',
      'I sent subscribe successful, msg_id=1',
      'I sent unsubscribe successful, msg_id=1',
      'I MQTT_EVENT_PUBLISHED',
      'I MQTT_EVENT_SUBSCRIBED, return code=0x00',
      'I sent publish successful, msg_id=0',
      'I MQTT_EVENT_SUBSCRIBED, return code=0x01',
      'I sent publish successful, msg_id=0',
      'I MQTT_EVENT_UNSUBSCRIBED',
      'I MQTT_EVENT_DATA',
      'TOPIC=/topic/qos0',
      'DATA=data',
      'I MQTT_EVENT_DATA',
      'TOPIC=/topic/qos0',
      'DATA=data',
    ]);
    expect(lab.notes()).toContain('this lab stands in for it');
  });
  it('without a network it fails, tells why, and tries again after ten seconds', () => {
    const lab = run(program('.broker = { .address = { .uri = "mqtt://192.168.1.9" } },', 'esp_wifi_stop();', HANDLER).replace('ESP_ERROR_CHECK(esp_mqtt_client_start(client));\n    esp_wifi_stop();', 'esp_wifi_disconnect(); esp_wifi_stop(); vTaskDelay(50);\n    ESP_ERROR_CHECK(esp_mqtt_client_start(client));'), 14);
    expect(own(lab).slice(0, 3)).toEqual(['E esp-tls: [sock=54] connect() error: Host is unreachable', 'E transport_base: Failed to open a new connection: 32772', 'E mqtt_client: Error transport connect']);
    expect(lab.said.filter((t) => /MQTT_EVENT|Other|Last/.test(t))).toEqual(['I Other event id:7', 'I MQTT_EVENT_ERROR', 'E Last error reported from esp-tls: 0x8004', "E Last error captured as transport's socket errno: 0x76", 'I Last errno string (Host is unreachable)', 'I MQTT_EVENT_DISCONNECTED', 'I Other event id:7', 'I MQTT_EVENT_ERROR', 'E Last error reported from esp-tls: 0x8004', "E Last error captured as transport's socket errno: 0x76", 'I Last errno string (Host is unreachable)', 'I MQTT_EVENT_DISCONNECTED']);
  });
});

const QUIET = `static void mqtt_event_handler(void *args, esp_event_base_t base, int32_t id, void *data)
{
    esp_mqtt_event_handle_t event = (esp_mqtt_event_handle_t)data;
    if (id == MQTT_EVENT_CONNECTED) {
        printf("in\\n");
        esp_mqtt_topic_t topics[] = { { "home/+/lamp", 1 }, { "long", 0 } };
        esp_mqtt_client_subscribe(event->client, topics, 2);
    } else if (id == MQTT_EVENT_DISCONNECTED) printf("out\\n");
    else if (id == MQTT_EVENT_SUBSCRIBED) printf("%d codes: %d %d\\n", event->data_len, event->data[0], event->data[1]);
    else if (id == MQTT_EVENT_DATA) printf("%.*s: %d bytes at %d of %d, qos %d, retain %d, id %d, %.5s\\n", event->topic_len, event->topic ? event->topic : "", event->data_len, event->current_data_offset, event->total_data_len, event->qos, event->retain, event->msg_id, event->data);
}`;
it('hears others: kept messages, quality, and long ones in pieces', () => {
  const friend = FRIEND('client.publish("home/hall/lamp", "on", true); String s; for (int i = 0; i < 300; i++) s += "0123456789"; client.publish("long", s.c_str());');
  const lab = run(program('.broker.address.uri = "mqtt://broker.hivemq.com", .session.last_will = { .topic = "room/end", .msg = "gone" }', 'esp_mqtt_client_publish(client, "room/a", "too early", 0, 0, 0);\n    vTaskDelay(100); esp_mqtt_client_publish(client, "room/b", "xyzw", 3, 2, 1); vTaskDelay(600);\n    printf("stop %s\\n", esp_err_to_name(esp_mqtt_client_stop(client))); printf("%d\\n", esp_mqtt_client_publish(client, "room/c", "x", 0, 0, 0)); printf("%s\\n", esp_err_to_name(esp_mqtt_client_destroy(client)));', QUIET), 11, { f: { item: ESP32, source: friend } });
  expect(lab.said).toEqual(['in', '2 codes: 1 0', 'home/hall/lamp: 2 bytes at 0 of 2, qos 0, retain 0, id 0, on', 'long: 1015 bytes at 0 of 3000, qos 0, retain 0, id 0, 01234', ': 1024 bytes at 1015 of 3000, qos 0, retain 0, id 0, 56789', ': 961 bytes at 2039 of 3000, qos 0, retain 0, id 0, 90123', 'stop ESP_OK', '-1', 'ESP_OK']);
  // The first message waits while the client connects, the one after stop() is lost. A client that says goodbye leaves no last words.
  expect(own(lab)).toEqual(['W mqtt_client: Publish: Losing qos0 data when client not connected']);
  expect(lab.lines('f')).toEqual(['room/a=too early', 'room/b=xyz']);
});

it('the router goes out: the last words are spoken, and what waits in the box is sent when it is back', () => {
  const source = program('.broker.address.uri = "mqtt://broker.hivemq.com", .network.reconnect_timeout_ms = 2000, .session = { .keepalive = 4, .last_will = { .topic = "room/end", .msg = "gone", .qos = 1 } }', 'vTaskDelay(1400); printf("id %d\\n", esp_mqtt_client_publish(client, "room/b", "late", 0, 1, 0) > 0); printf("box %d\\n", esp_mqtt_client_get_outbox_size(client));', QUIET);
  const lab = new Lab({ u: { item: ESP32, source: source.replace('tries++ < 3', 'tries++ < 500') }, r: { item: ROUTER, props: { name: 'Coff-WiFi', password: 'coffcoff' } } });
  lab.run(5).sense('r', { unplugged: 1 }).run(1.5);
  expect(said(lab).at(-1)).toBe('2 codes: 1 0');
  expect(lab.net.broker.topics.has('room/end')).toBe(false);
  lab.run(7.5);
  expect(own(lab).slice(0, 2)).toEqual(['E mqtt_client: No PING_RESP, disconnected', "E esp-tls: couldn't get hostname for :broker.hivemq.com: getaddrinfo() returns 202, addrinfo=0x0"]);
  expect(lab.net.broker.topics.get('room/end')?.words).toBe('gone');
  lab.run(4).sense('r', { unplugged: 0 });
  expect(said(lab).filter((t) => /^id|^box/.test(t))).toEqual(['id 1', 'box 16']);
  lab.run(7);
  expect(said(lab).at(-1)).toBe('2 codes: 1 0');
  expect(lab.net.broker.topics.get('room/b')?.words).toBe('late');
});

describe('settings that do not fit', () => {
  const one = (config: string) => run(program(config), 3.5);
  it('says what is wrong with them', () => {
    const plain = one('.broker.address.uri = "broker.hivemq.com",');
    expect(plain.said).toEqual(['no client']);
    expect(own(plain)).toEqual(['E mqtt_client: Error parse uri = broker.hivemq.com']);
    expect(plain.turkish()).toContain('mqtt://broker.hivemq.com');
    const lock = one('.broker = { .address.uri = "mqtt://a.com", .verification.certificate = "x" },');
    expect(own(lock)).toEqual(['W mqtt_client: SSL related configs set, but the URI scheme specifies a non-SSL scheme, scheme = mqtt']);
    expect(lock.said).toEqual(['no client']);
    const five = one('.broker.address.uri = "mqtt://a.com", .session.protocol_ver = MQTT_PROTOCOL_V_5,');
    expect(own(five)).toEqual(['E mqtt_client: Please first enable MQTT_PROTOCOL_5 feature in menuconfig']);
    const host = one('.broker.address.hostname = "a.com",');
    expect(own(host)).toEqual(['E mqtt_client: No scheme found', 'E mqtt_client: Failed to create transport list']);
  });
  it('mqtts needs to know who can be trusted', () => {
    const blind = one('.broker.address.uri = "mqtts://a.com",');
    expect(own(blind)).toContain('E esp-tls: create_ssl_handle failed');
    expect(blind.notes()).toContain('.broker.verification.crt_bundle_attach = esp_crt_bundle_attach');
    expect(one('.broker.address.uri = "mqtts://a.com", .broker.verification.crt_bundle_attach = esp_crt_bundle_attach').said).toContain('I MQTT_EVENT_CONNECTED');
  });
});
