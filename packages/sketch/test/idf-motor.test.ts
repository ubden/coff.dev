import { expect, test } from 'vitest';
import { Trial } from './show.ts';

const ESP32 = 'espressif/esp32-devkitc-v4';
const IDF = `#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_private/esp_clk.h"
#include "esp_log.h"
#include "driver/gpio.h"
#include "driver/mcpwm_prelude.h"
static const char *TAG = "example";
`;
const plain = (text: string) => text.replace(/\u001b\[[\d;]*m/g, '').replace(/^([EWI]) \(\d+\)/gm, '$1');

test('a servo on a timer, an operator, a comparator and a generator, as the official example has it', () => {
  const t = new Trial({ u: ESP32, s: 'towerpro/sg90' }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:GPIO18 s:Signal'], `${IDF}
static inline uint32_t to_compare(int angle) { return (angle + 90) * (2500 - 500) / 180 + 500; }
void app_main(void)
{
    mcpwm_timer_handle_t timer = NULL;
    mcpwm_timer_config_t timer_config = { .group_id = 0, .clk_src = MCPWM_TIMER_CLK_SRC_DEFAULT, .resolution_hz = 1000000, .period_ticks = 20000, .count_mode = MCPWM_TIMER_COUNT_MODE_UP };
    ESP_ERROR_CHECK(mcpwm_new_timer(&timer_config, &timer));
    mcpwm_oper_handle_t oper = NULL;
    mcpwm_operator_config_t operator_config = { .group_id = 0 };
    ESP_ERROR_CHECK(mcpwm_new_operator(&operator_config, &oper));
    ESP_ERROR_CHECK(mcpwm_operator_connect_timer(oper, timer));
    mcpwm_cmpr_handle_t comparator = NULL;
    mcpwm_comparator_config_t comparator_config = { .flags.update_cmp_on_tez = true };
    ESP_ERROR_CHECK(mcpwm_new_comparator(oper, &comparator_config, &comparator));
    mcpwm_gen_handle_t generator = NULL;
    mcpwm_generator_config_t generator_config = { .gen_gpio_num = 18 };
    ESP_ERROR_CHECK(mcpwm_new_generator(oper, &generator_config, &generator));
    ESP_ERROR_CHECK(mcpwm_comparator_set_compare_value(comparator, to_compare(0)));
    ESP_ERROR_CHECK(mcpwm_generator_set_action_on_timer_event(generator,
        MCPWM_GEN_TIMER_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, MCPWM_TIMER_EVENT_EMPTY, MCPWM_GEN_ACTION_HIGH)));
    ESP_ERROR_CHECK(mcpwm_generator_set_action_on_compare_event(generator,
        MCPWM_GEN_COMPARE_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, comparator, MCPWM_GEN_ACTION_LOW)));
    ESP_ERROR_CHECK(mcpwm_timer_enable(timer));
    ESP_ERROR_CHECK(mcpwm_timer_start_stop(timer, MCPWM_TIMER_START_NO_STOP));
    vTaskDelay(pdMS_TO_TICKS(1000));
    ESP_ERROR_CHECK(mcpwm_comparator_set_compare_value(comparator, to_compare(60)));
    vTaskDelay(pdMS_TO_TICKS(1000));
    printf("%s\\n", esp_err_to_name(mcpwm_comparator_set_compare_value(comparator, 20001)));
}`).run(0.9);
  const angle = () => t.rig.bench.turn('s')!.turn;
  expect(t.board.hands.get('GPIO18')).toEqual({ duty: 0.075, hertz: 50 });
  const middle = angle();
  t.run(1.5);
  expect(t.board.hands.get('GPIO18')).toEqual({ duty: expect.closeTo(2166 / 20000, 6) as number, hertz: 50 });
  expect(Math.abs(angle() - middle)).toBeGreaterThan(50);
  expect(plain(t.text)).toBe('E mcpwm: mcpwm_comparator_set_compare_value(195): compare value out of range\nESP_ERR_INVALID_ARG');
});

test('notes both edges of the echo of a distance sensor', () => {
  const t = new Trial({ u: ESP32, d: 'generic/hc-sr04' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:GPIO4 d:Trig', 'u:GPIO5 d:Echo'], `${IDF}
static bool on_echo(mcpwm_cap_channel_handle_t cap_chan, const mcpwm_capture_event_data_t *edata, void *user_data)
{
    static uint32_t begin = 0, end = 0;
    TaskHandle_t task = (TaskHandle_t)user_data;
    BaseType_t woken = pdFALSE;
    if (edata->cap_edge == MCPWM_CAP_EDGE_POS) {
        begin = edata->cap_value;
        end = begin;
    } else {
        end = edata->cap_value;
        uint32_t ticks = end - begin;
        xTaskNotifyFromISR(task, ticks, eSetValueWithOverwrite, &woken);
    }
    return woken == pdTRUE;
}
void app_main(void)
{
    mcpwm_cap_timer_handle_t cap_timer = NULL;
    mcpwm_capture_timer_config_t cap_conf = { .clk_src = MCPWM_CAPTURE_CLK_SRC_DEFAULT, .group_id = 0 };
    ESP_ERROR_CHECK(mcpwm_new_capture_timer(&cap_conf, &cap_timer));
    mcpwm_cap_channel_handle_t cap_chan = NULL;
    mcpwm_capture_channel_config_t ch = { .gpio_num = 5, .prescale = 1, .flags.neg_edge = true, .flags.pos_edge = true, .flags.pull_up = true };
    ESP_ERROR_CHECK(mcpwm_new_capture_channel(cap_timer, &ch, &cap_chan));
    mcpwm_capture_event_callbacks_t cbs = { .on_cap = on_echo };
    ESP_ERROR_CHECK(mcpwm_capture_channel_register_event_callbacks(cap_chan, &cbs, xTaskGetCurrentTaskHandle()));
    ESP_ERROR_CHECK(mcpwm_capture_channel_enable(cap_chan));
    gpio_config_t io_conf = { .mode = GPIO_MODE_OUTPUT, .pin_bit_mask = 1ULL << 4 };
    ESP_ERROR_CHECK(gpio_config(&io_conf));
    ESP_ERROR_CHECK(gpio_set_level(4, 0));
    ESP_ERROR_CHECK(mcpwm_capture_timer_enable(cap_timer));
    ESP_ERROR_CHECK(mcpwm_capture_timer_start(cap_timer));
    uint32_t ticks;
    while (1) {
        gpio_set_level(4, 1);
        esp_rom_delay_us(10);
        gpio_set_level(4, 0);
        if (xTaskNotifyWait(0x00, ULONG_MAX, &ticks, pdMS_TO_TICKS(1000)) == pdTRUE) {
            float us = ticks * (1000000.0 / esp_clk_apb_freq());
            ESP_LOGI(TAG, "%.0f cm", us / 58);
        }
        vTaskDelay(pdMS_TO_TICKS(100));
    }
}`).sense('d', { centimetres: 50 }).run(0.08);
  expect(plain(t.text)).toBe('I example: 50 cm');
  t.sense('d', { centimetres: 120 }).run(0.15);
  expect(plain(t.text).split('\n').at(-1)).toMatch(/^I example: 12[01] cm$/);
});

/** Two pins of an operator, and a clock that writes down the edges of both. */
const bridge = (setup: string, rest = '') => `${IDF}
static uint32_t at[2][2];
static int edges[2];
static bool on_cap(mcpwm_cap_channel_handle_t chan, const mcpwm_capture_event_data_t *edata, void *user)
{
    int n = (int)user;
    at[n][edata->cap_edge] = edata->cap_value;
    edges[n]++;
    return false;
}
mcpwm_timer_handle_t timer;
mcpwm_oper_handle_t oper;
mcpwm_cmpr_handle_t cmp;
mcpwm_gen_handle_t a, b;
static void look(mcpwm_cap_timer_handle_t cap, int pin, int n)
{
    mcpwm_cap_channel_handle_t chan;
    mcpwm_capture_channel_config_t c = { .gpio_num = pin, .prescale = 1, .flags.neg_edge = true, .flags.pos_edge = true };
    ESP_ERROR_CHECK(mcpwm_new_capture_channel(cap, &c, &chan));
    mcpwm_capture_event_callbacks_t cbs = { .on_cap = on_cap };
    ESP_ERROR_CHECK(mcpwm_capture_channel_register_event_callbacks(chan, &cbs, (void *)n));
    ESP_ERROR_CHECK(mcpwm_capture_channel_enable(chan));
}
/** Microseconds from one edge to another. */
static int us(int n, int edge, int n2, int edge2)
{
    return (int)((int32_t)(at[n2][edge2] - at[n][edge]) / 80);
}
void app_main(void)
{
    mcpwm_cap_timer_handle_t cap;
    mcpwm_capture_timer_config_t cc = { .group_id = 0, .clk_src = MCPWM_CAPTURE_CLK_SRC_DEFAULT };
    ESP_ERROR_CHECK(mcpwm_new_capture_timer(&cc, &cap));
    ESP_ERROR_CHECK(mcpwm_capture_timer_enable(cap));
    ESP_ERROR_CHECK(mcpwm_capture_timer_start(cap));
    mcpwm_operator_config_t oc = { .group_id = 0 };
    mcpwm_comparator_config_t pc = { .flags.update_cmp_on_tez = true };
    mcpwm_generator_config_t gc = { .gen_gpio_num = 18 };
${setup}
    ESP_ERROR_CHECK(mcpwm_timer_enable(timer));
    look(cap, 32, 0);
    look(cap, 33, 1);
    ESP_ERROR_CHECK(mcpwm_timer_start_stop(timer, MCPWM_TIMER_START_NO_STOP));
${rest}
}`;
const WIRES = ['u:GPIO18 u:GPIO32', 'u:GPIO19 u:GPIO33'];
const pair = (mode: string, period: number, compare: number) => `
    mcpwm_timer_config_t tc = { .group_id = 0, .clk_src = MCPWM_TIMER_CLK_SRC_DEFAULT, .resolution_hz = 1000000, .period_ticks = ${period}, .count_mode = ${mode} };
    ESP_ERROR_CHECK(mcpwm_new_timer(&tc, &timer));
    ESP_ERROR_CHECK(mcpwm_new_operator(&oc, &oper));
    ESP_ERROR_CHECK(mcpwm_operator_connect_timer(oper, timer));
    ESP_ERROR_CHECK(mcpwm_new_comparator(oper, &pc, &cmp));
    ESP_ERROR_CHECK(mcpwm_new_generator(oper, &gc, &a));
    gc.gen_gpio_num = 19;
    ESP_ERROR_CHECK(mcpwm_new_generator(oper, &gc, &b));
    ESP_ERROR_CHECK(mcpwm_comparator_set_compare_value(cmp, ${compare}));`;
/** High around the top of the count, and never both pins at once. */
const MIDDLE = `${pair('MCPWM_TIMER_COUNT_MODE_UP_DOWN', 1000, 300)}
    ESP_ERROR_CHECK(mcpwm_generator_set_actions_on_compare_event(a,
        MCPWM_GEN_COMPARE_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, cmp, MCPWM_GEN_ACTION_HIGH),
        MCPWM_GEN_COMPARE_EVENT_ACTION(MCPWM_TIMER_DIRECTION_DOWN, cmp, MCPWM_GEN_ACTION_LOW),
        MCPWM_GEN_COMPARE_EVENT_ACTION_END()));
    mcpwm_dead_time_config_t dead = { .posedge_delay_ticks = 50, .negedge_delay_ticks = 0 };
    ESP_ERROR_CHECK(mcpwm_generator_set_dead_time(a, a, &dead));
    dead.posedge_delay_ticks = 0;
    dead.negedge_delay_ticks = 70;
    dead.flags.invert_output = true;
    ESP_ERROR_CHECK(mcpwm_generator_set_dead_time(a, b, &dead));`;

test('two pins that are never high together, with a dead time at both edges', () => {
  const t = new Trial({ u: ESP32 }, WIRES, bridge(MIDDLE, `
    vTaskDelay(2);
    // The one pin is high for 350 us of 1000; the other one goes low 50 us before it and high 70 us after it.
    printf("%d %d %d\\n", us(0, 0, 0, 1), us(1, 1, 0, 0), us(0, 1, 1, 0));
    ESP_ERROR_CHECK(mcpwm_comparator_set_compare_value(cmp, 100));
    vTaskDelay(2);
    printf("%d %d %d\\n", (us(0, 0, 0, 1) + 1000) % 1000, (us(1, 1, 0, 0) + 1000) % 1000, (us(0, 1, 1, 0) + 1000) % 1000);
    ESP_ERROR_CHECK(mcpwm_generator_set_force_level(a, 0, true));
    printf("%d %d\\n", gpio_get_level(32), gpio_get_level(33));
    int before = edges[0];
    vTaskDelay(2);
    printf("%d\\n", edges[0] - before < 2);
    ESP_ERROR_CHECK(mcpwm_generator_set_force_level(a, -1, true));
    vTaskDelay(2);
    printf("%d\\n", edges[0] - before > 30);`)).run(0.2);
  expect(t.text.split('\n')).toEqual(['350 50 70', '750 50 70', '0 1', '1', '1']);
});

test('calls at both ends of the count and at a mark, one single round, and stops where it is told to', () => {
  const t = new Trial({ u: ESP32 }, WIRES, bridge(`${pair('MCPWM_TIMER_COUNT_MODE_UP', 1000, 250)}
    ESP_ERROR_CHECK(mcpwm_generator_set_action_on_compare_event(a, MCPWM_GEN_COMPARE_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, cmp, MCPWM_GEN_ACTION_TOGGLE)));
    ESP_ERROR_CHECK(mcpwm_generator_set_actions_on_timer_event(b,
        MCPWM_GEN_TIMER_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, MCPWM_TIMER_EVENT_EMPTY, MCPWM_GEN_ACTION_HIGH),
        MCPWM_GEN_TIMER_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, MCPWM_TIMER_EVENT_FULL, MCPWM_GEN_ACTION_LOW),
        MCPWM_GEN_TIMER_EVENT_ACTION_END()));
    mcpwm_timer_event_callbacks_t tcb = { .on_full = on_full, .on_empty = on_empty, .on_stop = on_stop };
    ESP_ERROR_CHECK(mcpwm_timer_register_event_callbacks(timer, &tcb, NULL));
    mcpwm_comparator_event_callbacks_t ccb = { .on_reach = on_reach };
    ESP_ERROR_CHECK(mcpwm_comparator_register_event_callbacks(cmp, &ccb, NULL));`, `
    vTaskDelay(1);
    // Toggled once in each round of 1 ms: half as often.
    printf("%d %d\\n", edges[0], fulls);
    printf("%d %d %d\\n", fulls - empties, reached - fulls, value);
    ESP_ERROR_CHECK(mcpwm_timer_start_stop(timer, MCPWM_TIMER_STOP_FULL));
    vTaskDelay(1);
    printf("%d %d\\n", stops, gpio_get_level(33));
    int before = edges[1];
    vTaskDelay(1);
    printf("%d\\n", edges[1] - before);
    ESP_ERROR_CHECK(mcpwm_timer_start_stop(timer, MCPWM_TIMER_START_STOP_FULL));
    vTaskDelay(1);
    printf("%d %d\\n", stops, edges[1] - before);`).replace('mcpwm_timer_handle_t timer;', `
