import { expect, test } from 'vitest';
import { HOME_NAME, HOME_PASSWORD } from '../src/net.ts';
import { ESP32, Lab } from './net-lab.ts';

/** A program around some handlers. `reg`: lines that register them. */
const program = (handlers: string, reg: string, config = '', loop = '') => `
#include <WiFi.h>
#include "esp_http_server.h"
httpd_handle_t server = NULL;
${handlers}
void setup() {
  Serial.begin(115200);
  WiFi.begin("Coff-WiFi", "coffcoff");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  httpd_config_t config = HTTPD_DEFAULT_CONFIG();
  ${config}
  if (httpd_start(&server, &config) == ESP_OK) {
    ${reg}
    Serial.println(WiFi.localIP());
  }
}
void loop() { ${loop} delay(10); }
`;
const served = (handlers: string, reg: string, config = '', loop = '') => {
  const lab = new Lab({ u: { item: ESP32, source: program(handlers, reg, config, loop) } });
  lab.net.joins(lab.net.phone, HOME_NAME, HOME_PASSWORD, lab.now, 1);
  lab.run(4);
  return { lab, ip: lab.lines()[0]! };
};
const PAGE = `static esp_err_t index_handler(httpd_req_t *req) {
  httpd_resp_set_type(req, "text/plain");
  httpd_resp_set_hdr(req, "X-From", "board");
  return httpd_resp_send(req, "hello", HTTPD_RESP_USE_STRLEN);
}`;
const INDEX = 'httpd_uri_t index_uri = { .uri = "/", .method = HTTP_GET, .handler = index_handler, .user_ctx = NULL }; httpd_register_uri_handler(server, &index_uri);';

test('answers a page with its type and headers', () => {
  const { lab, ip } = served(PAGE, INDEX);
  const x = lab.ask(`http://${ip}/`);
  expect(x.trouble).toBeUndefined();
  expect([x.status, x.body, x.header('Content-Type'), x.header('X-From')]).toEqual([200, 'hello', 'text/plain', 'board']);
  const missing = lab.ask(`http://${ip}/none`);
  expect([missing.status, missing.body]).toEqual([404, 'Nothing matches the given URI']);
  const wrong = lab.ask(`http://${ip}/`, { method: 'POST', body: 'x' });
  expect(wrong.status).toBe(405);
  // And it goes on afterwards.
  expect(lab.ask(`http://${ip}/`).body).toBe('hello');
  expect(lab.notes()).toBe('');
});

test('reads what stands behind the question mark, and headers', () => {
  const { lab, ip } = served(
    `static esp_err_t set(httpd_req_t *req) {
  char *buf = NULL;
  size_t n = httpd_req_get_url_query_len(req) + 1;
  char var[32]; char val[8];
  if (n > 1) {
    buf = (char *)malloc(n);
    if (httpd_req_get_url_query_str(req, buf, n) == ESP_OK && httpd_query_key_value(buf, "var", var, sizeof(var)) == ESP_OK) {
      int e = httpd_query_key_value(buf, "val", val, sizeof(val));
      Serial.printf("%s=%s %x %d %s\\n", var, val, e, httpd_query_key_value(buf, "none", val, sizeof(val)) == ESP_ERR_NOT_FOUND, req->uri);
    }
    free(buf);
    char agent[20];
    Serial.printf("%u %d %s\\n", httpd_req_get_hdr_value_len(req, "x-test"), httpd_req_get_hdr_value_str(req, "X-Test", agent, sizeof(agent)), agent);
    return httpd_resp_send(req, NULL, 0);
  }
  httpd_resp_send_404(req);
  return ESP_FAIL;
}`,
    'httpd_uri_t u = { .uri = "/control", .method = HTTP_GET, .handler = set, .user_ctx = NULL }; httpd_register_uri_handler(server, &u);',
  );
  const x = lab.ask(`http://${ip}/control?var=led&val=255`, { headers: [['X-Test', 'abc']] });
  expect([x.status, x.body]).toEqual([200, '']);
  expect(lab.lines().slice(1)).toEqual(['led=255 0 1 /control?var=led&val=255', '3 0 abc']);
  lab.ask(`http://${ip}/control?var=led&val=123456789`, { headers: [['X-Test', 'abc']] });
  expect(lab.lines()[3]).toContain('b004');
  expect(lab.ask(`http://${ip}/control`).status).toBe(404);
});

