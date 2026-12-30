import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const ESP = 'espressif/esp32-devkitc-v4';
const run = (source: string, seconds = 0.1, wires: string[] = [], board = ESP) => new Trial({ u: board }, wires, source).run(seconds);

describe('tasks on the ESP32', () => {
  it('blink on both cores while loop() does nothing', () => {
    const t = run(`
TaskHandle_t Task1;
TaskHandle_t Task2;
const int led1 = 2;
const int led2 = 4;
void setup() {
  Serial.begin(115200);
  pinMode(led1, OUTPUT);
  pinMode(led2, OUTPUT);
  xTaskCreatePinnedToCore(Task1code, "Task1", 10000, NULL, 1, &Task1, 0);
  delay(500);
  xTaskCreatePinnedToCore(Task2code, "Task2", 10000, NULL, 1, &Task2, 1);
  delay(500);
}
void Task1code( void * pvParameters ){
  Serial.print("Task1 running on core ");
  Serial.println(xPortGetCoreID());
  for(;;){
    digitalWrite(led1, HIGH); delay(1000);
    digitalWrite(led1, LOW); delay(1000);
  }
}
void Task2code( void * pvParameters ){
  Serial.print("Task2 running on core ");
  Serial.println(xPortGetCoreID());
  for(;;){ digitalWrite(led2, HIGH); delay(700); digitalWrite(led2, LOW); delay(700); }
}
void loop() { }`, 0.9);
    const at = (id: string) => t.board.hands.get(id);
    expect(t.text.split('\n')).toEqual(['Task1 running on core 0', 'Task2 running on core 1']);
    expect([at('GPIO2'), at('GPIO4')]).toEqual(['high', 'high']);
    t.run(0.2);
    expect([at('GPIO2'), at('GPIO4')]).toEqual(['low', 'high']);
    t.run(0.2);
    expect([at('GPIO2'), at('GPIO4')]).toEqual(['low', 'low']);
    t.run(0.8);
    expect([at('GPIO2'), at('GPIO4')]).toEqual(['high', 'high']);
  });

  it('get a value and take themselves away', () => {
    const t = run(`
int wait[] = {30, 50};
void job(void *p) {
  int ms = *(int *)p;
  for (int i = 0; i < 3; i++) { Serial.printf("%s %d %lu\\n", pcTaskGetName(NULL), i, millis() / 10 * 10); vTaskDelay(pdMS_TO_TICKS(ms)); }
  vTaskDelete(NULL);
}
void setup() {
  Serial.begin(115200);
  xTaskCreate(job, "A", 2048, &wait[0], 1, NULL);
  xTaskCreate(job, "B", 2048, (void *)&wait[1], 1, NULL);
}
void loop() { vTaskDelay(200 / portTICK_PERIOD_MS); Serial.println(uxTaskGetNumberOfTasks()); }`, 0.25);
    expect(t.text.split('\n')).toEqual(['A 0 0', 'B 0 0', 'A 1 30', 'B 1 50', 'A 2 60', 'B 2 100', '1']);
  });

  it('get a number as if it were an address', () => {
    const t = run('void job(void *p) { int id = (int)p; uint8_t b = (uint32_t)p; Serial.println(id * 10 + b); vTaskDelete(NULL); }\nvoid setup() { Serial.begin(115200); for (int i = 1; i < 4; i++) { xTaskCreate(job, "job", 2048, (void *)i, 1, NULL); delay(5); } }\nvoid loop() {}');
    expect(t.text.split('\n')).toEqual(['11', '22', '33']);
  });

  it('share the time when all of them are busy', () => {
    const t = run(`
volatile long a, b, c, d;
void one(void *) { for (;;) a++; }
void two(void *) { for (;;) b++; }
void high(void *) { for (;;) { d++; vTaskDelay(1); } }
void setup() {
  Serial.begin(115200);
  xTaskCreatePinnedToCore(one, "one", 2048, NULL, 1, NULL, 0);
  xTaskCreatePinnedToCore(two, "two", 2048, NULL, 1, NULL, 0);
  xTaskCreatePinnedToCore(high, "high", 2048, NULL, 5, NULL, 0);
}
void loop() { c++; if (millis() > 100) { Serial.printf("%.1f %.1f %ld\\n", (float)a / b, (float)(a + b) / c, d); while (1) delay(1000); } }`, 0.15);
    const [ab, cores, high] = t.text.split(' ').map(Number);
    expect(ab).toBeCloseTo(1, 0);
    // One core has two of them, the other one has loop(), which does more in each round.
    expect(cores).toBeGreaterThan(1);
    expect(high).toBeGreaterThan(90);
  });

  it('say when a function ends that should not', () => {
    expect(() => run('void job(void *p) { Serial.println("once"); }\nvoid setup() { Serial.begin(115200); xTaskCreate(job, "short", 2048, NULL, 1, NULL); }\nvoid loop() {}')).toThrow(/"short" has ended.*vTaskDelete/);
    const t = run('void job(void *p) { for (;;) delay(10); }\nvoid setup() { xTaskCreatePinnedToCore(job, "x", 2048, NULL, 1, NULL, 1); }\nvoid loop() {}', 0.05, [], 'espressif/esp32-c3-devkitm-1');
    expect(t.notes.join()).toContain('one core only');
  });
});