static volatile int fulls, empties, stops, reached, value;
static bool on_full(mcpwm_timer_handle_t t, const mcpwm_timer_event_data_t *e, void *u) { fulls++; return false; }
static bool on_empty(mcpwm_timer_handle_t t, const mcpwm_timer_event_data_t *e, void *u) { empties++; return false; }
static bool on_stop(mcpwm_timer_handle_t t, const mcpwm_timer_event_data_t *e, void *u) { stops++; return false; }
static bool on_reach(mcpwm_cmpr_handle_t c, const mcpwm_compare_event_data_t *e, void *u) { reached++; value = e->compare_ticks; return false; }
mcpwm_timer_handle_t timer;`)).run(0.2);
  const lines = t.text.split('\n');
  expect(lines[0]).toMatch(/^(9|10|11) (9|10)$/);
  expect(lines.slice(1)).toEqual([expect.stringMatching(/^[01] [01] 250$/), '1 0', '0', '2 2']);
});

test('a fault on a pin stops the motor at once, and it goes on by itself or when the program says so', () => {
  const program = (kind: string) => bridge(`${pair('MCPWM_TIMER_COUNT_MODE_UP', 1000, 500)}
    ESP_ERROR_CHECK(mcpwm_generator_set_action_on_timer_event(a, MCPWM_GEN_TIMER_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, MCPWM_TIMER_EVENT_EMPTY, MCPWM_GEN_ACTION_HIGH)));
    ESP_ERROR_CHECK(mcpwm_generator_set_action_on_compare_event(a, MCPWM_GEN_COMPARE_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, cmp, MCPWM_GEN_ACTION_LOW)));
    mcpwm_fault_handle_t fault;
    mcpwm_gpio_fault_config_t fc = { .gpio_num = 27, .group_id = 0, .flags.active_level = 1, .flags.pull_down = true };
    ESP_ERROR_CHECK(mcpwm_new_gpio_fault(&fc, &fault));
    mcpwm_brake_config_t bc = { .brake_mode = ${kind}, .fault = fault, .flags.cbc_recover_on_tez = true };
    ESP_ERROR_CHECK(mcpwm_operator_set_brake_on_fault(oper, &bc));
    ESP_ERROR_CHECK(mcpwm_generator_set_action_on_brake_event(a, MCPWM_GEN_BRAKE_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, ${kind}, MCPWM_GEN_ACTION_LOW)));
    gpio_set_direction(25, GPIO_MODE_OUTPUT);`, `
    for (int i = 0; i < 2; i++) {
        vTaskDelay(1);
        gpio_set_level(25, 1);
        vTaskDelay(1);
        int n = edges[0];
        printf("%s\\n", esp_err_to_name(mcpwm_operator_recover_from_fault(oper, fault)));
        gpio_set_level(25, 0);
        vTaskDelay(1);
        printf("%d\\n", edges[0] - n > 15);
        ESP_ERROR_CHECK(mcpwm_operator_recover_from_fault(oper, fault));
        vTaskDelay(1);
        printf("%d\\n", edges[0] - n > 15);
    }`);
  const no = 'E mcpwm: mcpwm_operator_recover_from_fault(325): recover fail, fault signal still active\nESP_ERR_INVALID_STATE';
  const run = (kind: string) => plain(new Trial({ u: ESP32 }, [...WIRES, 'u:GPIO25 u:GPIO27'], program(kind)).run(0.3).text);
  expect(run('MCPWM_OPER_BRAKE_MODE_CBC')).toBe(`${no}\n1\n1\n${no}\n1\n1`);
  expect(run('MCPWM_OPER_BRAKE_MODE_OST')).toBe(`${no}\n0\n1\n${no}\n0\n1`);
});

test('three timers in step: an end of the first one sets the others to their number', () => {
  const t = new Trial({ u: ESP32 }, WIRES, bridge(`${pair('MCPWM_TIMER_COUNT_MODE_UP', 1000, 500)}
    mcpwm_timer_handle_t second;
    ESP_ERROR_CHECK(mcpwm_new_timer(&tc, &second));
    ESP_ERROR_CHECK(mcpwm_del_generator(b));
    mcpwm_oper_handle_t oper2;
    mcpwm_cmpr_handle_t cmp2;
    ESP_ERROR_CHECK(mcpwm_new_operator(&oc, &oper2));
    ESP_ERROR_CHECK(mcpwm_operator_connect_timer(oper2, second));
    ESP_ERROR_CHECK(mcpwm_new_comparator(oper2, &pc, &cmp2));
    ESP_ERROR_CHECK(mcpwm_new_generator(oper2, &gc, &b));
    ESP_ERROR_CHECK(mcpwm_comparator_set_compare_value(cmp2, 500));
    mcpwm_gen_handle_t gens[] = { a, b };
    for (int i = 0; i < 2; i++) {
        ESP_ERROR_CHECK(mcpwm_generator_set_action_on_timer_event(gens[i], MCPWM_GEN_TIMER_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, MCPWM_TIMER_EVENT_EMPTY, MCPWM_GEN_ACTION_HIGH)));
        ESP_ERROR_CHECK(mcpwm_generator_set_action_on_compare_event(gens[i], MCPWM_GEN_COMPARE_EVENT_ACTION(MCPWM_TIMER_DIRECTION_UP, i ? cmp2 : cmp, MCPWM_GEN_ACTION_LOW)));
    }
    mcpwm_sync_handle_t sync = NULL;
    mcpwm_timer_sync_src_config_t sc = { .timer_event = MCPWM_TIMER_EVENT_EMPTY };
    ESP_ERROR_CHECK(mcpwm_new_timer_sync_src(timer, &sc, &sync));
    mcpwm_timer_sync_phase_config_t phase = { .count_value = 250, .direction = MCPWM_TIMER_DIRECTION_UP, .sync_src = sync };
    ESP_ERROR_CHECK(mcpwm_timer_set_phase_on_sync(second, &phase));
    ESP_ERROR_CHECK(mcpwm_timer_enable(second));
    esp_rom_delay_us(123);
    ESP_ERROR_CHECK(mcpwm_timer_start_stop(second, MCPWM_TIMER_START_NO_STOP));`, `
    vTaskDelay(2);
    printf("%d\\n", (us(1, 0, 0, 0) + 1000) % 1000);`)).run(0.1);
  expect(t.text).toBe('250');
});

test('so many of everything as the chip has, and chips without it', () => {
  const t = new Trial({ u: ESP32 }, [], `${IDF}