test('takes the body of a question in pieces', () => {
  const { lab, ip } = served(
    `static esp_err_t echo(httpd_req_t *req) {
  char buf[10];
  int left = req->content_len;
  Serial.printf("%d %s\\n", left, (char *)req->user_ctx);
  while (left > 0) {
    int n = httpd_req_recv(req, buf, min(left, (int)sizeof(buf)));
    if (n <= 0) { if (n == HTTPD_SOCK_ERR_TIMEOUT) continue; return ESP_FAIL; }
    httpd_resp_send_chunk(req, buf, n);
    left -= n;
  }
  httpd_resp_send_chunk(req, NULL, 0);
  return ESP_OK;
}`,
    'httpd_uri_t u = { .uri = "/echo", .method = HTTP_POST, .handler = echo, .user_ctx = (void *)"mine" }; httpd_register_uri_handler(server, &u);',
  );
  const body = 'The quick brown fox jumps over the lazy dog';
  const x = lab.ask(`http://${ip}/echo`, { method: 'POST', body });
  expect([x.status, x.body]).toEqual([200, body]);
  expect(lab.lines()[1]).toBe(`${body.length} mine`);
  expect(lab.notes()).toBe('');
});

const STREAM = `static esp_err_t stream(httpd_req_t *req) {
  char part[64];
  esp_err_t res = httpd_resp_set_type(req, "multipart/x-mixed-replace;boundary=123456789000000000000987654321");
  int n = 0;
  while (true) {
    res = httpd_resp_send_chunk(req, "\\r\\n--123456789000000000000987654321\\r\\n", 37);
    if (res == ESP_OK) { size_t k = snprintf(part, 64, "Content-Type: image/jpeg\\r\\nContent-Length: %u\\r\\n\\r\\n", 3); res = httpd_resp_send_chunk(req, part, k); }
    if (res == ESP_OK) res = httpd_resp_send_chunk(req, "abc", 3);
    if (res != ESP_OK) { Serial.printf("over %x\\n", res); break; }
    n++;
    delay(50);
  }
  return res;
}`;
const STREAM_URI = 'httpd_uri_t s = { .uri = "/stream", .method = HTTP_GET, .handler = stream, .user_ctx = NULL };';

test('a stream goes on until the phone leaves, and a second server answers meanwhile', () => {
  const { lab, ip } = served(`httpd_handle_t second = NULL;\n${PAGE}\n${STREAM}`, `${INDEX} config.server_port += 1; config.ctrl_port += 1; ${STREAM_URI} if (httpd_start(&second, &config) == ESP_OK) httpd_register_uri_handler(second, &s);`);
  const x = lab.net.ask(lab.net.phone, { address: `http://${ip}:81/stream`, patience: Infinity }, lab.now);
  lab.run(2);
  x.look(lab.now);
  expect(x.done).toBe(false);
  expect(x.reader.body.split('--123456789000000000000987654321').length).toBeGreaterThan(20);
  expect(lab.ask(`http://${ip}/`).body).toBe('hello');
  x.stop(lab.now);
  lab.run(1);
  expect(lab.lines().at(-1)).toBe('over b006');
  expect(lab.notes()).toBe('');
});

test('says why other pages wait when one server does both', () => {
  const { lab, ip } = served(`${PAGE}\n${STREAM}`, `${INDEX} ${STREAM_URI} httpd_register_uri_handler(server, &s);`);
  const x = lab.net.ask(lab.net.phone, { address: `http://${ip}/stream`, patience: Infinity }, lab.now);
  lab.run(1);
  const y = lab.net.ask(lab.net.phone, { address: `http://${ip}/` }, lab.now);
  lab.run(5);
  expect(y.look(lab.now).done).toBe(false);
  expect(lab.notes()).toContain('Start a second server for the stream');
  x.stop(lab.now);
  lab.run(1);
  expect(y.look(lab.now).reader.body).toBe('hello');
});

