// CoffLink: shows the pins of a real board live in the drawing of Coff.dev.
// SPDX-License-Identifier: MIT OR Apache-2.0
//
// PROTOCOL.md says what is sent. This file only looks: it never calls pinMode or digitalWrite.

#include "CoffLink.h"

#if defined(__AVR__)
#include <avr/pgmspace.h>
#elif defined(ARDUINO_ARCH_ESP32)
#include <driver/gpio.h>
#include <soc/gpio_reg.h>
#include <soc/soc.h>
#elif defined(ARDUINO_ARCH_MBED)
#include <pinDefinitions.h>
#elif defined(ARDUINO_ARCH_RP2040)
#include <hardware/adc.h>
#include <hardware/pwm.h>
#include <hardware/structs/pads_bank0.h>
#endif

CoffLinkClass CoffLink;

namespace {

const char START = 0x02;
// States and values take turns, so each of them comes at most 20 times a second.
const uint8_t TURN = 25;
const uint16_t FULL = 2000;
const uint16_t HELLO = 10000;
// A program that prints without a pause leaves no room. After this time a frame goes out anyway.
const uint16_t PATIENCE = 250;
// One frame. The output buffer of an Uno takes 63 bytes.
const uint8_t MOST = 62;
// The star, the checksum and the end of the line.
const uint8_t TAIL = 6;
// Room for the longest item: a number with three digits, a letter and four digits.
const uint8_t ITEM = 8;
// analogRead takes 0.11 ms on an Uno.
const uint8_t READS = 3;

const uint8_t SAID_ALL = 255;

// Texts stay in the program memory of the small chips.
#if defined(__AVR__)
#define COFF_TEXT(words) PSTR(words)
#define COFF_CHAR(place) char(pgm_read_byte(place))
#else
#define COFF_TEXT(words) (words)
#define COFF_CHAR(place) (*(place))
#endif

// ---- Names ----

#if defined(ARDUINO_BOARD)
#define COFF_BOARD ARDUINO_BOARD
#elif defined(BOARD_NAME)
#define COFF_BOARD BOARD_NAME
#elif defined(ARDUINO_AVR_UNO)
#define COFF_BOARD "AVR_UNO"
#elif defined(ARDUINO_AVR_NANO)
#define COFF_BOARD "AVR_NANO"
#elif defined(ARDUINO_AVR_MEGA2560)
#define COFF_BOARD "AVR_MEGA2560"
#elif defined(ARDUINO_AVR_MEGA)
#define COFF_BOARD "AVR_MEGA"
#elif defined(ARDUINO_AVR_LEONARDO)
#define COFF_BOARD "AVR_LEONARDO"
#elif defined(ARDUINO_AVR_MICRO)
#define COFF_BOARD "AVR_MICRO"
#elif defined(ARDUINO_AVR_PROMICRO)
#define COFF_BOARD "AVR_PROMICRO"
#elif defined(ARDUINO_AVR_PRO)
#define COFF_BOARD "AVR_PRO"
#elif defined(ARDUINO_AVR_MINI)
#define COFF_BOARD "AVR_MINI"
#elif defined(ARDUINO_AVR_NANO_EVERY)
#define COFF_BOARD "AVR_NANO_EVERY"
#elif defined(ARDUINO_AVR_UNO_WIFI_REV2)
#define COFF_BOARD "AVR_UNO_WIFI_REV2"
#elif defined(ARDUINO_UNOR4_WIFI)
#define COFF_BOARD "UNOWIFIR4"
#elif defined(ARDUINO_MINIMA)
#define COFF_BOARD "MINIMA"
#elif defined(ARDUINO_SAMD_NANO_33_IOT)
#define COFF_BOARD "SAMD_NANO_33_IOT"
#elif defined(ARDUINO_SEEED_XIAO_M0)
#define COFF_BOARD "SEEED_XIAO_M0"
#elif defined(ARDUINO_ARDUINO_NANO33BLE)
#define COFF_BOARD "ARDUINO_NANO33BLE"
#elif defined(ARDUINO_RASPBERRY_PI_PICO)
#define COFF_BOARD "RASPBERRY_PI_PICO"
#elif defined(ARDUINO_BBC_MICROBIT_V2)
#define COFF_BOARD "BBC_MICROBIT_V2"
#else
#define COFF_BOARD ""
#endif

#if defined(__AVR_ATmega328P__)
#define COFF_CHIP "ATmega328P"
#elif defined(__AVR_ATmega2560__)
#define COFF_CHIP "ATmega2560"
#elif defined(__AVR_ATmega32U4__)
#define COFF_CHIP "ATmega32U4"
#elif defined(__AVR_ATmega168__)
#define COFF_CHIP "ATmega168"
#elif defined(__AVR_ATmega4809__)
#define COFF_CHIP "ATmega4809"
#elif defined(CONFIG_IDF_TARGET)
#define COFF_CHIP CONFIG_IDF_TARGET
#elif defined(ARDUINO_ARCH_ESP8266)
#define COFF_CHIP "ESP8266"
#elif defined(PICO_RP2350)
#define COFF_CHIP "RP2350"
#elif defined(ARDUINO_ARCH_RP2040)
#define COFF_CHIP "RP2040"
#elif defined(ARDUINO_ARCH_STM32)
#define COFF_CHIP "STM32"
#elif defined(ARDUINO_UNOR4_WIFI) || defined(ARDUINO_UNOR4_MINIMA)
#define COFF_CHIP "RA4M1"
#elif defined(ARDUINO_ARCH_SAMD)
#define COFF_CHIP "SAMD"
#elif defined(ARDUINO_ARCH_MBED) || defined(ARDUINO_ARCH_NRF5) || defined(ARDUINO_ARCH_NRF52)
#define COFF_CHIP "nRF52"
#else
#define COFF_CHIP ""
#endif

#if defined(ARDUINO_ARCH_AVR)
// A chip with 16 MHz needs about 5 V. Slower ones run on 3.3 V or on 5 V, so nothing is said.
const uint16_t MILLIVOLTS = F_CPU > 12000000UL ? 5000 : 0;
#elif defined(ARDUINO_ARCH_MEGAAVR) || defined(ARDUINO_UNOR4_WIFI) || defined(ARDUINO_UNOR4_MINIMA)
const uint16_t MILLIVOLTS = 5000;
#elif defined(ARDUINO_ARCH_ESP32) || defined(ARDUINO_ARCH_ESP8266) || defined(ARDUINO_ARCH_RP2040) || defined(ARDUINO_ARCH_STM32) || defined(ARDUINO_ARCH_SAMD) || defined(ARDUINO_ARCH_MBED)
const uint16_t MILLIVOLTS = 3300;
#else
const uint16_t MILLIVOLTS = 0;
#endif

// ---- What a pin does ----

struct Look {
  char letter;
  uint16_t value;
};

const Look UNUSED_PIN = {'N', 0};

Look digital(char high, bool is) {
  const char letter = is ? high : char(high + 32);
  return {letter, 0};
}

#if defined(ARDUINO_ARCH_ESP32) || defined(ARDUINO_ARCH_RP2040)
// Share of the time at 1, rounded, 0 to 255.
inline uint16_t shareOf(uint32_t on, uint32_t all) { return on >= all ? 255 : (on * 255 + all / 2) / all; }
#endif

// Each kind of board has these four:
//   exists(n)    the pin can be read without harm and is not needed by the serial line, the flash memory or USB
//   measures(n)  analogRead on it disturbs nobody
//   look(n)      what it does as a digital pin
//   measure(n)   its voltage
// `number(n)` is the number it has in the frames.

#if defined(ARDUINO_ARCH_AVR)

// digitalRead switches the PWM of a pin off, so the registers are read here.

const char NUMBERS = 'd';
inline uint8_t number(uint8_t n) { return n; }

bool exists(uint8_t n) {
#if defined(__AVR_ATmega32U4__)
  // Second names of pins that have a number already.
  if (n >= 24 && n <= 29) return false;
#elif !defined(USBCON)
  if (n < 2) return false;
#endif
  return n < NUM_DIGITAL_PINS || n >= PIN_A0;
}

bool output(uint8_t n) { return *portModeRegister(digitalPinToPort(n)) & digitalPinToBitMask(n); }

bool measures(uint8_t n) {
  if (n < PIN_A0) return false;
#if defined(__AVR_ATmega32U4__)
  if (n > 23) return false;
#endif
  if (n < NUM_DIGITAL_PINS && output(n)) return false;
  // Switched off, or another library measures in the background.
  return (ADCSRA & _BV(ADEN)) && !(ADCSRA & _BV(ADIE));
}

// Share of the time that a timer holds its pin at 1, 0 to 255. -1: the timer does not hold the pin.
int16_t share(uint8_t outputs, uint8_t on, uint8_t flips, uint16_t now, uint16_t top) {
  if (!(outputs & _BV(on))) return -1;
  if (now > top) now = top;
  const uint8_t part = top == 255 ? now : top ? uint32_t(now) * 255 / top : 0;
  return outputs & _BV(flips) ? 255 - part : part;
}

// Up to where a timer with 16 bits counts, by its mode in the data sheet.
uint16_t top16(uint8_t a, uint8_t b, uint16_t input, uint16_t first) {
  const uint8_t mode = (a & 3) | ((b >> 1) & 12);
  switch (mode) {
    case 1:
    case 5: return 255;
    case 2:
    case 6: return 511;
    case 3:
    case 7: return 1023;
    case 8:
    case 10:
    case 12:
    case 14: return input;
    case 4:
    case 9:
    case 11:
    case 15: return first;
    default: return 65535;
  }
}

int16_t dutyOf(uint8_t timer) {
  switch (timer) {
#if defined(TCCR0A) && defined(COM0A1)
    case TIMER0A: return share(TCCR0A, COM0A1, COM0A0, OCR0A, 255);
    case TIMER0B: return share(TCCR0A, COM0B1, COM0B0, OCR0B, TCCR0B & _BV(WGM02) ? OCR0A : 255);
#endif
#if defined(TCCR1A) && defined(COM1A1)
    case TIMER1A: return share(TCCR1A, COM1A1, COM1A0, OCR1A, top16(TCCR1A, TCCR1B, ICR1, OCR1A));
    case TIMER1B: return share(TCCR1A, COM1B1, COM1B0, OCR1B, top16(TCCR1A, TCCR1B, ICR1, OCR1A));
#endif
#if defined(TCCR1A) && defined(COM1C1)
    case TIMER1C: return share(TCCR1A, COM1C1, COM1C0, OCR1C, top16(TCCR1A, TCCR1B, ICR1, OCR1A));
#endif
#if defined(TCCR2A) && defined(COM2A1)
    case TIMER2A: return share(TCCR2A, COM2A1, COM2A0, OCR2A, 255);
    case TIMER2B: return share(TCCR2A, COM2B1, COM2B0, OCR2B, TCCR2B & _BV(WGM22) ? OCR2A : 255);
#endif
#if defined(TCCR3A) && defined(COM3A1)
    case TIMER3A: return share(TCCR3A, COM3A1, COM3A0, OCR3A, top16(TCCR3A, TCCR3B, ICR3, OCR3A));
#endif
#if defined(TCCR3A) && defined(COM3C1)
    case TIMER3B: return share(TCCR3A, COM3B1, COM3B0, OCR3B, top16(TCCR3A, TCCR3B, ICR3, OCR3A));
    case TIMER3C: return share(TCCR3A, COM3C1, COM3C0, OCR3C, top16(TCCR3A, TCCR3B, ICR3, OCR3A));
#endif
#if defined(__AVR_ATmega32U4__)
    // This timer is of another kind: it counts up to OCR4C.
    case TIMER4A: return share(TCCR4A, COM4A1, COM4A0, OCR4A, OCR4C);
    case TIMER4B: return share(TCCR4A, COM4B1, COM4B0, OCR4B, OCR4C);
    case TIMER4D: return share(TCCR4C, COM4D1, COM4D0, OCR4D, OCR4C);
#elif defined(TCCR4A) && defined(COM4C1)
    case TIMER4A: return share(TCCR4A, COM4A1, COM4A0, OCR4A, top16(TCCR4A, TCCR4B, ICR4, OCR4A));
    case TIMER4B: return share(TCCR4A, COM4B1, COM4B0, OCR4B, top16(TCCR4A, TCCR4B, ICR4, OCR4A));
    case TIMER4C: return share(TCCR4A, COM4C1, COM4C0, OCR4C, top16(TCCR4A, TCCR4B, ICR4, OCR4A));
#endif
#if defined(TCCR5A) && defined(COM5C1)
    case TIMER5A: return share(TCCR5A, COM5A1, COM5A0, OCR5A, top16(TCCR5A, TCCR5B, ICR5, OCR5A));
    case TIMER5B: return share(TCCR5A, COM5B1, COM5B0, OCR5B, top16(TCCR5A, TCCR5B, ICR5, OCR5A));
    case TIMER5C: return share(TCCR5A, COM5C1, COM5C0, OCR5C, top16(TCCR5A, TCCR5B, ICR5, OCR5A));
#endif
    default: return -1;
  }
}

Look look(uint8_t n) {
  if (n >= NUM_DIGITAL_PINS) return UNUSED_PIN;
  const uint8_t port = digitalPinToPort(n);
  const uint8_t bit = digitalPinToBitMask(n);
  const bool high = *portInputRegister(port) & bit;
  if (*portModeRegister(port) & bit) {
    const int16_t duty = dutyOf(digitalPinToTimer(n));
    if (duty >= 0) return {'P', uint16_t(duty)};
    return digital('O', high);
  }
  return digital(*portOutputRegister(port) & bit ? 'U' : 'I', high);
}

Look measure(uint8_t n) {
  const uint16_t read = analogRead(n);
  // The program may have chosen what the pins are compared with.
  switch (ADMUX >> 6) {
    case 0: return {'E', uint16_t(read << 2)};
    case 1: return {'A', uint16_t(read << 2)};
#if defined(INTERNAL1V1)
    case 2: return {'V', uint16_t(uint32_t(read) * 1100 / 1024)};
#endif
#if defined(__AVR_ATmega328P__) || defined(__AVR_ATmega168__) || defined(__AVR_ATmega328__) || defined(__AVR_ATmega168P__)
    default: return {'V', uint16_t(uint32_t(read) * 1100 / 1024)};
#else
    default: return {'V', uint16_t(read * 5 / 2)};
#endif
  }
}

#elif defined(ARDUINO_ARCH_MEGAAVR)

const char NUMBERS = 'd';
inline uint8_t number(uint8_t n) { return n; }

bool exists(uint8_t n) { return n < NUM_DIGITAL_PINS; }

bool measures(uint8_t n) { return n >= PIN_A0 && !(digitalPinToPortStruct(n)->DIR & digitalPinToBitMask(n)) && (ADC0.CTRLA & ADC_ENABLE_bm) && !(ADC0.INTCTRL & ADC_RESRDY_bm); }

// Here digitalRead switches the PWM off as well.
Look look(uint8_t n) {
  PORT_t *port = digitalPinToPortStruct(n);
  const uint8_t bit = digitalPinToBitMask(n);
  const bool high = port->IN & bit;
  if (port->DIR & bit) return digital('O', high);
  return digital((&port->PIN0CTRL)[digitalPinToBitPosition(n)] & PORT_PULLUPEN_bm ? 'U' : 'I', high);
}

Look measure(uint8_t n) {
  const uint16_t share = uint16_t(analogRead(n)) << 2;
  return {(ADC0.CTRLC & ADC_REFSEL_gm) == ADC_REFSEL_VDDREF_gc ? 'A' : 'E', share};
}

#elif defined(ARDUINO_ARCH_ESP32)

const char NUMBERS = 'g';
inline uint8_t number(uint8_t n) { return n; }

// The flash memory hangs on some pins, USB and the serial line on others. Numbers from the data sheets.
bool exists(uint8_t n) {
  if (!GPIO_IS_VALID_GPIO(n)) return false;
#if defined(CONFIG_IDF_TARGET_ESP32)
  return !(n >= 6 && n <= 11) && n != 1 && n != 3;
#else
#if defined(CONFIG_IDF_TARGET_ESP32S2) || defined(CONFIG_IDF_TARGET_ESP32S3)
  if ((n >= 26 && n <= 32) || n == 19 || n == 20) return false;
#if defined(CONFIG_SPIRAM_MODE_OCT)
  if (n >= 33 && n <= 37) return false;
#endif
  const uint8_t rx = 44, tx = 43;
#elif defined(CONFIG_IDF_TARGET_ESP32C3)
  if (n >= 12 && n <= 19) return false;
  const uint8_t rx = 20, tx = 21;
#elif defined(CONFIG_IDF_TARGET_ESP32C6)
  if ((n >= 24 && n <= 30) || n == 12 || n == 13) return false;
  const uint8_t rx = 17, tx = 16;
#else
  const uint8_t rx = 255, tx = 255;
#endif
#if defined(ARDUINO_USB_CDC_ON_BOOT) && ARDUINO_USB_CDC_ON_BOOT
  // Serial goes over USB, so these two are free.
  (void)rx;
  (void)tx;
  return true;
#else
  return n != rx && n != tx;
#endif
#endif
}

bool output(uint8_t n) {
#if SOC_GPIO_PIN_COUNT > 32
  if (n > 31) return REG_READ(GPIO_ENABLE1_REG) & (1UL << (n - 32));
#endif
  return REG_READ(GPIO_ENABLE_REG) & (1UL << n);
}

#if COFF_LINK_TOLD == 0

// Since version 3 the core knows what each pin is used for. digitalRead would write a warning for pins that do something else,
// and analogRead would take a pin away from whoever uses it.
bool measures(uint8_t n) { return perimanGetPinBusType(n) == ESP32_BUS_TYPE_ADC_ONESHOT; }

Look look(uint8_t n) {
  const peripheral_bus_type_t use = perimanGetPinBusType(n);
  if (use == ESP32_BUS_TYPE_INIT || use == ESP32_BUS_TYPE_MAX) return UNUSED_PIN;
  if (use == ESP32_BUS_TYPE_LEDC) {
    const ledc_channel_handle_t *channel = (ledc_channel_handle_t *)perimanGetPinBus(n, use);
    if (channel) return {'P', shareOf((ledcRead)(n), (1UL << channel->channel_resolution) - 1)};
  }
  const bool high = gpio_get_level((gpio_num_t)n);
  return digital(use != ESP32_BUS_TYPE_GPIO ? 'X' : output(n) ? 'O' : 'I', high);
}

Look measure(uint8_t n) { return {'V', uint16_t((analogReadMilliVolts)(n))}; }

#else

bool measures(uint8_t) { return false; }
Look look(uint8_t n) { return digital(output(n) ? 'O' : 'I', gpio_get_level((gpio_num_t)n)); }
Look measure(uint8_t) { return UNUSED_PIN; }

#endif

#elif defined(ARDUINO_ARCH_ESP8266)

const char NUMBERS = 'g';
inline uint8_t number(uint8_t n) { return n; }

// 1 and 3 are the serial line, 6 to 11 the flash memory, 17 is A0.
bool exists(uint8_t n) { return n != 1 && n != 3 && !(n >= 6 && n <= 11); }

bool measures(uint8_t n) { return n == 17; }

Look look(uint8_t n) {
  if (n > 16) return UNUSED_PIN;
  const bool high = n == 16 ? GP16I & 1 : GPIP(n);
  const bool out = n == 16 ? GP16E & 1 : GPE & (1 << n);
  return digital(out ? 'O' : 'I', high);
}

// Many readings in a short time disturb the WiFi of this chip, so most of the calls give the last one.
Look measure(uint8_t) {
  static uint32_t at = 0;
  static uint16_t read = 0;
  if (!at || millis() - at >= 200) {
    at = millis();
    read = uint16_t(analogRead(A0) << 2);
  }
  return {'A', read};
}

#elif defined(ARDUINO_ARCH_MBED)

const char NUMBERS = 'd';
inline uint8_t number(uint8_t n) { return n; }

bool exists(uint8_t n) { return n < PINS_COUNT; }
bool measures(uint8_t) { return false; }

// digitalRead would turn a pin that nobody uses into an input. Pins in use have an object already.
Look look(uint8_t n) {
  mbed::DigitalInOut *pin = digitalPinToGpio(n);
  return pin ? digital('X', pin->read()) : UNUSED_PIN;
}

Look measure(uint8_t) { return UNUSED_PIN; }

#elif defined(ARDUINO_ARCH_RP2040)

const char NUMBERS = 'g';
inline uint8_t number(uint8_t n) { return n; }

const uint8_t FIRST_ANALOG = NUM_BANK0_GPIOS > 32 ? 40 : 26;

bool exists(uint8_t) { return true; }

// analogRead turns a pin off as a digital one. Only pins that are in this state already are measured.
bool measures(uint8_t n) {
  if (n < FIRST_ANALOG || n >= FIRST_ANALOG + NUM_ADC_CHANNELS - 1 || gpio_get_function(n) != GPIO_FUNC_NULL) return false;
  const uint32_t pad = pads_bank0_hw->io[n];
#if defined(PADS_BANK0_GPIO0_ISO_BITS)
  if (pad & PADS_BANK0_GPIO0_ISO_BITS) return false;
#endif
  return !(pad & PADS_BANK0_GPIO0_IE_BITS) && (adc_hw->cs & ADC_CS_EN_BITS);
}

Look look(uint8_t n) {
  const gpio_function_t use = gpio_get_function(n);
  if (use == GPIO_FUNC_NULL) return UNUSED_PIN;
  if (use == GPIO_FUNC_PWM) {
    const uint slice = pwm_gpio_to_slice_num(n);
    const uint32_t both = pwm_hw->slice[slice].cc;
    const uint32_t on = pwm_gpio_to_channel(n) ? both >> 16 : both & 0xFFFF;
    const uint32_t top = pwm_hw->slice[slice].top + 1;
    return {'P', shareOf(on, top)};
  }
  const bool high = gpio_get(n);
  if (use != GPIO_FUNC_SIO) return digital('X', high);
  return digital(gpio_get_dir(n) ? 'O' : gpio_is_pulled_up(n) ? 'U' : 'I', high);
}

Look measure(uint8_t n) {
  // The core remembers which pin it measured last, so that one is chosen again afterwards.
  const uint before = adc_get_selected_input();
  adc_select_input(n - FIRST_ANALOG);
  const uint16_t read = adc_read();
  adc_select_input(before);
  return {'A', read};
}

#elif defined(ARDUINO_ARCH_STM32)

const char NUMBERS = 'p';
inline uint8_t number(uint8_t n) { return uint32_t(digitalPinToPinName(n)) & 0xFF; }

bool exists(uint8_t n) {
  const PinName pin = digitalPinToPinName(n);
  if (pin == NC) return false;
  // The line of the programmer.
  if (pin == PA_13 || pin == PA_14) return false;
#if defined(USBCON)
  if (pin == PA_11 || pin == PA_12) return false;
#endif
#if defined(PIN_SERIAL_RX) && defined(PIN_SERIAL_TX) && !defined(USBD_USE_CDC)
  if (pin == digitalPinToPinName(PIN_SERIAL_RX) || pin == digitalPinToPinName(PIN_SERIAL_TX)) return false;
#endif
  return true;
}

// analogRead would change the pin, and the length of its answer depends on the program.
bool measures(uint8_t) { return false; }

Look look(uint8_t n) {
  GPIO_TypeDef *port = digitalPinToPort(n);
  const uint8_t place = STM_PIN(digitalPinToPinName(n));
  const bool high = port->IDR & (1UL << place);
  const bool up = port->ODR & (1UL << place);
#if defined(STM32F1xx)
  const uint8_t bits = (place < 8 ? port->CRL >> (place * 4) : port->CRH >> ((place - 8) * 4)) & 15;
  if (bits & 3) return digital(bits & 8 ? 'X' : 'O', high);
  if (!bits) return UNUSED_PIN;
  return digital(bits == 8 && up ? 'U' : 'I', high);
#else
  (void)up;
  switch ((port->MODER >> (place * 2)) & 3) {
    case 0: return digital(((port->PUPDR >> (place * 2)) & 3) == 1 ? 'U' : 'I', high);
    case 1: return digital('O', high);
    case 2: return digital('X', high);
    default: return UNUSED_PIN;
  }
#endif
}

Look measure(uint8_t) { return UNUSED_PIN; }

#elif defined(ARDUINO_ARCH_SAMD)

const char NUMBERS = 'd';
inline uint8_t number(uint8_t n) { return n; }

bool exists(uint8_t n) {
#if defined(PIN_USB_DM) && defined(PIN_USB_DP)
  if (n == PIN_USB_DM || n == PIN_USB_DP) return false;
#endif
  return n < PINS_COUNT && g_APinDescription[n].ulPinType != PIO_NOT_A_PIN;
}

bool measures(uint8_t) { return false; }

Look look(uint8_t n) {
  const PinDescription &pin = g_APinDescription[n];
  const PortGroup &port = PORT->Group[pin.ulPort];
  const uint32_t bit = 1UL << pin.ulPin;
  const uint8_t set = port.PINCFG[pin.ulPin].reg;
  // The chip reads a pin only while its input is switched on.
  if (!(set & PORT_PINCFG_INEN)) return UNUSED_PIN;
  const bool high = port.IN.reg & bit;
  if (set & PORT_PINCFG_PMUXEN) return digital('X', high);
  if (port.DIR.reg & bit) return digital('O', high);
  return digital((set & PORT_PINCFG_PULLEN) && (port.OUT.reg & bit) ? 'U' : 'I', high);
}

Look measure(uint8_t) { return UNUSED_PIN; }

#else

// A board that nobody looked at closely: only what every Arduino core promises.
const char NUMBERS = 'd';
inline uint8_t number(uint8_t n) { return n; }
bool exists(uint8_t) { return true; }
bool measures(uint8_t) { return false; }
Look look(uint8_t n) { return digital('X', digitalRead(n)); }
Look measure(uint8_t) { return UNUSED_PIN; }

#endif

// ---- Frames ----

class Frame {
 public:
  Frame(char kind, uint8_t count) {
    text[size++] = START;
    add('1');
    add(kind);
    hex(count, 2);
  }