describe('what tasks tell each other', () => {
  it('goes through queues', () => {
    const t = run(`
struct Reading { int id; float value; char unit[4]; };
QueueHandle_t queue;
void producer(void *p) {
  Reading r = {0, 20.5, "C"};
  for (;;) { r.id++; r.value += 0.5; if (xQueueSend(queue, &r, portMAX_DELAY) != pdPASS) Serial.println("full"); vTaskDelay(10); }
}
void consumer(void *p) {
  Reading got;
  for (;;) if (xQueueReceive(queue, &got, pdMS_TO_TICKS(500)) == pdTRUE) { Serial.printf("%d %.1f %s\\n", got.id, got.value, got.unit); vTaskDelay(25); }
}
void setup() {
  Serial.begin(115200);
  queue = xQueueCreate(2, sizeof(Reading));
  if (queue == NULL) Serial.println("no room");
  xTaskCreate(producer, "producer", 2048, NULL, 1, NULL);
  xTaskCreate(consumer, "consumer", 2048, NULL, 1, NULL);
}
void loop() { delay(118); Serial.println(uxQueueMessagesWaiting(queue)); int n = 5; QueueHandle_t q = xQueueCreate(1, sizeof(int)); Serial.print(xQueueSend(q, &n, 0)); Serial.print(xQueueSend(q, &n, 0)); n = 0; xQueuePeek(q, &n, 0); Serial.print(n); Serial.print(xQueueReceive(q, &n, 10)); Serial.println(xQueueReceive(q, &n, 10)); vTaskDelete(NULL); }`, 0.145);
    expect(t.text.split('\n')).toEqual(['1 21.0 C', '2 21.5 C', '3 22.0 C', '4 22.5 C', '5 23.0 C', '2', '10516 23.5 C', '0']);
  });

  it('goes through locks, also from an interrupt', () => {
    const t = run(`
SemaphoreHandle_t mutex, pressed;
int shared = 0;
void IRAM_ATTR isr() { BaseType_t woken = pdFALSE; xSemaphoreGiveFromISR(pressed, &woken); if (woken) portYIELD_FROM_ISR(); }
void add(void *p) {
  for (int i = 0; i < 20; i++) {
    if (xSemaphoreTake(mutex, portMAX_DELAY)) { int old = shared; delay(1); shared = old + 1; xSemaphoreGive(mutex); }
  }
  vTaskDelete(NULL);
}
void button(void *p) { for (;;) { xSemaphoreTake(pressed, portMAX_DELAY); Serial.printf("pressed %lu\\n", millis()); } }
void setup() {
  Serial.begin(115200);
  mutex = xSemaphoreCreateMutex();
  pressed = xSemaphoreCreateBinary();
  pinMode(5, OUTPUT); pinMode(18, INPUT);
  attachInterrupt(digitalPinToInterrupt(18), isr, RISING);
  xTaskCreatePinnedToCore(add, "a", 2048, NULL, 1, NULL, 0);
  xTaskCreatePinnedToCore(add, "b", 2048, NULL, 1, NULL, 1);
  xTaskCreate(button, "button", 2048, NULL, 3, NULL);
  delay(20); digitalWrite(5, HIGH); delay(60); Serial.println(shared); Serial.println(xSemaphoreGive(mutex));
}
void loop() { delay(1000); }`, 0.12, ['u:GPIO5 u:GPIO18']);
    expect(t.text.split('\n')).toEqual(['pressed 20', '40', '0']);
    expect(t.notes.join()).toContain('mutex');
  });

  it('goes by notes, groups of flags and timers', () => {
    const t = run(`
TaskHandle_t worker; EventGroupHandle_t group; TimerHandle_t timer; int n = 0;
#define WIFI_BIT (1 << 0)
#define DATA_BIT (1 << 1)
void work(void *p) { for (;;) { uint32_t got = ulTaskNotifyTake(pdTRUE, portMAX_DELAY); Serial.printf("note %lu at %lu\\n", got, millis()); } }
void both(void *p) { EventBits_t b = xEventGroupWaitBits(group, WIFI_BIT | DATA_BIT, pdTRUE, pdTRUE, portMAX_DELAY); Serial.printf("bits %d at %lu\\n", b & 3, millis()); vTaskDelete(NULL); }
void tick(TimerHandle_t t) { n++; if (n == 3) xTimerStop(t, 0); }
void setup() {
  Serial.begin(115200);
  group = xEventGroupCreate();
  xTaskCreate(work, "work", 2048, NULL, 2, &worker);
  xTaskCreate(both, "both", 2048, NULL, 1, NULL);
  timer = xTimerCreate("tick", pdMS_TO_TICKS(10), pdTRUE, (void *)0, tick);
  xTimerStart(timer, 0);
  delay(5); xTaskNotifyGive(worker); delay(5); xEventGroupSetBits(group, WIFI_BIT); delay(10); xEventGroupSetBits(group, DATA_BIT);
  delay(50); Serial.println(n); Serial.println(xTimerIsTimerActive(timer));
  vTaskSuspend(worker); xTaskNotifyGive(worker); delay(5); vTaskResume(worker); delay(5); vTaskDelete(worker);
  Serial.println(eTaskGetState(NULL) == eRunning);
}
void loop() { static TickType_t last = xTaskGetTickCount(); vTaskDelayUntil(&last, 100); Serial.println("t"); }`, 0.3);
    expect(t.text.split('\n')).toEqual(['note 1 at 5', 'bits 3 at 20', '3', '0', expect.stringMatching(/^note 1 at 7[5-7]$/), '1', 't', 't']);
  });

  it('is watched over by the watchdog', () => {
    const t = run('#include <esp_task_wdt.h>\nint i = 0;\nvoid setup() { Serial.begin(115200); Serial.println("start"); esp_task_wdt_init(1, true); esp_task_wdt_add(NULL); }\nvoid loop() { if (i < 5) { esp_task_wdt_reset(); i++; } delay(400); }', 3.2);
    expect(t.text.split('\n').slice(0, 2)).toEqual(['start', 'start']);
    expect(t.notes.join()).toContain('esp_task_wdt_reset');
  });
});

