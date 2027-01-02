// The light on the board blinks, and Coff.dev shows it without a cable: over the WiFi of your home.
// For ESP32, ESP8266 and Raspberry Pi Pico W.
// SPDX-License-Identifier: MIT OR Apache-2.0
//
// 1. Write the name and the password of your network, and a password for Coff.dev that you choose.
// 2. Upload the program and read the address in the serial monitor.
// 3. In the installed Coff.dev: Network > My device > My board. Type the address and your password.

#include <CoffLinkWiFi.h>

const char NETWORK[] = "";
const char NETWORK_PASSWORD[] = "";
const char LINK_PASSWORD[] = "";  // 8 to 64 signs, not the password of your network

#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);

  WiFi.begin(NETWORK, NETWORK_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(100);
  CoffLinkWiFi.begin(LINK_PASSWORD);
}

void loop() {
  CoffLinkWiFi.update();

  digitalWrite(LED_BUILTIN, HIGH);
  CoffLinkWiFi.delay(500);  // waits like delay(500), and the drawing stays live
  digitalWrite(LED_BUILTIN, LOW);
  CoffLinkWiFi.delay(500);
}