test('handlers for errors, wildcards, a full list and a port that is taken', () => {
  const { lab, ip } = served(
    `static esp_err_t any(httpd_req_t *req) { return httpd_resp_sendstr(req, req->uri); }
static esp_err_t lost(httpd_req_t *req, httpd_err_code_t err) { httpd_resp_set_status(req, "302 Temporary Redirect"); httpd_resp_set_hdr(req, "Location", "/"); httpd_resp_send(req, "Redirect", HTTPD_RESP_USE_STRLEN); return ESP_OK; }`,
    `httpd_uri_t u = { .uri = "/files/*", .method = HTTP_GET, .handler = any, .user_ctx = NULL };
    Serial.printf("%x ", httpd_register_uri_handler(server, &u));
    Serial.printf("%x ", httpd_register_uri_handler(server, &u));
    u.uri = "/more"; Serial.printf("%x ", httpd_register_uri_handler(server, &u));
    u.uri = "/last"; Serial.printf("%x ", httpd_register_uri_handler(server, &u));
    httpd_register_err_handler(server, HTTPD_404_NOT_FOUND, lost);
    httpd_handle_t other = NULL; Serial.printf("%d %s\\n", httpd_start(&other, &config), esp_err_to_name(ESP_ERR_HTTPD_HANDLERS_FULL));`,
    'config.uri_match_fn = httpd_uri_match_wildcard; config.max_uri_handlers = 2;',
  );
  const address = lab.lines()[1]!;
  expect(ip).toBe('0 b002 0 b001 -1 ESP_ERR_HTTPD_HANDLERS_FULL');
  expect(lab.ask(`http://${address}/files/a/b.txt?x=1`).body).toBe('/files/a/b.txt?x=1');
  const x = lab.ask(`http://${address}/nowhere`);
  expect([x.status, x.header('Location')]).toEqual([302, '/']);
  expect(lab.notes()).toContain('config.max_uri_handlers = 16;');
  expect(lab.notes()).toContain('There is a server at port 80 already');
});

test('talks over a WebSocket, and sends to all from another task', () => {
  const { lab, ip } = served(
    `static esp_err_t ws(httpd_req_t *req) {
  if (req->method == HTTP_GET) { Serial.printf("hello %d\\n", httpd_req_to_sockfd(req)); return ESP_OK; }
  httpd_ws_frame_t f;
  memset(&f, 0, sizeof(httpd_ws_frame_t));
  f.type = HTTPD_WS_TYPE_TEXT;
  esp_err_t e = httpd_ws_recv_frame(req, &f, 0);
  if (e != ESP_OK) return e;
  uint8_t *buf = (uint8_t *)calloc(1, f.len + 1);
  f.payload = buf;
  e = httpd_ws_recv_frame(req, &f, f.len);
  Serial.printf("got %s %d %d\\n", (char *)f.payload, f.type, f.len);
  e = httpd_ws_send_frame(req, &f);
  free(buf);
  return e;
}
void all(void *arg) {
  httpd_handle_t hd = (httpd_handle_t)arg;
  size_t n = 7; int fds[7];
  httpd_ws_frame_t f; memset(&f, 0, sizeof(f));
  f.payload = (uint8_t *)"tick"; f.len = 4; f.type = HTTPD_WS_TYPE_TEXT;
  if (httpd_get_client_list(hd, &n, fds) != ESP_OK) return;
  for (int i = 0; i < n; i++) if (httpd_ws_get_fd_info(hd, fds[i]) == HTTPD_WS_CLIENT_WEBSOCKET) httpd_ws_send_frame_async(hd, fds[i], &f);
}
bool asked = false;`,
    'httpd_uri_t u = { .uri = "/ws", .method = HTTP_GET, .handler = ws, .user_ctx = NULL, .is_websocket = true }; httpd_register_uri_handler(server, &u);',
    '',
    'if (!asked && millis() > 6000) { asked = true; httpd_queue_work(server, all, server); }',
  );
  const line = lab.net.dial(lab.net.phone, `ws://${ip}/ws`, lab.now)!;
  lab.run(0.2);
  line.say('led on', false, lab.now);
  lab.run(0.3);
  expect(lab.lines().slice(1)).toEqual(['hello 51', 'got led on 1 6']);
  expect(line.inbox.take(lab.now)).toEqual({ data: 'led on', binary: false });
  lab.run(2);
  expect(line.inbox.take(lab.now)).toEqual({ data: 'tick', binary: false });
  line.leave(lab.now);
  lab.run(0.5);
});

test('an answer that is forgotten is explained, and a server can stop', () => {
  const { lab, ip } = served(`static esp_err_t nothing(httpd_req_t *req) { return ESP_OK; }`, 'httpd_uri_t u = { .uri = "/", .method = HTTP_GET, .handler = nothing, .user_ctx = NULL }; httpd_register_uri_handler(server, &u);', '', 'if (server && millis() > 9000) { Serial.printf("%d\\n", httpd_stop(server)); server = NULL; }');
  const x = lab.net.ask(lab.net.phone, { address: `http://${ip}/` }, lab.now);
  lab.run(1);
  expect(x.look(lab.now).done).toBe(false);
  expect(lab.notes()).toContain('The function for "/" sent no answer');
  lab.run(6);
  expect(lab.lines().at(-1)).toBe('0');
  expect(lab.ask(`http://${ip}/`).trouble).toBe('refused');
});
