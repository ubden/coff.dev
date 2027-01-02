import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { build } from '../src/index.ts';
import { load } from '../../project/test/desk.ts';
import { said, station } from './idf-station.ts';
import { ESP32, Lab, ROUTER } from './net-lab.ts';

/** Checksums, base64, ping and the helper of the examples for ESP-IDF. */

const run = (body: string, heads: string, seconds = 0.5) => {
  const lab = new Lab({ u: { item: ESP32, source: `#include <stdio.h>\n#include <string.h>\n${heads}\nvoid app_main(void)\n{\n${body}\n}` } });
  lab.run(seconds);
  return said(lab);
};
const hex = (kind: string, text: string) => createHash(kind).update(text).digest('hex');
const TEXT = 'The lamp is on. Çok güzel. 0123456789 0123456789 0123456789 0123456789';

describe('checksums', () => {
  it('SHA-256, SHA-1 and MD5 in pieces and at once', () => {
    const show = (n: number) => `for (int i = 0; i < ${n}; i++) printf("%02x", out[i]); printf("\\n");`;
    expect(
      run(
        `  const char *text = "${TEXT}"; unsigned char out[32]; size_t n = strlen(text);
  mbedtls_sha256_context ctx;
  mbedtls_sha256_init(&ctx);
  mbedtls_sha256_starts(&ctx, 0);
  mbedtls_sha256_update(&ctx, (const unsigned char *)text, 10);
  mbedtls_sha256_update(&ctx, (const unsigned char *)text + 10, n - 10);
  mbedtls_sha256_finish(&ctx, out);
  mbedtls_sha256_free(&ctx);
  ${show(32)}
  mbedtls_sha256((const unsigned char *)text, n, out, 0); ${show(32)}
  mbedtls_sha1((const unsigned char *)text, n, out); ${show(20)}
  mbedtls_md5((const unsigned char *)text, n, out); ${show(16)}
  md5_context_t c; esp_rom_md5_init(&c); esp_rom_md5_update(&c, text, n); esp_rom_md5_final(out, &c); ${show(16)}
  const mbedtls_md_info_t *info = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
  mbedtls_md_context_t md; mbedtls_md_init(&md);
  printf("%d\\n", mbedtls_md_setup(&md, info, 1));
  mbedtls_md_hmac_starts(&md, (const unsigned char *)"key", 3);
  mbedtls_md_hmac_update(&md, (const unsigned char *)text, n);
  mbedtls_md_hmac_finish(&md, out); ${show(32)}
  mbedtls_md_hmac(info, (const unsigned char *)"key", 3, (const unsigned char *)text, n, out); ${show(32)}`,
        '#include "mbedtls/sha256.h"\n#include "mbedtls/sha1.h"\n#include "mbedtls/md5.h"\n#include "mbedtls/md.h"\n#include "esp_rom_md5.h"',
      ),
    ).toEqual([hex('sha256', TEXT), hex('sha256', TEXT), hex('sha1', TEXT), hex('md5', TEXT), hex('md5', TEXT), '0', ...Array(2).fill(createHmac('sha256', 'key').update(TEXT).digest('hex'))]);
  });
  it('the checksums of the ROM, also over a struct and in two pieces', () => {
    expect(
      run(
        `  const uint8_t *t = (const uint8_t *)"123456789";
  printf("%08lx %08lx\\n", (unsigned long)esp_rom_crc32_le(0, t, 9), (unsigned long)esp_rom_crc32_le(esp_rom_crc32_le(0, t, 4), t + 4, 5));
  printf("%08lx\\n", (unsigned long)esp_crc32_be(0, t, 9));
  printf("%04x %04x\\n", (uint16_t)~esp_rom_crc16_le((uint16_t)~0x0000, t, 9), (uint16_t)~esp_rom_crc16_be((uint16_t)~0xffff, t, 9));
  printf("%02x\\n", (uint8_t)~esp_rom_crc8_be((uint8_t)~0x00, t, 9));
  struct { uint16_t a; uint16_t b; uint32_t crc; } keep = { 0x3231, 0x3433, 0 };
  printf("%d\\n", esp_rom_crc32_le(0, (uint8_t const *)&keep, 4) == esp_rom_crc32_le(0, t, 4));`,
        '#include "esp_rom_crc.h"\n#include "esp_crc.h"',
      ),
    ).toEqual(['cbf43926 cbf43926', 'fc891918', '2189 29b1', 'f4', '1']);
  });
  it('base64 there and back, with its two errors', () => {
    expect(
      run(
        `  unsigned char out[64]; unsigned char back[64]; size_t n = 0, k = 0;
  int e = mbedtls_base64_encode(out, sizeof(out), &n, (const unsigned char *)"user:pass12", 11);
  printf("%d %d %s\\n", e, (int)n, out);
  e = mbedtls_base64_decode(back, sizeof(back), &k, out, n); back[k] = 0;
  printf("%d %d %s\\n", e, (int)k, back);
  e = mbedtls_base64_encode(NULL, 0, &n, (const unsigned char *)"user:pass12", 11); printf("%d %d\\n", e == MBEDTLS_ERR_BASE64_BUFFER_TOO_SMALL, (int)n);
  e = mbedtls_base64_decode(back, sizeof(back), &k, (const unsigned char *)"ab*d", 4); printf("%d\\n", e == MBEDTLS_ERR_BASE64_INVALID_CHARACTER);`,
        '#include "mbedtls/base64.h"',
      ),
    ).toEqual(['0 16 dXNlcjpwYXNzMTI=', '0 11 user:pass12', '1 17', '1']);
    const lab = new Lab({ u: { item: ESP32, source: '#include <base64.h>\nvoid setup() { Serial.begin(115200); Serial.println(base64::encode("user:pass")); Serial.println(base64::encode((const uint8_t *)"abc", 2)); Serial.println(base64::decode("dXNlcjpwYXNz")); }\nvoid loop() {}' } });
    lab.run(0.2);
    expect(lab.lines()).toEqual(['dXNlcjpwYXNz', 'YWI=', 'user:pass']);
  });
});

