// CoffLinkWiFi: the same as CoffLink, over WiFi in place of the USB cable.
// SPDX-License-Identifier: MIT OR Apache-2.0
//
//   #include <CoffLinkWiFi.h>
//   void setup() {
//     Serial.begin(115200);
//     WiFi.begin("name of your network", "its password");
//     while (WiFi.status() != WL_CONNECTED) delay(100);
//     CoffLinkWiFi.begin("a password for Coff.dev");
//   }
//   void loop() { CoffLinkWiFi.update(); }
//
// PROTOCOL.md says what goes through the air. It is not encrypted: whoever reads along in your network sees the pins,
// but nobody gets in without the password, and the password itself is never sent.

#ifndef COFF_LINK_WIFI_H
#define COFF_LINK_WIFI_H

#include <CoffLink.h>

#if defined(ARDUINO_ARCH_ESP32)
#include <WiFi.h>
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
#include <esp_random.h>
#endif
#elif defined(ARDUINO_ARCH_ESP8266)
#include <ESP8266WiFi.h>
#elif defined(ARDUINO_ARCH_RP2040) && !defined(ARDUINO_ARCH_MBED)
#include <WiFi.h>
#else
#error "CoffLinkWiFi works on ESP32, ESP8266 and Raspberry Pi Pico W. Use CoffLink and the USB cable on other boards."
#endif

// The door where nobody chooses another one.
#define COFF_LINK_PORT 2633

// SHA-256 (FIPS 180-4) and HMAC (RFC 2104), for the password.
static const uint32_t COFF_LINK_ROUNDS[64] = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};

class CoffLinkSum {
 public:
  CoffLinkSum() {
    const uint32_t first[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
    for (int i = 0; i < 8; i++) h[i] = first[i];
  }

  void add(uint8_t b) {
    block[size % 64] = b;
    size++;
    if (size % 64 == 0) turn();
  }

  void end(uint8_t *out) {
    const uint32_t bits = size * 8;
    add(0x80);
    while (size % 64 != 60) add(0);
    for (int i = 3; i >= 0; i--) add(bits >> (i * 8));
    for (int i = 0; i < 32; i++) out[i] = h[i / 4] >> ((3 - i % 4) * 8);
  }

 private:
  static uint32_t round(uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }

  void turn() {
    uint32_t w[64];
    for (int i = 0; i < 64; i++) {
      if (i < 16) {
        w[i] = (uint32_t(block[i * 4]) << 24) | (uint32_t(block[i * 4 + 1]) << 16) | (uint32_t(block[i * 4 + 2]) << 8) | block[i * 4 + 3];
      } else {
        const uint32_t a = w[i - 15];
        const uint32_t b = w[i - 2];
        w[i] = w[i - 16] + (round(a, 7) ^ round(a, 18) ^ (a >> 3)) + w[i - 7] + (round(b, 17) ^ round(b, 19) ^ (b >> 10));
      }
    }
    uint32_t s[8];
    for (int i = 0; i < 8; i++) s[i] = h[i];
    for (int i = 0; i < 64; i++) {
      const uint32_t one = s[7] + (round(s[4], 6) ^ round(s[4], 11) ^ round(s[4], 25)) + ((s[4] & s[5]) ^ (~s[4] & s[6])) + COFF_LINK_ROUNDS[i] + w[i];
      const uint32_t two = (round(s[0], 2) ^ round(s[0], 13) ^ round(s[0], 22)) + ((s[0] & s[1]) ^ (s[0] & s[2]) ^ (s[1] & s[2]));
      for (int k = 7; k > 0; k--) s[k] = s[k - 1];
      s[4] += one;
      s[0] = one + two;
    }
    for (int i = 0; i < 8; i++) h[i] += s[i];
  }

  uint32_t h[8];
  uint8_t block[64];
  uint32_t size = 0;
};

class CoffLinkWiFiClass {
 public:
  CoffLinkWiFiClass() : server(COFF_LINK_PORT) {}

  // Call it in setup(), when the board is in the network. Coff.dev asks for the same password.
  // False: the password has fewer than 8 signs or more than 64.
  bool begin(const char *password, uint16_t port = COFF_LINK_PORT) {
    const size_t size = strlen(password);
    if (size < 8 || size > 64) {
      Serial.println("CoffLink: the password needs 8 to 64 signs");
      return false;
    }
    strcpy(secret, password);
    server.begin(port);
    open = true;
    IPAddress ip = WiFi.localIP();
    // The board may be in a network of its own.
    if (ip[0] == 0) ip = WiFi.softAPIP();
    Serial.print("CoffLink: ");
    Serial.print(ip);
    if (port != COFF_LINK_PORT) {
      Serial.print(":");
      Serial.print(port);
    }
    Serial.println();
    return true;
  }