void app_main(void)
{
    mcpwm_timer_handle_t timer;
    mcpwm_timer_config_t c = { .group_id = 2, .resolution_hz = 1000000, .period_ticks = 20000, .count_mode = MCPWM_TIMER_COUNT_MODE_UP };
    printf("%s\\n", esp_err_to_name(mcpwm_new_timer(&c, &timer)));
    c.group_id = 0;
    c.period_ticks = 70000;
    printf("%s\\n", esp_err_to_name(mcpwm_new_timer(&c, &timer)));
    c.period_ticks = 20000;
    c.resolution_hz = 3000000;
    for (int i = 0; i < 4; i++) printf("%s\\n", esp_err_to_name(mcpwm_new_timer(&c, &timer)));
    c.group_id = 1;
    c.resolution_hz = 10000;
    printf("%s\\n", esp_err_to_name(mcpwm_new_timer(&c, &timer)));
    printf("%s\\n", esp_err_to_name(mcpwm_timer_start_stop(timer, MCPWM_TIMER_START_NO_STOP)));
}`).run(0.1);
  const lost = 'W mcpwm: adjust timer resolution to 3076923Hz\nESP_OK';
  expect(plain(t.text)).toBe(`E mcpwm: mcpwm_new_timer(71): invalid group ID:2
ESP_ERR_INVALID_ARG
E mcpwm: mcpwm_new_timer(82): invalid period ticks
ESP_ERR_INVALID_ARG
${lost}
${lost}
${lost}
E mcpwm: mcpwm_timer_register_to_group(37): no free timer in group (0)
E mcpwm: mcpwm_new_timer(91): register timer failed
ESP_ERR_NOT_FOUND
ESP_OK
E mcpwm: mcpwm_timer_start_stop(279): timer not in enable state
ESP_ERR_INVALID_STATE`);
  expect(() => new Trial({ u: 'espressif/esp32-c3-devkitm-1' }, [], `${IDF}\nvoid app_main(void) {}`)).toThrow('The ESP32-C3 has no unit that makes waves for motors (MCPWM). Use driver/ledc.h');
});