  bool has(uint8_t more) const { return size + more + TAIL <= MOST; }

  void add(char c) {
    if (!has(1)) return;
    text[size++] = c;
    // CRC-16/CCITT-FALSE, a whole byte at once.
    uint8_t x = uint8_t(sum >> 8) ^ uint8_t(c);
    x ^= x >> 4;
    sum = (sum << 8) ^ (uint16_t(x) << 12) ^ (uint16_t(x) << 5) ^ x;
  }

  void words(const char *place) {
    for (char c = COFF_CHAR(place); c; c = COFF_CHAR(++place)) add(c);
  }

  void number(uint16_t v) {
    char digits[5];
    uint8_t n = 0;
    do digits[n++] = '0' + v % 10;
    while (v /= 10);
    while (n) add(digits[--n]);
  }

  void hex(uint16_t v, uint8_t digits) {
    while (digits--) add(sign(v >> (digits * 4)));
  }

  void item(uint8_t pin, const Look &l) {
    number(pin);
    add(l.letter);
    if (l.letter == 'P') hex(l.value, 2);
    else if (l.letter == 'V' || l.letter == 'S') hex(l.value, 4);
    else if (l.letter == 'A' || l.letter == 'E') hex(l.value > 0xFFF ? 0xFFF : l.value, 3);
  }

