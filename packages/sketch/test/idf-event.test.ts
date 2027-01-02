import { expect, test } from 'vitest';
import { ESP32, Lab } from './net-lab.ts';

test('events: a loop of its own tasks, handlers in their order, copies of the data, and the errors of the real one', () => {
  const lab = new Lab({ u: { item: ESP32, source: `
#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_timer.h"

ESP_EVENT_DECLARE_BASE(DOOR_EVENTS);
ESP_EVENT_DEFINE_BASE(DOOR_EVENTS);
enum { DOOR_OPENED, DOOR_SHUT };
typedef struct { int times; float warmth; } door_news_t;

static const char *TAG = "door";
static esp_event_handler_instance_t one;

static void on_any(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    ESP_LOGI(TAG, "any %s:%ld arg=%s", base, (long)id, (char *)arg);
}
static void on_open(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    door_news_t *news = (door_news_t *)data;
    ESP_LOGI(TAG, "opened %d times, %.1f", news->times, news->warmth);
    if (news->times == 2) ESP_ERROR_CHECK(esp_event_handler_instance_unregister(DOOR_EVENTS, DOOR_OPENED, one));
}
static void on_number(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    ESP_LOGI(TAG, "shut number %d", *(int *)data);
}
static void tick(void *arg) { int n = 7; esp_event_post(DOOR_EVENTS, DOOR_SHUT, &n, sizeof(n), 0); }
static void mine(void *arg)
{
    esp_event_loop_handle_t loop = (esp_event_loop_handle_t)arg;
    while (1) { esp_event_loop_run(loop, 100); vTaskDelay(10); }
}
static void sum(void *arg, esp_event_base_t base, int32_t id, void *data) { ESP_LOGI(TAG, "own loop %s %d in %s", base, *(int *)data, pcTaskGetName(NULL)); }

void app_main(void)
{
    printf("before: %s\\n", esp_err_to_name(esp_event_post(DOOR_EVENTS, DOOR_SHUT, NULL, 0, 0)));
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    printf("again: %s\\n", esp_err_to_name(esp_event_loop_create_default()));
    ESP_ERROR_CHECK(esp_event_handler_instance_register(DOOR_EVENTS, ESP_EVENT_ANY_ID, &on_any, (void *)"hello", NULL));
    ESP_ERROR_CHECK(esp_event_handler_instance_register(DOOR_EVENTS, DOOR_OPENED, on_open, NULL, &one));
    ESP_ERROR_CHECK(esp_event_handler_register(DOOR_EVENTS, DOOR_SHUT, on_number, NULL));
    ESP_ERROR_CHECK(esp_event_handler_register(DOOR_EVENTS, DOOR_SHUT, on_number, NULL));
    printf("%s\\n", esp_err_to_name(esp_event_handler_register(ESP_EVENT_ANY_BASE, 3, on_number, NULL)));
    for (int i = 1; i < 4; i++) {
        door_news_t news = { .times = i, .warmth = 20.5 + i };
        ESP_ERROR_CHECK(esp_event_post(DOOR_EVENTS, DOOR_OPENED, &news, sizeof(news), portMAX_DELAY));
    }
    const esp_timer_create_args_t args = { .callback = tick, .name = "tick" };
    esp_timer_handle_t t;
    ESP_ERROR_CHECK(esp_timer_create(&args, &t));
    ESP_ERROR_CHECK(esp_timer_start_once(t, 50000));
    vTaskDelay(pdMS_TO_TICKS(200));
    printf("gone: %s\\n", esp_err_to_name(esp_event_handler_unregister(DOOR_EVENTS, DOOR_OPENED, on_open)));
    printf("removed: %s\\n", esp_err_to_name(esp_event_handler_unregister(DOOR_EVENTS, DOOR_SHUT, on_number)));
    esp_event_loop_args_t la = { .queue_size = 2, .task_name = NULL };
    esp_event_loop_handle_t own;
    ESP_ERROR_CHECK(esp_event_loop_create(&la, &own));
    ESP_ERROR_CHECK(esp_event_handler_instance_register_with(own, DOOR_EVENTS, DOOR_SHUT, sum, own, NULL));
    for (int i = 0; i < 3; i++) printf("post %d: %s\\n", i, esp_err_to_name(esp_event_post_to(own, DOOR_EVENTS, DOOR_SHUT, &i, sizeof(i), 1)));
    xTaskCreate(mine, "mine", 4096, own, 5, NULL);
}
` } });
  lab.run(1);
  const text = lab.lines().join('\n');
  expect(text).toContain('before: ESP_ERR_INVALID_STATE');
  expect(text).toContain('again: ESP_ERR_INVALID_STATE');
  expect(text).toContain('W (0) event: handler already registered, overwriting');
  expect(text).toContain('E (0) event: registering to any event base with specific id unsupported');
  // Who wants everything was first, and the third one comes after the handler has gone.
  // Printing takes its time, so the moments in front of the lines are left out.
  const opened = lab.lines().filter((l) => /opened|any DOOR/.test(l)).map((l) => l.replace(/\(\d+\)/, '()'));
  expect(opened).toEqual(['I () door: any DOOR_EVENTS:0 arg=hello', 'I () door: opened 1 times, 21.5', 'I () door: any DOOR_EVENTS:0 arg=hello', 'I () door: opened 2 times, 22.5', 'I () door: any DOOR_EVENTS:0 arg=hello', 'I () door: any DOOR_EVENTS:1 arg=hello']);
  expect(text).toMatch(/I \(\d+\) door: shut number 7/);
  expect(text).toContain('gone: ESP_ERR_NOT_FOUND\nremoved: ESP_OK');
  expect(text).toContain('post 1: ESP_OK\npost 2: ESP_ERR_TIMEOUT');
  expect(text).toMatch(/own loop DOOR_EVENTS 0 in mine\n.*own loop DOOR_EVENTS 1 in mine/);
});
