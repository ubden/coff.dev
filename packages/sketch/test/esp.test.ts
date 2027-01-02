import { describe, expect, it } from 'vitest';
import { Bench } from '@coff/project';
import { build as desk } from '../../project/test/desk.ts';
import { build, Rig } from '../src/index.ts';
import { Trial } from './show.ts';

const ESP = 'espressif/esp32-devkitc-v4';
const NODE = 'nodemcu/devkit-v1';
const lines = (t: Trial): string[] => t.text.split('\n');

describe('ledcFade', () => {
  it('changes the light alone while the program goes on, and says when it is there', () => {
    const t = new Trial({ u: ESP, r: 'generic/resistor' }, ['u:GPIO4 r:1', 'r:2 u:GND1'], 'void there() { Serial.println("there"); }\nvoid setup() { Serial.begin(115200); ledcAttach(4, 5000, 8); ledcFadeWithInterrupt(4, 0, 255, 1000, there); Serial.println("go"); }\nvoid loop() {}');
    const share = () => (t.board.hands.get('GPIO4') as { duty: number }).duty;
    t.run(0.25);
    expect(share()).toBeCloseTo(0.25, 1);
    t.run(0.5);
    expect(share()).toBeCloseTo(0.75, 1);
    expect(lines(t)).toEqual(['go']);
    t.run(0.3);
    expect(lines(t)).toEqual(['go', 'there']);
  });
});

describe('deep sleep', () => {
  const SLEEPER = `
#define uS_TO_S_FACTOR 1000000ULL  /* Conversion factor for micro seconds to seconds */
#define TIME_TO_SLEEP  1
RTC_DATA_ATTR int bootCount = 0;
int normal = 0;
void setup() {
  Serial.begin(115200);
  bootCount++; normal++;
  Serial.println("Boot number: " + String(bootCount) + " " + normal);
  switch (esp_sleep_get_wakeup_cause()) {
    case ESP_SLEEP_WAKEUP_TIMER: Serial.println("timer"); break;
    default: Serial.println("start"); break;
  }
  esp_sleep_enable_timer_wakeup(TIME_TO_SLEEP * uS_TO_S_FACTOR);
  Serial.flush();
  esp_deep_sleep_start();
  Serial.println("never");
}
void loop() {}`;
  it('starts from the beginning and keeps what is marked', () => {
    expect(lines(new Trial({ u: ESP }, [], SLEEPER).run(3))).toEqual(['Boot number: 1 1', 'start', 'Boot number: 2 1', 'timer', 'Boot number: 3 1', 'timer']);
  });
  it('a button wakes the board', () => {
    const t = new Trial({ u: ESP, b: 'generic/push-button-6mm' }, ['u:3V3 b:1', 'b:3 u:GPIO33'], `
#include "driver/rtc_io.h"
RTC_DATA_ATTR int bootCount = 0;
void setup() {
  Serial.begin(115200);
  Serial.printf("%d %d\\n", ++bootCount, esp_sleep_get_wakeup_cause());
  esp_sleep_enable_ext0_wakeup(GPIO_NUM_33, 1);
  rtc_gpio_pullup_dis(GPIO_NUM_33);
  rtc_gpio_pulldown_en(GPIO_NUM_33);
  esp_deep_sleep_start();
}
void loop() {}`).run(1);
    expect(t.text).toBe('1 0');
    t.hold('b', { closed: [0] }).run(0.1).hold('b', { closed: [] }).run(1);
    expect(lines(t)).toEqual(['1 0', '2 2']);
  });
  it('the ESP8266 needs a wire from D0 to RST', () => {
    const code = 'void setup() { Serial.begin(115200); Serial.println("hi"); ESP.deepSleep(1e6); }\nvoid loop() {}';
    const without = new Trial({ u: NODE }, [], code).run(3);
    expect(without.text).toBe('hi');
    expect(without.notes[0]).toMatch(/RST/);
    expect(lines(new Trial({ u: NODE }, ['u:D0 u:RST'], code).run(1.5))).toEqual(['hi', 'hi']);
  });
});