  // Nothing but the head.
  bool empty() const { return size == 5; }

  void send(Stream &line) {
    const uint16_t check = sum;
    text[size++] = '*';
    for (uint8_t i = 4; i--;) text[size++] = sign(check >> (i * 4));
    text[size++] = '\n';
    line.write((const uint8_t *)text, size);
  }

 private:
  static char sign(uint8_t v) {
    v &= 15;
    return v < 10 ? '0' + v : 'A' + v - 10;
  }

  char text[MOST];
  uint8_t size = 0;
  uint16_t sum = 0xFFFF;
};

const uint8_t NOTHING = 255;

// What was sent, in one byte. Small changes of a voltage give the same one: 1/117 of the whole.
uint8_t shortOf(const Look &l) {
  switch (l.letter) {
    case 'P': return 16 + (l.value >> 1);
    case 'V': return 144 + (l.value > 5000 ? 100 : l.value / 50);
    // About a degree of the arm.
    case 'S': return 1 + (l.value > 3000 ? 250 : l.value / 12);
    case 'A':
    case 'E': return 144 + (l.value > 0xFFF ? 0xFFF : l.value) / 41;
    case 'O': return 0;
    case 'o': return 1;
    case 'I': return 2;
    case 'i': return 3;
    case 'U': return 4;
    case 'u': return 5;
    case 'X': return 6;
    case 'x': return 7;
    default: return NOTHING;
  }
}

}  // namespace

