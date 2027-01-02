# ESP-IDF

The maker of the ESP32, Espressif, has a kit of its own for programs: ESP-IDF. The Arduino core for the ESP32 stands on it. A program for ESP-IDF is written in C or C++, has no `setup()` and no `loop()`, and begins with `app_main()`. Coff.dev runs such programs on all boards with an ESP32, and the headers of the kit work in Arduino sketches too.

```c
#include <stdio.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/gpio.h"
#include "esp_log.h"

#define LAMP GPIO_NUM_2
static const char *TAG = "blink";

void app_main(void) {
  gpio_reset_pin(LAMP);
  gpio_set_direction(LAMP, GPIO_MODE_OUTPUT);
  for (int on = 0;; on = !on) {
    ESP_LOGI(TAG, "Turning the LED %s!", on ? "ON" : "OFF");
    gpio_set_level(LAMP, on);
    vTaskDelay(pdMS_TO_TICKS(500));
  }
}
```

There is nothing to switch. A program with `app_main()` and without `setup()` is read as one for ESP-IDF, and three things change:

- The names of Arduino are away. Write `digitalWrite` and the editor says which function of ESP-IDF does the same.
- The clock of FreeRTOS ticks 100 times a second, not 1,000 times. `vTaskDelay(5)` therefore takes 50 ms. `CONFIG_FREERTOS_HZ` changes that.
- `app_main()` is a task called `main` with a stack of 3,584 bytes. It may end, and the other tasks go on.

Two examples show the way: "A lamp that remembers, in ESP-IDF" and "ESP-IDF: turn the knob, fill the bar".

## A project with folders

The program of a board can have files and folders. Those of ESP-IDF keep their places:

| File | What Coff.dev does with it |
|---|---|
| `main/*.c`, `main/*.cpp` | belong to the program |
| `components/<name>/*.c`, `components/<name>/include/*.h` | the same, and their headers are found from everywhere |
| `main/Kconfig.projbuild` | the defaults of its settings count, also those with a condition such as `default 8 if IDF_TARGET_ESP32C3` |
| `sdkconfig.defaults`, `sdkconfig` | settings that you chose: `CONFIG_BLINK_GPIO=5` |
| `CMakeLists.txt` | stays in the project and is not read |

## What is there

| Headers | What for |
|---|---|
| `driver/gpio.h` | pins, pull resistors, interrupts with `gpio_install_isr_service` |
| `driver/ledc.h` | PWM: timers, channels, fades with a function at their end |
| `esp_adc/adc_oneshot.h`, `esp_adc/adc_cali.h` | analog inputs and their millivolts. Also `driver/adc.h` and `esp_adc_cal.h` from earlier versions |
| `driver/uart.h` | serial lines with a queue of events |
| `driver/i2c_master.h`, `driver/i2c.h` | I2C, the new way and the old one with lists of steps |
| `driver/i2s_std.h`, `driver/i2s_pdm.h`, `driver/i2s.h` | digital sound |
| `nvs_flash.h`, `nvs.h` | values that stay when the power is gone |
| `led_strip.h` | strips and rings of WS2812 and SK6812 lights |
| `esp_timer.h`, `esp_log.h`, `esp_check.h`, `esp_err.h` | timers, log lines with levels, checks |
| `esp_sleep.h`, `esp_task_wdt.h`, `esp_system.h`, `esp_mac.h`, `esp_random.h` and more | sleep, watchdog, restart, number of the board |
| `freertos/…` | tasks, queues, semaphores, event groups, timers, stream and message buffers |
| `esp_now.h`, `esp_http_server.h`, `esp_camera.h` | radio between boards, web server, camera |

`printf`, `puts`, `getchar`, `fgets`, `malloc` and the other functions of C are there as well. The functions follow version 5.5 of ESP-IDF. Error numbers and their names are the same as on a real board, so `esp_err_to_name()` prints what you would read there.

Not there yet: WiFi with `esp_event.h`, sockets, HTTP and MQTT clients, SPI with `driver/spi_master.h`, displays with `esp_lcd`, files with `esp_vfs.h`, pulse counters, `gptimer`, the DAC, touch pins, and Bluetooth with `esp_bt.h`. The editor says so, and names the library that does the same in an Arduino sketch.

## On a real board

Arduino IDE cannot build a program with `app_main()`. Install ESP-IDF, save the files of the project into a folder and type `idf.py build flash monitor` there. `led_strip.h` is a component of its own: `idf.py add-dependency "espressif/led_strip"`.
