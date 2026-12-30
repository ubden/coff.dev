// The light on the board blinks, and Coff.dev shows it.
// It cannot show the colour light that many boards with an ESP32-S3 or ESP32-C3 have.
// SPDX-License-Identifier: MIT OR Apache-2.0

#include <CoffLink.h>

// Some boards have no light that a program can switch.
// Put an LED with a resistor on this pin then.
#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

void setup() {
  Serial.begin(115200);
  CoffLink.begin();
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  CoffLink.update();

  digitalWrite(LED_BUILTIN, HIGH);
  CoffLink.delay(500);  // waits like delay(500), and the drawing stays live
  digitalWrite(LED_BUILTIN, LOW);
  CoffLink.delay(500);
}
