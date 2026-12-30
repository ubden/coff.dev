// A knob on A0 sets how bright a light on pin 9 shines. A button from pin 2 to GND switches it off.
// Coff.dev shows the voltage of the knob, the button and the light.
// SPDX-License-Identifier: MIT OR Apache-2.0
//
// The pins fit an Arduino Uno or Nano. Choose others for your board.

#include <CoffLink.h>

const int KNOB = A0;
const int BUTTON = 2;
const int LIGHT = 9;

unsigned long lastPrint = 0;

void setup() {
  Serial.begin(115200);
  CoffLink.begin();
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LIGHT, OUTPUT);
}

void loop() {
  CoffLink.update();

  int knob = CoffLink.analogRead(KNOB);
  bool pressed = digitalRead(BUTTON) == LOW;
  CoffLink.analogWrite(LIGHT, pressed ? 0 : knob / 4);

  // What the program writes itself stays readable. Coff.dev keeps it apart.
  if (millis() - lastPrint >= 1000) {
    lastPrint = millis();
    Serial.print("knob: ");
    Serial.println(knob);
  }
}
