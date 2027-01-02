// CoffLink: shows the pins of a real board live in the drawing of Coff.dev.
// SPDX-License-Identifier: MIT OR Apache-2.0
//
//   #include <CoffLink.h>
//   void setup() { Serial.begin(115200); CoffLink.begin(); }
//   void loop()  { CoffLink.update(); }

#ifndef COFF_LINK_H
#define COFF_LINK_H

#include <Arduino.h>

#define COFF_LINK_VERSION "0.1.0"

#if defined(__AVR_ATtiny85__) || defined(__AVR_ATtiny45__)
#error "CoffLink needs a board whose Serial reaches the computer. This one has none."
#endif

// Numbers that the library goes through. Not each of them has to be a pin.
#if defined(ARDUINO_ARCH_ESP32)
#include <soc/soc_caps.h>
#define COFF_LINK_PINS SOC_GPIO_PIN_COUNT
#elif defined(ARDUINO_ARCH_ESP8266)
#define COFF_LINK_PINS 18
#elif defined(ARDUINO_ARCH_MBED)
#define COFF_LINK_PINS 32
#elif defined(ARDUINO_ARCH_RP2040)
#include <hardware/gpio.h>
#define COFF_LINK_PINS NUM_BANK0_GPIOS
#elif defined(PIN_A0) && !defined(ARDUINO_ARCH_STM32)
// The last analog pins of a Nano are no digital pins.
#define COFF_LINK_PINS (int(PIN_A0) + int(NUM_ANALOG_INPUTS) > int(NUM_DIGITAL_PINS) ? int(PIN_A0) + int(NUM_ANALOG_INPUTS) : int(NUM_DIGITAL_PINS))
#else
#define COFF_LINK_PINS int(NUM_DIGITAL_PINS)
#endif

// Where the chip does not say how a pin switches or what it measures, the helpers below keep it.
#if defined(ARDUINO_ARCH_AVR) || (defined(ARDUINO_ARCH_RP2040) && !defined(ARDUINO_ARCH_MBED))
#define COFF_LINK_TOLD 0
#elif defined(ARDUINO_ARCH_ESP32) && defined(ESP_ARDUINO_VERSION_MAJOR)
#if ESP_ARDUINO_VERSION_MAJOR >= 3
#define COFF_LINK_TOLD 0
#endif
#endif
#ifndef COFF_LINK_TOLD
#define COFF_LINK_TOLD 12
#endif

class CoffLinkClass {
 public:
  // Call it in setup(), after Serial.begin(115200).
  void begin() { begin(Serial); }
  // For another line, for example Serial1. It has to be open already.
  void begin(Stream &line);
  // Says nothing any more. The line itself stays open.
  void end() { line = nullptr; }

  // Call it in loop(). It takes a moment at most and never changes a pin.
  void update();

  // Waits like delay(), and the drawing stays live in the meantime. An Uno, Nano, Mega or Leonardo does that with delay() too.
  void delay(unsigned long ms);

  // Like analogWrite() and analogRead(), and the drawing hears of it. Needed only where the README says so.
  // `bits` is needed only after analogReadResolution. The brackets around the names keep the pin numbers of the Nano ESP32 as they are.
  void (analogWrite)(uint8_t pin, int value);
  int (analogRead)(uint8_t pin, uint8_t bits = 10);

 private:
  bool room(uint16_t now);
  void listen();
  void hello();
  void states();
  void values();

  Stream *line = nullptr;
  uint16_t turnAt = 0;
  uint16_t fullAt = 0;
  uint16_t helloAt = 0;
  uint16_t stuckAt = 0;
  uint8_t count = 0;
  // Next frame of the hello, and the pin it goes on with.
  uint8_t part = 0;
  uint8_t partPin = 0;
  uint8_t heard = 0;
  // Next pin to look at and to measure, how many this picture still needs, and how many are due whether they changed or not.
  uint8_t statePin = 0;
  uint8_t statesLeft = 0;
  uint8_t stateDue = 0;
  uint8_t valuePin = 0;
  uint8_t valueDue = 0;
  bool measuring = false;
  bool tellsRoom = false;
  bool stuck = false;
  bool busy = false;
  // What was sent last of each pin, in short.
  uint8_t last[COFF_LINK_PINS];
#if COFF_LINK_TOLD
  struct Told {
    uint8_t pin;
    char letter;
    uint16_t value;
  };
  void tell(uint8_t pin, char letter, uint16_t value);
  const Told *told(uint8_t pin) const;
  Told tolds[COFF_LINK_TOLD];
  uint8_t toldCount = 0;
#endif
};

extern CoffLinkClass CoffLink;

#endif
