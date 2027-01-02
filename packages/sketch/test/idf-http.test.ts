import { describe, expect, it } from 'vitest';
import { Far, type FarAnswer, type FarQuestion, type FarWait } from '../src/index.ts';
import { said, station } from './idf-station.ts';
import { ESP32, Lab } from './net-lab.ts';

/** esp_http_client.h in programs that are built like the example of ESP-IDF. */

/** Another board that gives out pages. */
const PAGES = `#include <WiFi.h>
#include <WebServer.h>
WebServer server(80);
void setup() {
  WiFi.config(IPAddress(192, 168, 1, 50), IPAddress(192, 168, 1, 1), IPAddress(255, 255, 255, 0));
  WiFi.begin("Coff-WiFi", "coffcoff");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  const char *lines[] = {"Content-Type", "X-Board", "User-Agent", "Authorization"};
  server.collectHeaders(lines, 4);
  server.on("/get", HTTP_GET, []() { server.sendHeader("X-Room", "kitchen"); server.send(200, "application/json", "{\\"temp\\":21.5,\\"q\\":\\"" + server.arg("q") + "\\"}"); });
  server.on("/post", HTTP_POST, []() { server.send(201, "text/plain", server.header("Content-Type") + "|" + server.header("X-Board") + "|" + server.arg("plain")); });
  server.on("/who", HTTP_GET, []() { server.send(200, "text/plain", server.header("User-Agent")); });
  server.on("/put", HTTP_PUT, []() { server.send(200, "text/plain", server.arg("plain")); });
  server.on("/long", HTTP_GET, []() { String s; for (int i = 0; i < 120; i++) s += "line of ten"; server.send(200, "text/plain", s); });
  server.on("/old", HTTP_GET, []() { server.sendHeader("Location", "/who"); server.send(302, "text/plain", ""); });
  server.on("/door", HTTP_GET, []() { if (!server.authenticate("user", "key")) return server.requestAuthentication(); server.send(200, "text/plain", "come in"); });
  server.onNotFound([]() { server.send(404, "text/plain", "no such page"); });
  server.begin();
}
void loop() { server.handleClient(); delay(2); }`;

const HANDLER = `#define MAX_HTTP_OUTPUT_BUFFER 2048
static esp_err_t _http_event_handler(esp_http_client_event_t *evt)
{
    static char *output_buffer;
    static int output_len;
    switch (evt->event_id) {
        case HTTP_EVENT_ERROR:
            ESP_LOGI(TAG, "HTTP_EVENT_ERROR");
            break;
        case HTTP_EVENT_ON_CONNECTED:
            ESP_LOGI(TAG, "HTTP_EVENT_ON_CONNECTED");
            break;
        case HTTP_EVENT_HEADER_SENT:
            ESP_LOGI(TAG, "HTTP_EVENT_HEADER_SENT");
            break;
        case HTTP_EVENT_ON_HEADER:
            ESP_LOGI(TAG, "HTTP_EVENT_ON_HEADER, key=%s, value=%s", evt->header_key, evt->header_value);
            break;
        case HTTP_EVENT_ON_DATA: {
            ESP_LOGI(TAG, "HTTP_EVENT_ON_DATA, len=%d", evt->data_len);
            if (output_len == 0 && evt->user_data) {
                memset(evt->user_data, 0, MAX_HTTP_OUTPUT_BUFFER);
            }
            if (!esp_http_client_is_chunked_response(evt->client)) {
                int copy_len = 0;
                if (evt->user_data) {
                    copy_len = MIN(evt->data_len, (MAX_HTTP_OUTPUT_BUFFER - output_len));
                    if (copy_len) {
                        memcpy(evt->user_data + output_len, evt->data, copy_len);
                    }
                } else {
                    int content_len = esp_http_client_get_content_length(evt->client);
                    if (output_buffer == NULL) {
                        output_buffer = (char *) calloc(content_len + 1, sizeof(char));
                        output_len = 0;
                        if (output_buffer == NULL) {
                            ESP_LOGE(TAG, "Failed to allocate memory for output buffer");
                            return ESP_FAIL;
                        }
                    }
                    copy_len = MIN(evt->data_len, (content_len - output_len));
                    if (copy_len) {
                        memcpy(output_buffer + output_len, evt->data, copy_len);
                    }
                }
                output_len += copy_len;
            }
            break;
        }
        case HTTP_EVENT_ON_FINISH:
            ESP_LOGI(TAG, "HTTP_EVENT_ON_FINISH");
            if (output_buffer != NULL) {
                free(output_buffer);
                output_buffer = NULL;
            }
            output_len = 0;
            break;
        case HTTP_EVENT_DISCONNECTED: {
            ESP_LOGI(TAG, "HTTP_EVENT_DISCONNECTED");
            int mbedtls_err = 0;
            esp_err_t err = esp_tls_get_and_clear_last_error((esp_tls_error_handle_t)evt->data, &mbedtls_err, NULL);
            if (err != 0) {
                ESP_LOGI(TAG, "Last esp error code: 0x%x", err);
                ESP_LOGI(TAG, "Last mbedtls failure: 0x%x", mbedtls_err);
            }
            if (output_buffer != NULL) {
                free(output_buffer);
                output_buffer = NULL;
            }
            output_len = 0;
            break;
        }
        case HTTP_EVENT_REDIRECT:
            ESP_LOGI(TAG, "HTTP_EVENT_REDIRECT");
            esp_http_client_set_header(evt->client, "From", "user@example.com");
            esp_http_client_set_header(evt->client, "Accept", "text/html");
            esp_http_client_set_redirection(evt->client);
            break;
    }
    return ESP_OK;
}`;
const HEADS = '#include <sys/param.h>\n#include <stdlib.h>\n#include <ctype.h>\n#include "esp_tls.h"\n#include "esp_crt_bundle.h"\n#include "esp_http_client.h"';
const program = (work: string, handler = true) => station(`${handler ? HANDLER : ''}\nstatic void work(void)\n{\n    vTaskDelay(pdMS_TO_TICKS(3000));\n${work}\n}`, { heads: HEADS });
const run = (work: string, { seconds = 8, handler = true } = {}) => {
  const lab = new Lab({ web: { item: ESP32, source: PAGES }, u: { item: ESP32, source: program(work, handler) } }).run(seconds);
  return Object.assign(lab, { said: said(lab).slice(2) });
};