void CoffLinkClass::begin(Stream &to) {
  line = &to;
  memset(last, NOTHING, sizeof(last));
  part = partPin = statePin = statesLeft = valuePin = 0;
  turnAt = fullAt = helloAt = millis();
  stateDue = valueDue = COFF_LINK_PINS;
}

void CoffLinkClass::update() {
  // delay() calls this as well on some boards, also while a frame is being made.
  if (!line || busy) return;
  busy = true;
  listen();
  const uint16_t now = millis();
  if (part != SAID_ALL) {
    if (room(now)) hello();
  } else if (statesLeft) {
    // The rest of a picture that did not fit into one frame.
    if (room(now)) states();
  } else if (uint16_t(now - turnAt) >= TURN && room(now)) {
    turnAt = now;
    if (uint16_t(now - fullAt) >= FULL) {
      fullAt = now;
      stateDue = valueDue = COFF_LINK_PINS;
    }
    if (uint16_t(now - helloAt) >= HELLO) {
      helloAt = now;
      part = partPin = 0;
    }
    if (measuring) {
      values();
    } else {
      statesLeft = COFF_LINK_PINS;
      states();
    }
    measuring = !measuring;
  }
  busy = false;
}

void CoffLinkClass::delay(unsigned long ms) {
  const unsigned long start = millis();
  update();
  while (millis() - start < ms) {
    ::delay(1);
    update();
  }
}

