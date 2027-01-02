import type { Speech } from '../src/index.ts';

/** Programs as strangers write them: other brackets, tabs, macros, templates, comments in strange places, half a program. */
export const FOREIGN: readonly { name: string; speech: Speech; text: string }[] = [
  {
    name: 'brackets on their own lines',
    speech: 'arduino',
    text: `/*
 * Night light v1.2
 *   - sensor on A0
 */
#include <Arduino.h>
#define LED      9
#define SENSOR   A0
#define LIMIT(x) ((x) > 600 ? 255 : 0)   // bright or dark
#define BLINK(pin, ms) \\
	digitalWrite(pin, HIGH); \\
	delay(ms); \\
	digitalWrite(pin, LOW)

const byte levels[] PROGMEM = { 0, 10, 40,
                                90, 160, 255 };
static unsigned long last_ms=0UL;
volatile bool Changed = false;
int  a , b=3,*p = &b;

void fade( int from , int to )
{
	if(from<to)
	{
		for(int i=from;i<=to;i+=5) analogWrite(LED,i);
	}
	else
		for (int i = from; i >= to; i -= 5)
			analogWrite(LED, i);
}

void setup( )
{
	Serial.begin( 9600 ) ;
	pinMode( LED , OUTPUT ); pinMode(SENSOR,INPUT);
	/* wait for the port */ while(!Serial);
}

void loop( )
{
	int value = analogRead( SENSOR );  // 0..1023
	if (value > 600) { fade(0, 255); } else if (value > 300) /* dusk */ { fade(255, 80); }
	else { BLINK(LED, 50); }
	if(millis()-last_ms>=1000UL){last_ms=millis();Serial.print("v=");Serial.println(value,HEX);}
	switch(value/100){ case 0: case 1: Serial.println(F("dark")); break; default: ; }
}
`,
  },
  {
    name: 'classes, templates and lambdas',
    speech: 'arduino',
    text: `#pragma once
#include <WiFi.h>
#include "secrets.h"

template <typename T, size_t N>
T middle(const T (&list)[N]) {
  T sum = 0;
  for (const auto& x : list) sum += x;
  return sum / N;
}

enum class Mode : uint8_t { Off, Slow, Fast };
struct Point { int x, y; };

class Blinker {
 public:
  explicit Blinker(uint8_t pin) : pin_(pin), on_(false) {}
  void begin() { pinMode(pin_, OUTPUT); }
  void tick() {
    on_ = !on_;  // ğüş
    digitalWrite(pin_, on_);
  }
 private:
  uint8_t pin_;
  bool on_;
};

Blinker lamp(2);
Blinker* second = new Blinker(4);
Mode mode = Mode::Slow;
const char page[] PROGMEM = R"html(
<html><body onload="alert(1)">
  <h1>Hi</h1> // no comment
</body></html>
)html";

void setup() {
  lamp.begin(); second->begin();
  auto twice = [](int x) -> int { return x * 2; };
  Serial.begin(115200);
  Serial.println(twice(21));
#ifdef ESP32
  WiFi.mode(WIFI_STA);
#else
  WiFi.begin("net", "word");
#endif
}

void loop() {
  static uint32_t t = 0;
  Point here{1, 2};
  if (millis() - t > (mode == Mode::Fast ? 100 : 500)) { t = millis(); lamp.tick(); }
  do { here.x++; } while (here.x < 5 && !second);
  goto end;
end:
  yield();
}
`,
  },
  {
    name: 'half a program',
    speech: 'arduino',
    text: `void setup() {
  pinMode(13, OUTPUT)
  Serial.begin(9600;
}

void loop() {
  if (digitalRead(2) == ) {
    digitalWrite(13, );
  }
  for (int i = 0; i <
  Serial.println("never closed);
  delay(
`,
  },
  {
    name: 'comments everywhere and letters of the world',
    speech: 'arduino',
    text: `// 🚦 trafik ışığı · İstanbul, şubat
int/*type*/led/*name*/=/*value*/13/*end*/;// behind
/* one */ /* two */
void setup(/* nothing */){ // open
  // first
  pinMode(led,OUTPUT);/* a */ /* b */ // c
  // last
} // closed
void loop(){/* empty */}
/* the
   end */
`,
  },
  {
    name: 'a station with machine',
    speech: 'python',
    text: `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Weather station.

It sends 'values' every minute.
"""
import time, json
from machine import (Pin,
                     ADC)  # both of them
try:
    import urequests as requests
except ImportError:
    requests = None

LED = Pin(2, Pin.OUT); adc = ADC(Pin(34))
WORDS = {
    'cold': (0, 15),    # °C
    'warm': (15, 28),
}
text = ("one "
        "two") \\
    + "three"

class Lamp:
    """A lamp."""
    def __init__(self, pin, *, on=False):
        self.pin = pin; self.on = on

    @property
    def state(self): return self.on

def read(n=5, *rest, **more):
	# a tab here
	total = sum(adc.read() for _ in range(n)) // n
	return total if total else None

def main():
    global LED
    lamp = Lamp(LED)
    while True:
        value = read()
        if value is None: continue
        elif 0 < value < 100 and not lamp.on:
            LED.value(1)
        else:
            LED.value(0)  # ışık söner

        for name, (low, high) in WORDS.items():
            if low <= value < high: print(f'{name!r}: {value:>5}', end=''); break
        else:
            pass
        with open('log.txt', 'a') as f:
            f.write('%d\\n' % value)
        time.sleep(1)

if __name__ == '__main__':
    main()
`,
  },
  {
    name: 'half a Python program',
    speech: 'python',
    text: `from machine import Pin
led = Pin(2, Pin.OUT
def blink(:
    led.on()
  led.off()
      print("x)
if led.value()
    led.off()
while True:
`,
  },
  {
    name: 'two libraries of a Raspberry Pi',
    speech: 'pi',
    text: `import RPi.GPIO as GPIO
from gpiozero import LED, Button
from signal import pause
import time

GPIO.setmode(GPIO.BCM)
GPIO.setup([17, 27], GPIO.OUT, initial=GPIO.LOW)
GPIO.setup(22, GPIO.IN, pull_up_down=GPIO.PUD_UP)
led = LED(5)
button = Button(6, bounce_time=.05)

def pressed(channel):
    # the lines are turned round: 0 is pressed
    if not GPIO.input(22):
        GPIO.output(17, not GPIO.input(17))

GPIO.add_event_detect(22, GPIO.FALLING, callback=pressed, bouncetime=200)
button.when_pressed = lambda: led.toggle()
try:
    while 1:
        time.sleep(.5)
except KeyboardInterrupt:
    print('bye')
finally:
    GPIO.cleanup()
`,
  },
  {
    name: 'a game on the small lights',
    speech: 'microbit',
    text: `from microbit import *
import random

x, y = 2, 2
score=0
images = [Image("00900:09990:99999:09990:00900"), Image.HEART,]
while True:
    if button_a.was_pressed() and x>0: x-=1
    if button_b.was_pressed() and x<4: x+=1
    display.clear(); display.set_pixel(x, y, 9)
    if accelerometer.was_gesture('shake'):
        score+=random.randint(1,6) ; display.scroll(str(score), delay=80, wait=False)
    elif not pin0.is_touched():
        pass
    sleep(100)
`,
  },
];