describe('perform', () => {
  it('asks for a page: the events come in the order of the real one', () => {
    const lab = run(`char *local_response_buffer = (char *)malloc(MAX_HTTP_OUTPUT_BUFFER + 1);
    esp_http_client_config_t config = {
        .host = "192.168.1.50",
        .path = "/get",
        .query = "q=esp",
        .event_handler = _http_event_handler,
        .user_data = local_response_buffer,
        .disable_auto_redirect = true,
    };
    esp_http_client_handle_t client = esp_http_client_init(&config);
    esp_err_t err = esp_http_client_perform(client);
    if (err == ESP_OK) {
        ESP_LOGI(TAG, "HTTP GET Status = %d, content_length = %" PRId64, esp_http_client_get_status_code(client), esp_http_client_get_content_length(client));
    } else {
        ESP_LOGE(TAG, "HTTP GET request failed: %s", esp_err_to_name(err));
    }
    ESP_LOGI(TAG, "%s", local_response_buffer);
    const char *post_data = "{\\"field1\\":\\"value1\\"}";
    esp_http_client_set_url(client, "http://192.168.1.50/post");
    esp_http_client_set_method(client, HTTP_METHOD_POST);
    esp_http_client_set_header(client, "Content-Type", "application/json");
    esp_http_client_set_header(client, "X-Board", "one");
    esp_http_client_set_post_field(client, post_data, strlen(post_data));
    err = esp_http_client_perform(client);
    ESP_LOGI(TAG, "HTTP POST Status = %d, content_length = %lld", esp_http_client_get_status_code(client), esp_http_client_get_content_length(client));
    ESP_LOGI(TAG, "%s", local_response_buffer);
    esp_http_client_cleanup(client);`);
    const first = lab.said;
    expect(first.slice(0, 2)).toEqual(['I HTTP_EVENT_ON_CONNECTED', 'I HTTP_EVENT_HEADER_SENT']);
    expect(first).toContain('I HTTP_EVENT_ON_HEADER, key=X-Room, value=kitchen');
    const after = first.slice(first.findIndex((t) => t.startsWith('I HTTP_EVENT_ON_DATA')));
    expect(after.slice(0, 7)).toEqual(['I HTTP_EVENT_ON_DATA, len=23', 'I HTTP_EVENT_ON_FINISH', 'I HTTP_EVENT_DISCONNECTED', 'I HTTP GET Status = 200, content_length = 23', 'I {"temp":21.5,"q":"esp"}', 'I HTTP_EVENT_ON_CONNECTED', 'I HTTP_EVENT_HEADER_SENT']);
    expect(after.slice(-4)).toEqual(['I HTTP_EVENT_DISCONNECTED', 'I HTTP POST Status = 201, content_length = 40', 'I application/json|one|{"field1":"value1"}', 'I HTTP_EVENT_DISCONNECTED']);
  });
  it('a long answer comes in pieces of the buffer, a redirect is followed, and the name of the program goes along', () => {
    const lab = run(`esp_http_client_config_t config = {
        .url = "http://192.168.1.50/long",
        .event_handler = _http_event_handler,
    };
    esp_http_client_handle_t client = esp_http_client_init(&config);
    ESP_ERROR_CHECK(esp_http_client_perform(client));
    esp_http_client_cleanup(client);
    printf("---\\n");
    config.url = "http://192.168.1.50/old";
    config.user_agent = "Kettle/2";
    client = esp_http_client_init(&config);
    ESP_ERROR_CHECK(esp_http_client_perform(client));
    printf("%d %lld\\n", esp_http_client_get_status_code(client), esp_http_client_get_content_length(client));
    esp_http_client_cleanup(client);`);
    const pieces = lab.said.slice(0, lab.said.indexOf('---')).filter((t) => t.includes('ON_DATA')).map((t) => Number(t.split('=')[1]));
    expect(pieces.reduce((a, b) => a + b)).toBe(1320);
    expect(pieces.slice(1, -1).every((n) => n === 512)).toBe(true);
    expect(pieces.length).toBe(3);
    expect(lab.said.at(-2)).toBe('200 8');
    expect(lab.said.filter((t) => t.includes('ON_CONNECTED')).length).toBe(3);
  });
  it('a password, a page that is not there, and the length of an answer without its body', () => {
    const lab = run(
      `esp_http_client_config_t config = {
        .url = "http://user:key@192.168.1.50/door",
        .auth_type = HTTP_AUTH_TYPE_BASIC,
        .max_authorization_retries = -1,
    };
    esp_http_client_handle_t client = esp_http_client_init(&config);
    esp_err_t err = esp_http_client_perform(client);
    printf("%s %d\\n", esp_err_to_name(err), esp_http_client_get_status_code(client));
    esp_http_client_set_url(client, "/nothing");
    err = esp_http_client_perform(client);
    printf("%s %d %lld\\n", esp_err_to_name(err), esp_http_client_get_status_code(client), esp_http_client_get_content_length(client));
    char url[64];
    esp_http_client_get_url(client, url, sizeof(url));
    printf("%s\\n", url);
    esp_http_client_cleanup(client);`,
      { handler: false },
    );
    expect(lab.said).toEqual(['ESP_OK 200', 'ESP_OK 404 12', 'http://192.168.1.50:80/nothing']);
  });
});