// Whether a whole frame fits into the output buffer. Without room the program would have to wait.
bool CoffLinkClass::room(uint16_t now) {
  const int left = line->availableForWrite();
  if (left > 0) tellsRoom = true;
  // Some boards never say how much room there is.
  if (!tellsRoom || left >= MOST) {
    stuck = false;
    return true;
  }
  if (!stuck) {
    stuck = true;
    stuckAt = now;
  }
  if (uint16_t(now - stuckAt) < PATIENCE) return false;
  stuck = false;
  return true;
}

// The question of the computer: STX, a question mark and the end of the line. Everything else belongs to the program.
void CoffLinkClass::listen() {
  for (uint8_t i = 0; i < 3; i++) {
    const int next = line->peek();
    if (next < 0) return;
    if (next == START) heard = 1;
    else if (heard == 1 && next == '?') {
      heard = 2;
      part = partPin = 0;
      stateDue = valueDue = COFF_LINK_PINS;
    } else if (heard == 2 && next == '\n') heard = 0;
    else {
      heard = 0;
      return;
    }
    line->read();
  }
}

void CoffLinkClass::hello() {
  Frame frame('h', count++);
  if (part == 0) {
    frame.words(COFF_TEXT("l=" COFF_LINK_VERSION ";n="));
    frame.add(NUMBERS);
    if (MILLIVOLTS) {
      frame.words(COFF_TEXT(";v="));
      frame.number(MILLIVOLTS);
    }
    part = 1;
  } else if (part == 1) {
    frame.words(COFF_TEXT("b=" COFF_BOARD));
    part = 2;
  } else {
    if (part == 2) {
      frame.words(COFF_TEXT("c=" COFF_CHIP ";"));
      part = 3;
    }
    frame.words(COFF_TEXT("p="));
    bool first = true;
    // A comma and two numbers with a line in between.
    while (partPin < COFF_LINK_PINS && frame.has(9)) {
      const uint8_t from = partPin++;
      if (!exists(from)) continue;
      uint8_t to = from;
      while (partPin < COFF_LINK_PINS && exists(partPin) && number(partPin) == uint8_t(number(to) + 1)) to = partPin++;
      if (!first) frame.add(',');
      first = false;
      frame.number(number(from));
      if (to != from) {
        frame.add('-');
        frame.number(number(to));
      }
    }
    if (partPin >= COFF_LINK_PINS && frame.has(2)) {
      frame.words(COFF_TEXT(";e"));
      part = SAID_ALL;
    }
  }
  frame.send(*line);
}