describe('tasks on other boards', () => {
  it('run on the Uno once setup() is over', () => {
    const t = run(`
#include <Arduino_FreeRTOS.h>
#include <semphr.h>
void TaskBlink( void *pvParameters );
void setup() { Serial.begin(9600); xTaskCreate(TaskBlink, "Blink", 128, NULL, 2, NULL); Serial.println("ready"); }
void loop() { }
void TaskBlink(void *pvParameters) { (void) pvParameters; pinMode(LED_BUILTIN, OUTPUT); for (;;) { digitalWrite(LED_BUILTIN, HIGH); Serial.println("on"); vTaskDelay( 1000 / portTICK_PERIOD_MS ); digitalWrite(LED_BUILTIN, LOW); Serial.println("off"); vTaskDelay( 1000 / portTICK_PERIOD_MS ); } }`, 1.2, [], 'arduino/uno-r3');
    expect(t.text.split('\n')).toEqual(['ready', 'on', 'off']);
  });

  it('run on the second core of the Pico', () => {
    const t = run('void setup() { Serial.begin(115200); }\nvoid loop() { Serial.println("zero"); delay(100); }\nvoid setup1() { delay(30); }\nvoid loop1() { Serial.println("one"); delay(100); }', 0.25, [], 'raspberry-pi/pico');
    expect(t.text.split('\n')).toEqual(['zero', 'one', 'zero', 'one', 'zero', 'one']);
  });
});