describe('timers of the ESP32', () => {
  it('as the core had them up to version 2', () => {
    const t = new Trial({ u: ESP }, [], `
hw_timer_t *timer = NULL;
portMUX_TYPE timerMux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t count = 0;
void IRAM_ATTR onTimer() { portENTER_CRITICAL_ISR(&timerMux); count++; portEXIT_CRITICAL_ISR(&timerMux); }
void setup() {
  Serial.begin(115200);
  timer = timerBegin(0, 80, true);
  timerAttachInterrupt(timer, &onTimer, true);
  timerAlarmWrite(timer, 100000, true);
  timerAlarmEnable(timer);
}
void loop() { delay(1060); Serial.println(count); if (count > 15) timerAlarmDisable(timer); }`).run(3.5);
    expect(lines(t)).toEqual(['10', '21', '21']);
  });
  it('as version 3 has them, here to watch the program', () => {
    const t = new Trial({ u: ESP }, [], `
hw_timer_t *timer = NULL;
void ARDUINO_ISR_ATTR resetModule() { ets_printf("reboot\\n"); esp_restart(); }
void setup() {
  Serial.begin(115200);
  Serial.println("setup");
  timer = timerBegin(1000000);
  timerAttachInterrupt(timer, &resetModule);
  timerAlarm(timer, 500000, false, 0);
}
int n;
void loop() { timerWrite(timer, 0); delay(300); if (++n == 3) while (true) delay(100); }`).run(1.6);
    expect(lines(t)).toEqual(['setup', 'reboot', 'setup']);
  });
});

describe('what the chip tells and calculates', () => {
  it('its number out of 64 bits', () => {
    const t = new Trial({ u: ESP }, [], `
void setup() {
  Serial.begin(115200);
  uint64_t a = 0x123456789ABCULL;
  Serial.printf("%04X %08X\\n", (uint16_t)(a >> 32), (uint32_t)a);
  uint32_t id = 0;
  for (int i = 0; i < 17; i = i + 8) id |= ((a >> (40 - i)) & 0xff) << i;
  Serial.println(id, HEX);
  uint64_t mask = 1ULL << 33;
  Serial.println((uint32_t)(mask >> 30));
  int64_t below = -5;
  Serial.println((int)(below >> 1));
  Serial.println(ESP.getEfuseMac() != 0 && ESP.getChipCores() == 2);
}
void loop() {}`).run(0.2);
    expect(lines(t)).toEqual(['1234 56789ABC', '563412', '8', '-3', '1']);
  });
  it('some pins cannot measure while WiFi is on', () => {
    const code = (more: string) => `#include <WiFi.h>\nvoid setup() { Serial.begin(115200); ${more} Serial.println(analogRead(4) > 3000); Serial.println(analogRead(34) > 3000); }\nvoid loop() {}`;
    const wires = ['u:3V3 u:GPIO4', 'u:3V3 u:GPIO34'];
    expect(lines(new Trial({ u: ESP }, wires, code('')).run(0.2))).toEqual(['1', '1']);
    const t = new Trial({ u: ESP }, wires, code('WiFi.begin("Coff-WiFi", "coffcoff"); delay(3000);')).run(3.5);
    expect(lines(t)).toEqual(['0', '1']);
    expect(t.notes.join()).toMatch(/GPIO4 cannot measure volts while WiFi is on/);
  });
});

describe('small functions of the chip', () => {
  it('temperatureRead gives the chip, not the room, and says so', () => {
    const t = new Trial({ u: ESP }, [], 'void setup() { Serial.begin(115200); float c = temperatureRead(); Serial.println(c > 40 && c < 50); }\nvoid loop() {}').run(0.5);
    expect(t.text).toContain('1');
    expect(JSON.stringify(t.notes)).toContain('temperatureRead()');
  });

  it('digitalPinHasPWM knows the pins of a board', () => {
    const t = new Trial({ u: 'arduino/uno-r3' }, [], 'void setup() { Serial.begin(9600); for (int i = 2; i < 14; i++) if (digitalPinHasPWM(i)) { Serial.print(i); Serial.print(" "); } Serial.println("end"); }\nvoid loop() {}').run(0.5);
    expect(t.text).toContain('3 5 6 9 10 11 end');
  });

  it('two boards with the same program throw different dice', () => {
    const { project, items } = desk({ u: 'arduino/uno-r3', v: 'arduino/uno-r3' }, []);
    const { program } = build('void setup() { Serial.begin(9600); randomSeed(analogRead(A0)); for (int i = 0; i < 6; i++) { Serial.print(random(1, 7)); } }\nvoid loop() {}', items.get('arduino/uno-r3')!);
    const rig = new Rig(new Bench(project, items), new Map([['u', program!], ['v', program!]]));
    rig.run(0.5);
    const [a, b] = rig.controllers.map((c) => c.text.trim());
    expect(a).toMatch(/^[1-6]{6}$/);
    expect(a).not.toBe(b);
  });
});
