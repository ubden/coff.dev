import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { ESP8266_HTTP_CLIENT, HTTP_CLIENT } from './net-ask.ts';
import { ASYNC_TCP, ASYNC_WEB_SERVER, WEB_SOCKETS_SERVER } from './net-async.ts';
import { ADDRESS } from './net-base.ts';
import { WIFI_CLIENT, WIFI_SECURE, WIFI_SSL, WIFI_UDP } from './net-client.ts';
import { ESP_HTTP_SERVER } from './net-httpd.ts';
import { ARDUINO_JSON_VAR } from './net-json-var.ts';
import { ARDUINO_JSON } from './net-json.ts';
import { PUB_SUB } from './net-mqtt.ts';
import { ESP8266_MDNS, MDNS, OTA, PICO_MDNS } from './net-names.ts';
import { DNS_SERVER, WIFI_MANAGER } from './net-portal.ts';
import { NTP_CLIENT, TIME } from './net-time.ts';
import { ESP8266_WEB_SERVER, URI_BRACES, WEB_SERVER } from './net-web.ts';
import { ESP8266_MULTI, ESP8266_WIFI, NETWORK, WIFI, WIFI_HANDLER, WIFI_MULTI, WIFI_NINA, WIFI_S3 } from './net-wifi.ts';

/** The machine only knows numbers: a `true` from here becomes the 1 that a program has. */
const plain = (functions: Functions): Functions =>
  Object.fromEntries(
    Object.entries(functions).map(([text, run]) => [
      text,
      (m: Machine, ...values: never[]) => {
        const v = run(m, ...values);
        return typeof v === 'boolean' ? Number(v) : v;
      },
    ]),
  );
const numbers = (library: Library): Library => ({
  ...library,
  ...(library.functions && { functions: plain(library.functions) }),
  ...(library.classes && { classes: Object.fromEntries(Object.entries(library.classes).map(([name, c]) => [name, { ...c, methods: plain(c.methods) }])) }),
});

const ALL: Record<string, Library> = {
  'WiFi.h': WIFI,
  'ESP8266WiFi.h': ESP8266_WIFI,
  'WiFiS3.h': WIFI_S3,
  'WiFiNINA.h': WIFI_NINA,
  'WiFiMulti.h': WIFI_MULTI,
  'ESP8266WiFiMulti.h': ESP8266_MULTI,
  'WiFiClient.h': WIFI_CLIENT,
  'WiFiClientSecure.h': WIFI_SECURE,
  'WiFiSSLClient.h': WIFI_SSL,
  'WiFiUdp.h': WIFI_UDP,
  'Network.h': NETWORK,
  'NetworkClient.h': NETWORK,
  'NetworkServer.h': NETWORK,
  'NetworkUdp.h': NETWORK,
  'NetworkClientSecure.h': { ...NETWORK, needs: ['WiFi.h', 'WiFiClientSecure.h'] },
  'WiFiEventHandler.h': WIFI_HANDLER,
  'IPAddress.h': ADDRESS,
  'WebServer.h': WEB_SERVER,
  'ESP8266WebServer.h': ESP8266_WEB_SERVER,
  'uri/UriBraces.h': URI_BRACES,
  'time.h': TIME,
  'NTPClient.h': NTP_CLIENT,
  'HTTPClient.h': HTTP_CLIENT,
  'ESP8266HTTPClient.h': ESP8266_HTTP_CLIENT,
  'ESPmDNS.h': MDNS,
  'ESP8266mDNS.h': ESP8266_MDNS,
  'LEAmDNS.h': PICO_MDNS,
  'ArduinoOTA.h': OTA,
  'DNSServer.h': DNS_SERVER,
  'WiFiManager.h': WIFI_MANAGER,
  'ESPAsyncWebServer.h': ASYNC_WEB_SERVER,
  'AsyncTCP.h': ASYNC_TCP,
  'ESPAsyncTCP.h': ASYNC_TCP,
  'WebSocketsServer.h': WEB_SOCKETS_SERVER,
  'esp_http_server.h': ESP_HTTP_SERVER,
  'PubSubClient.h': PUB_SUB,
  'ArduinoJson.h': ARDUINO_JSON,
  'Arduino_JSON.h': ARDUINO_JSON_VAR,
};

/** WiFi, web servers and everything that needs a network. */
export const NET: Record<string, Library> = Object.fromEntries(Object.entries(ALL).map(([header, library]) => [header, numbers(library)]));