void CoffLinkClass::states() {
  Frame frame('s', count);
  for (; statesLeft && frame.has(ITEM); statesLeft--) {
    const uint8_t n = statePin;
    statePin = n + 1 < COFF_LINK_PINS ? n + 1 : 0;
    const bool due = stateDue > 0;
    if (due) stateDue--;
    if (!exists(n) || measures(n)) continue;
    Look now = look(n);
#if COFF_LINK_TOLD
    if (const Told *known = told(n)) now = {known->letter, known->value};
#endif
    for (uint8_t i = 0; i < armCount; i++) {
      if (arms[i].pin != n) continue;
      const int length = arms[i].length(arms[i].servo);
      now = {'S', uint16_t(length < 0 ? 0 : length)};
    }
    const uint8_t code = shortOf(now);
    if (code == last[n] && (!due || code == NOTHING)) continue;
    last[n] = code;
    frame.item(number(n), now);
  }
  if (frame.empty()) return;
  count++;
  frame.send(*line);
}

void CoffLinkClass::values() {
  Frame frame('v', count);
  uint8_t reads = 0;
  for (uint8_t i = 0; i < COFF_LINK_PINS && reads < READS && frame.has(ITEM); i++) {
    const uint8_t n = valuePin;
    valuePin = n + 1 < COFF_LINK_PINS ? n + 1 : 0;
    const bool due = valueDue > 0;
    if (due) valueDue--;
    if (!exists(n) || !measures(n)) continue;
    const Look now = measure(n);
    reads++;
    const uint8_t code = shortOf(now);
    if (code == last[n] && !due) continue;
    last[n] = code;
    frame.item(number(n), now);
  }
  if (frame.empty()) return;
  count++;
  frame.send(*line);
}