it('opens, reads and closes by hand', () => {
  const lab = run(
    `char output_buffer[129] = {0};
    esp_http_client_config_t config = { .url = "http://192.168.1.50/who" };
    esp_http_client_handle_t client = esp_http_client_init(&config);
    esp_http_client_set_method(client, HTTP_METHOD_GET);
    esp_err_t err = esp_http_client_open(client, 0);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "Failed to open HTTP connection: %s", esp_err_to_name(err));
    } else {
        int content_length = esp_http_client_fetch_headers(client);
        if (content_length < 0) {
            ESP_LOGE(TAG, "HTTP client fetch headers failed");
        } else {
            int data_read = esp_http_client_read_response(client, output_buffer, 128);
            ESP_LOGI(TAG, "%d of %d: %s", data_read, content_length, output_buffer);
        }
    }
    esp_http_client_close(client);
    const char *post_data = "a=1&b=2";
    esp_http_client_set_url(client, "http://192.168.1.50/post");
    esp_http_client_set_method(client, HTTP_METHOD_POST);
    esp_http_client_set_header(client, "Content-Type", "application/json");
    err = esp_http_client_open(client, strlen(post_data));
    int wlen = esp_http_client_write(client, post_data, strlen(post_data));
    ESP_LOGI(TAG, "wrote %d", wlen);
    int length = esp_http_client_fetch_headers(client);
    memset(output_buffer, 0, sizeof(output_buffer));
    int n = 0;
    for (int got; (got = esp_http_client_read(client, output_buffer + n, 5)) > 0; n += got);
    ESP_LOGI(TAG, "Status = %d, %d of %d, %s", esp_http_client_get_status_code(client), n, length, output_buffer);
    esp_http_client_cleanup(client);`,
    { handler: false },
  );
  expect(lab.said).toEqual(['I 21 of 21: ESP32 HTTP Client/1.0', 'I wrote 7', 'I Status = 201, 25 of 25, application/json||a=1&b=2']);
});