const PING = `static void ok(esp_ping_handle_t hdl, void *args)
{
    uint8_t ttl; uint16_t seqno; uint32_t elapsed_time, recv_len; ip_addr_t target_addr;
    esp_ping_get_profile(hdl, ESP_PING_PROF_SEQNO, &seqno, sizeof(seqno));
    esp_ping_get_profile(hdl, ESP_PING_PROF_TTL, &ttl, sizeof(ttl));
    esp_ping_get_profile(hdl, ESP_PING_PROF_IPADDR, &target_addr, sizeof(target_addr));
    esp_ping_get_profile(hdl, ESP_PING_PROF_SIZE, &recv_len, sizeof(recv_len));
    esp_ping_get_profile(hdl, ESP_PING_PROF_TIMEGAP, &elapsed_time, sizeof(elapsed_time));
    printf("%" PRIu32 " bytes from %s icmp_seq=%d ttl=%d %s\\n", recv_len, inet_ntoa(target_addr.u_addr.ip4), seqno, ttl, elapsed_time < 20 ? "fast" : "slow");
}
static void late(esp_ping_handle_t hdl, void *args)
{
    uint16_t seqno; ip_addr_t target_addr;
    esp_ping_get_profile(hdl, ESP_PING_PROF_SEQNO, &seqno, sizeof(seqno));
    esp_ping_get_profile(hdl, ESP_PING_PROF_IPADDR, &target_addr, sizeof(target_addr));
    printf("From %s icmp_seq=%d timeout\\n", inet_ntoa(target_addr.u_addr.ip4), seqno);
}
static void done(esp_ping_handle_t hdl, void *args)
{
    uint32_t transmitted, received, total_time_ms;
    esp_ping_get_profile(hdl, ESP_PING_PROF_REQUEST, &transmitted, sizeof(transmitted));
    esp_ping_get_profile(hdl, ESP_PING_PROF_REPLY, &received, sizeof(received));
    esp_ping_get_profile(hdl, ESP_PING_PROF_DURATION, &total_time_ms, sizeof(total_time_ms));
    printf("%s: %" PRIu32 " packets transmitted, %" PRIu32 " received\\n", (const char *)args, transmitted, received);
    esp_ping_delete_session(hdl);
}
static void start(const char *name, uint32_t count)
{
    ip_addr_t target_addr;
    struct addrinfo hint;
    struct addrinfo *res = NULL;
    memset(&hint, 0, sizeof(hint));
    memset(&target_addr, 0, sizeof(target_addr));
    if (getaddrinfo(name, NULL, &hint, &res) != 0) { printf("unknown host %s\\n", name); return; }
    struct in_addr addr4 = ((struct sockaddr_in *)(res->ai_addr))->sin_addr;
    inet_addr_to_ip4addr(ip_2_ip4(&target_addr), &addr4);
    freeaddrinfo(res);
    esp_ping_config_t ping_config = ESP_PING_DEFAULT_CONFIG();
    ping_config.target_addr = target_addr;
    ping_config.count = count;
    esp_ping_callbacks_t cbs = { .on_ping_success = ok, .on_ping_timeout = late, .on_ping_end = done, .cb_args = "foobar" };
    esp_ping_handle_t ping;
    esp_ping_new_session(&ping_config, &cbs, &ping);
    esp_ping_start(ping);
}`;
it('ping asks the router and somebody who is not there', () => {
  const lab = new Lab({ u: { item: ESP32, source: station(`${PING}\nstatic void work(void) { start("192.168.1.1", 2); vTaskDelay(pdMS_TO_TICKS(2500)); start("192.168.1.77", 2); }`, { heads: '#include <inttypes.h>\n#include "lwip/inet.h"\n#include "lwip/netdb.h"\n#include "lwip/sockets.h"\n#include "ping/ping_sock.h"' }) } });
  lab.run(12);
  expect(said(lab).slice(2)).toEqual(['64 bytes from 192.168.1.1 icmp_seq=1 ttl=64 fast', '64 bytes from 192.168.1.1 icmp_seq=2 ttl=64 fast', 'foobar: 2 packets transmitted, 2 received', 'From 192.168.1.77 icmp_seq=1 timeout', 'From 192.168.1.77 icmp_seq=2 timeout', 'foobar: 2 packets transmitted, 0 received']);
});