// ---- Helpers for chips that do not say it themselves ----

void (CoffLinkClass::analogWrite)(uint8_t pin, int value) {
  (::analogWrite)(pin, value);
#if COFF_LINK_TOLD
  tell(pin, 'P', value < 0 ? 0 : value > 255 ? 255 : value);
#endif
}

int (CoffLinkClass::analogRead)(uint8_t pin, uint8_t bits) {
  const int read = (::analogRead)(pin);
#if COFF_LINK_TOLD && defined(ARDUINO_ARCH_ESP32)
  // The numbers of this chip are bent. It knows the volts better itself.
  (void)bits;
  tell(pin, 'V', analogReadMilliVolts(pin));
#elif COFF_LINK_TOLD
  tell(pin, 'A', bits > 12 ? read >> (bits - 12) : read << (12 - bits));
#else
  (void)bits;
#endif
  return read;
}

void CoffLinkClass::watch(uint8_t pin, void *servo, int (*length)(void *servo)) {
  uint8_t i = 0;
  while (i < armCount && arms[i].pin != pin) i++;
  if (i == COFF_LINK_SERVOS) return;
  if (i == armCount) armCount++;
  arms[i] = {pin, servo, length};
}

#if COFF_LINK_TOLD
void CoffLinkClass::tell(uint8_t pin, char letter, uint16_t value) {
  uint8_t i = 0;
  while (i < toldCount && tolds[i].pin != pin) i++;
  if (i == COFF_LINK_TOLD) return;
  if (i == toldCount) toldCount++;
  tolds[i] = {pin, letter, value};
}

const CoffLinkClass::Told *CoffLinkClass::told(uint8_t pin) const {
  for (uint8_t i = 0; i < toldCount; i++)
    if (tolds[i].pin == pin) return &tolds[i];
  return nullptr;
}
#endif

// ---- delay() ----

#if defined(ARDUINO_ARCH_AVR)
// The core of these boards calls yield() again and again while delay() waits, and leaves it to others to use it.
// A yield() of the program or of another library goes before this one.
extern "C" void yield(void) __attribute__((weak));
void yield(void) { CoffLink.update(); }
#endif