describe('no answer', () => {
  const ask = (url: string, more = '') => `esp_http_client_config_t config = { .url = "${url}", .timeout_ms = 2000, ${more} };
    esp_http_client_handle_t client = esp_http_client_init(&config);
    esp_err_t err = esp_http_client_perform(client);
    printf("%s %d\\n", esp_err_to_name(err), esp_http_client_get_errno(client));
    esp_http_client_cleanup(client);`;
  const lines = (lab: Lab) => lab.lines().map((t) => t.replace(/\x1b\[[\d;]*m/g, '').replace(/^([EW]) \(\d+\) /, '$1 ')).filter((t) => /^[EW] |ESP_/.test(t));
  it('a closed port, nobody there, and an address that is none', () => {
    const closed = run(ask('http://192.168.1.50:81/'));
    expect(lines(closed)).toEqual(['E esp-tls: [sock=54] delayed connect error: Connection reset by peer', 'E transport_base: Failed to open a new connection: 32772', 'E HTTP_CLIENT: Connection failed, sock < 0', 'ESP_ERR_HTTP_CONNECT 104']);
    const nobody = run(ask('http://192.168.1.77/'));
    expect(lines(nobody)).toEqual(['E esp-tls: [sock=54] select() timeout', 'E transport_base: Failed to open a new connection: 32774', 'E HTTP_CLIENT: Connection failed, sock < 0', 'ESP_ERR_HTTP_CONNECT 119']);
    expect(nobody.turkish()).toContain('192.168.1.77 adresinde kimse yok');
    const none = run('esp_http_client_config_t config = { .url = "not an address" };\n    printf("%d\\n", esp_http_client_init(&config) == NULL);');
    expect(lines(none)).toEqual(['E HTTP_CLIENT: Error parse url not an address', 'E HTTP_CLIENT: Failed to set URL']);
    expect(none.notes()).toContain('It has to start with http:// or https://');
  });
  it('https wants to know who can be trusted', () => {
    const lab = run(ask('https://example.com/'));
    expect(lines(lab).slice(0, 2)).toEqual(["E esp-tls: couldn't get hostname for :example.com: getaddrinfo() returns 202, addrinfo=0x0", 'E esp-tls: Failed to open new connection']);
    expect(lab.notes()).toContain('"example.com" is on the internet');
  });
});

describe('the internet, when it is open', () => {
  const online = (source: string, answer: Partial<FarAnswer>) => {
    const lab = new Lab({ u: { item: ESP32, source } });
    const asked: FarQuestion[] = [];
    lab.net.far = new Far(
      {
        ask: (q): FarWait => (asked.push(q), { stop: () => {}, answer: { status: 200, reason: 'OK', headers: [['Content-Type', 'text/plain']], body: '', ...answer } }),
        dial: () => {
          throw new Error('no broker here');
        },
      },
      () => lab.now * 1000,
    );
    lab.net.far.on = true;
    lab.run(7);
    return { lab, asked, said: said(lab).slice(2) };
  };
  const secure = (more: string) => program(`esp_http_client_config_t config = { .url = "https://example.com/word", ${more} };
    esp_http_client_handle_t client = esp_http_client_init(&config);
    esp_err_t err = esp_http_client_perform(client);
    printf("%s %d\\n", esp_err_to_name(err), esp_http_client_get_status_code(client));
    esp_http_client_cleanup(client);`, false);
  it('https with the bundle of certificates, and without any', () => {
    const fine = online(secure('.crt_bundle_attach = esp_crt_bundle_attach'), { body: 'hello' });
    expect(fine.said).toEqual(['ESP_OK 200']);
    expect(fine.asked[0]).toMatchObject({ host: 'example.com', path: '/word', secure: true });
    const blind = online(secure(''), {});
    expect(blind.said).toEqual(['ESP_ERR_HTTP_CONNECT 0']);
    expect(blind.lab.lines().join('\n')).toContain('No server verification option set in esp_tls_cfg_t structure');
    expect(blind.lab.notes()).toContain('.crt_bundle_attach = esp_crt_bundle_attach');
    expect(blind.asked).toEqual([]);
  });
});