describe('protocol_examples_common.h', () => {
  const source = `#include <stdio.h>
#include "nvs_flash.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "protocol_examples_common.h"
void app_main(void)
{
    ESP_ERROR_CHECK(nvs_flash_init());
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    esp_err_t e = example_connect();
    printf("connect %s\\n", esp_err_to_name(e));
    if (e != ESP_OK) return;
    esp_netif_ip_info_t ip;
    printf("%s\\n", esp_err_to_name(esp_netif_get_ip_info(get_example_netif(), &ip)));
    printf("disconnect %s\\n", esp_err_to_name(example_disconnect()));
    printf("again %s\\n", esp_err_to_name(example_connect()));
}`;
  it('joins the network that the settings of the project name', () => {
    const project = (name: string) => {
      const lab = new Lab({ u: { item: ESP32, source, files: [{ name: 'sdkconfig.defaults', text: `CONFIG_EXAMPLE_WIFI_SSID="${name}"\nCONFIG_EXAMPLE_WIFI_PASSWORD="green tree"\nCONFIG_EXAMPLE_WIFI_CONN_MAX_RETRY=1\n` }] }, r: { item: ROUTER, props: { name: 'Garden', password: 'green tree' } } });
      lab.run(20);
      return lab;
    };
    const good = project('Garden');
    expect(said(good)).toEqual(['connect ESP_OK', 'ESP_OK', 'disconnect ESP_OK', 'again ESP_OK']);
    expect(good.lines().join('\n')).toMatch(/example_connect: Connected to example_netif_sta/);
    expect(said(project('Gardn'))).toEqual(['connect ESP_FAIL']);
  });
  it('without them it takes the values of the helper and says so', () => {
    const lab = new Lab({ u: { item: ESP32, source } });
    lab.run(20);
    expect(said(lab)[0]).toBe('connect ESP_OK');
    expect(lab.notes()).toContain('CONFIG_EXAMPLE_WIFI_SSID');
  });
});

it('what cannot be here says so and what to do instead', () => {
  const rows = [
    ['esp_smartconfig.h', 'wifi_config_t', ''],
    ['esp_wps.h', 'WPS', ''],
    // These stand in many programs that do not use them, so only the line that does gets the message.
    ['esp_ota_ops.h', 'button', 'esp_ota_mark_app_valid_cancel_rollback();'],
    ['esp_https_ota.h', 'OTA', 'esp_https_ota_config_t how;'],
    ['esp_eth.h', 'esp_wifi.h', 'esp_eth_handle_t eth;'],
    ['mbedtls/aes.h', 'mbedtls/sha256.h', 'mbedtls_aes_context c;'],
  ] as const;
  for (const [header, word, use] of rows) {
    const program = (body: string) => build(`#include "${header}"\nvoid app_main(void) { ${body} }`, load(ESP32)).problem?.text;
    if (use) expect(program(''), header).toBeUndefined();
    const text = program(use)!;
    expect(text.en, header).toContain(word);
    expect(text.tr, header).toMatch(/burada/i);
  }
});