  // Call it in loop(). It takes a moment at most and never changes a pin.
  void update() {
    if (!open) return;
    WiFiClient caller = server.accept();
    if (caller) {
      if (step != ALONE) {
        caller.print("CoffLink busy\n");
        caller.stop();
      } else if (resting && millis() - since < REST) {
        // Nobody may try one password after the other.
        caller.stop();
      } else {
        greet(caller);
      }
    }
    if (step == GREETING) listen();
    if (step == TALKING) {
      // The computer sends an empty line each second. Without it the board would wait for somebody who is gone.
      while (guest.available() && guest.peek() == '\n') {
        guest.read();
        since = millis();
      }
      if (!guest.connected() || millis() - since > SILENCE) hangUp();
      else CoffLink.update();
    }
  }

  // Waits like delay(), and the drawing stays live in the meantime.
  void delay(unsigned long ms) {
    const unsigned long start = millis();
    update();
    while (millis() - start < ms) {
      ::delay(1);
      update();
    }
  }

 private:
  enum Step { ALONE, GREETING, TALKING };
  static const unsigned long PATIENCE = 5000;
  static const unsigned long SILENCE = 5000;
  static const unsigned long REST = 1000;
  // Two numbers and the proof: 32 signs, a space, 64 signs.
  static const int LINE = 97;

  static uint32_t chance() {
#if defined(ARDUINO_ARCH_ESP32)
    return esp_random();
#elif defined(ARDUINO_ARCH_ESP8266)
    return ESP.random();
#else
    return rp2040.hwrand32();
#endif
  }
  static char sign(uint8_t v) { return v < 10 ? '0' + v : 'a' + v - 10; }

  void greet(WiFiClient &caller) {
    guest = caller;
    guest.setNoDelay(true);
    for (int i = 0; i < 32; i += 8) {
      uint32_t r = chance();
      for (int k = 0; k < 8; k++) {
        mine[i + k] = sign(r & 15);
        r >>= 4;
      }
    }
    mine[32] = 0;
    guest.print("CoffLink 1 ");
    guest.print(mine);
    guest.print("\n");
    got = 0;
    resting = false;
    since = millis();
    step = GREETING;
  }

  void listen() {
    while (guest.available()) {
      const int c = guest.read();
      if (c == '\r') continue;
      if (c == '\n') {
        line[got] = 0;
        answer();
        return;
      }
      if (got >= LINE) {
        refuse();
        return;
      }
      line[got++] = c;
    }
    if (!guest.connected() || millis() - since > PATIENCE) hangUp();
  }

  void answer() {
    if (got != LINE || line[32] != ' ') {
      refuse();
      return;
    }
    line[32] = 0;
    char proof[65];
    prove("computer ", proof);
    // Looks at every sign, so that the time it takes tells nothing.
    uint8_t wrong = 0;
    for (int i = 0; i < 64; i++) wrong |= proof[i] ^ line[33 + i];
    if (wrong) {
      refuse();
      return;
    }
    prove("board ", proof);
    guest.print("ok ");
    guest.print(proof);
    guest.print("\n");
    since = millis();
    step = TALKING;
    CoffLink.begin(guest);
  }

  void refuse() {
    guest.print("no\n");
    hangUp();
    resting = true;
    since = millis();
  }

  void hangUp() {
    CoffLink.end();
    guest.stop();
    step = ALONE;
  }

  // HMAC-SHA256 of "computer <number of the board> <number of the computer>", or of the same with "board".
  void prove(const char *who, char *out) {
    uint8_t sum[32];
    {
      CoffLinkSum inner;
      key(inner, 0x36);
      words(inner, who);
      words(inner, mine);
      inner.add(' ');
      words(inner, line);
      inner.end(sum);
    }
    CoffLinkSum outer;
    key(outer, 0x5c);
    for (int i = 0; i < 32; i++) outer.add(sum[i]);
    outer.end(sum);
    for (int i = 0; i < 32; i++) {
      out[i * 2] = sign(sum[i] >> 4);
      out[i * 2 + 1] = sign(sum[i] & 15);
    }
    out[64] = 0;
  }
  void key(CoffLinkSum &sum, uint8_t with) {
    const int size = strlen(secret);
    for (int i = 0; i < 64; i++) sum.add(uint8_t(i < size ? secret[i] : 0) ^ with);
  }
  static void words(CoffLinkSum &sum, const char *text) {
    while (*text) sum.add(*text++);
  }

  WiFiServer server;
  WiFiClient guest;
  Step step = ALONE;
  bool open = false;
  bool resting = false;
  unsigned long since = 0;
  int got = 0;
  char secret[65];
  char mine[33];
  char line[LINE + 1];
};

static CoffLinkWiFiClass CoffLinkWiFi;

#endif
