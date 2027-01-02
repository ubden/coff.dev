import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';

/**
 * Small helpers that stand beside the official examples: letters of an address, and an address that is typed.
 * https://github.com/espressif/esp-idf/tree/v5.5/examples/common_components/protocol_examples_common
 */

const letters = (from: unknown, count: number): number[] => (from instanceof Ref ? (from.at.slice(from.i, from.i + count) as number[]) : []);
const put = (m: Machine, to: Ref, bytes: readonly number[]): void => {
  if (to.i + bytes.length >= to.at.length) m.stop(`Hedef dizide ${to.at.length - to.i} harflik yer var, ama ${bytes.length + 1} gerekiyor. Bir harf "%20" gibi üç harf olabilir.`, `The array has room for ${to.at.length - to.i} letters, but it takes ${bytes.length + 1}. One letter can become three, such as "%20".`);
  [...bytes, 0].forEach((c, i) => (to.at[to.i + i] = c));
};
/** Letters that may stand in an address as they are. */
const PLAIN = /[A-Za-z0-9\-._~]/;
export const EXAMPLE_UTILS: Library = {
  functions: {
    'uint32_t example_uri_encode(char* to, const char* from, size_t count)': (m: Machine, to: Ref, from: unknown, count: number) => {
      const bytes = letters(from, count);
      const out = bytes.flatMap((c) => (PLAIN.test(String.fromCharCode(c)) ? [c] : Array.from(`%${(c & 255).toString(16).toUpperCase().padStart(2, '0')}`, (x) => x.charCodeAt(0))));
      put(m, to, out);
      return out.length;
    },
    'void example_uri_decode(char* to, const char* from, size_t count)': (m: Machine, to: Ref, from: unknown, count: number) => {
      const text = String.fromCharCode(...letters(from, count).map((c) => c & 255));
      put(m, to, Array.from(text.replace(/%([0-9a-f]{2})/gi, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16))), (c) => c.charCodeAt(0)));
    },
  },
};

/** addr_from_stdin.h: waits for an address that is typed, and looks it up. */
export const ADDR_FROM_STDIN: Library = {
  needs: ['stdio.h', 'string.h', 'esp_err.h', 'lwip/sockets.h', 'lwip/netdb.h', 'protocol_examples_common.h'],
  code: `esp_err_t get_addr_from_stdin(int port, int sock_type, int *ip_protocol, int *addr_family, struct sockaddr_storage *dest_addr) {
  char typed[128];
  example_configure_stdin_stdout();
  do fgets(typed, sizeof(typed), stdin); while (typed[0] == '\\n');
  typed[strcspn(typed, "\\n")] = 0;
  struct addrinfo hints = {};
  struct addrinfo *found = NULL;
  hints.ai_family = AF_INET;
  hints.ai_socktype = sock_type;
  if (getaddrinfo(typed, NULL, &hints, &found) != 0 || found == NULL) return ESP_FAIL;
  memcpy(dest_addr, found->ai_addr, sizeof(struct sockaddr_in));
  ((struct sockaddr_in *)dest_addr)->sin_port = htons(port);
  *ip_protocol = IPPROTO_IP;
  *addr_family = AF_INET;
  freeaddrinfo(found);
  return ESP_OK;
}`,
};

/** esp_tls_crypto.h: the two sums that web servers need. */
export const TLS_CRYPTO: Library = {
  needs: ['mbedtls/base64.h', 'mbedtls/sha1.h'],
  code: `int esp_crypto_base64_encode(unsigned char *dst, size_t dlen, size_t *olen, const unsigned char *src, size_t slen) { return mbedtls_base64_encode(dst, dlen, olen, src, slen); }
int esp_crypto_sha1(const unsigned char *input, size_t ilen, unsigned char output[20]) { return mbedtls_sha1(input, ilen, output); }`,
};
