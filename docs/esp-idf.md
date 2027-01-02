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

Above the program of a board with an ESP32 you choose "ESP-IDF" in place of "Arduino", and a first program is there. The same one waits under "Blocks" as "Start with ESP-IDF". You can also just paste a program: there is nothing to switch. A program with `app_main()` and without `setup()` is read as one for ESP-IDF, and three things change:

- The names of Arduino are away. Write `digitalWrite` and the editor says which function of ESP-IDF does the same.
- The clock of FreeRTOS ticks 100 times a second, not 1,000 times. `vTaskDelay(5)` therefore takes 50 ms. `CONFIG_FREERTOS_HZ` changes that.
- `app_main()` is a task called `main` with a stack of 3,584 bytes. It may end, and the other tasks go on.

Two examples show the way: "A lamp that remembers, in ESP-IDF" and "ESP-IDF: turn the knob, fill the bar". Two more use WiFi: "ESP-IDF: is the cellar light on?" asks another board, and "ESP-IDF: who has my book?" has a page and a file. "ESP-IDF: an arm that clicks along" lets the chip count a rotary encoder and drive a servo, and "ESP-IDF: two minutes for your teeth" draws on a round display with `esp_lcd`.

While you write, the editor offers the fields of the configuration structs with fitting values, and names the part on the desk beside each pin. `@` lists the parts on the board and writes the functions that set them up.

## A project with folders

The program of a board can have files and folders. Those of ESP-IDF keep their places:

| File | What Coff.dev does with it |
|---|---|
| `main/*.c`, `main/*.cpp` | belong to the program |
| `components/<name>/*.c`, `components/<name>/include/*.h` | the same, and their headers are found from everywhere |
| `main/Kconfig.projbuild` | the defaults of its settings count: choices, conditions such as `default 8 if IDF_TARGET_ESP32C3`, `depends on` and `select` |
| `sdkconfig.defaults`, `sdkconfig` | settings that you chose: `CONFIG_BLINK_GPIO=5`. The settings of the kit itself are there with the values of a fresh project for the chip on the desk, and those that change what a program does count here too, for example the speed of the chip, the log level or the watchdog |
| `partitions.csv` | how the flash is shared out, when the settings say `CONFIG_PARTITION_TABLE_CUSTOM=y`. Without it there is no room for files, as on a real board |
| `CMakeLists.txt` | the files behind `EMBED_FILES` and `EMBED_TXTFILES` go into the program, which finds them with `asm("_binary_page_html_start")`. The rest is not read |
| `main/idf_component.yml` | stays in the project and is not read |

## What is there

| Headers | What for |
|---|---|
| `driver/gpio.h` | pins, pull resistors, interrupts with `gpio_install_isr_service` |
| `driver/ledc.h` | PWM: timers, channels, fades with a function at their end |
| `esp_adc/adc_oneshot.h`, `esp_adc/adc_cali.h` | analog inputs and their millivolts. Also `driver/adc.h` and `esp_adc_cal.h` from earlier versions |
| `driver/uart.h`, `driver/uart_vfs.h`, `driver/uart_wakeup.h` | serial lines with a queue of events, also for a pattern such as `+++`, and a text that ends a light sleep |
| `driver/i2c_master.h`, `driver/i2c.h` | I2C, the new way and the old one with lists of steps |
| `driver/i2s_std.h`, `driver/i2s_pdm.h`, `driver/i2s.h` | digital sound. An input on the pin of the output hears what goes out |
| `driver/spi_master.h`, `driver/spi_common.h` | SPI: buses, devices, transactions that wait or queue up, functions before and after them, command and address bits, half duplex |
| `esp_lcd_panel_io.h`, `esp_lcd_panel_ops.h`, `esp_lcd_panel_vendor.h`, `esp_lcd_panel_st7789.h`, `esp_lcd_panel_ssd1306.h` | displays over SPI and I2C. The components `esp_lcd_ili9341.h`, `esp_lcd_gc9a01.h` and `esp_lcd_sh1107.h` as well |
| `driver/gptimer.h` | timers with an alarm |
| `driver/pulse_cnt.h` | counts pulses and the steps of a rotary encoder, with a filter and watch points |
| `driver/mcpwm_prelude.h` | PWM for motors and servos: dead time, brakes, and capture for an HC-SR04 |
| `driver/rmt_tx.h`, `driver/rmt_rx.h`, `driver/rmt_encoder.h` | exact pulses: WS2812 lights, infrared, encoders of your own |
| `driver/dac_oneshot.h`, `driver/dac_cosine.h`, `driver/dac_continuous.h`, `driver/sdm.h` | analog outputs, and sigma-delta for a chip without them |
| `driver/touch_sens.h`, `driver/touch_pad.h` | touch pins |
| `esp_adc/adc_continuous.h` | thousands of samples a second |
| `driver/temperature_sensor.h` | the heat inside of the chip |
| `driver/rtc_io.h`, `driver/dedic_gpio.h` | pins during deep sleep, and several pins in one step (with an interrupt on the ESP32-S2, the only chip that has one) |
| `iot_button.h`, `button_gpio.h`, `iot_knob.h`, `iot_servo.h` | the components for buttons, encoders and servos |
| `driver/timer.h`, `driver/pcnt.h`, `driver/mcpwm.h`, `driver/rmt.h`, `driver/dac.h` | the older drivers that version 5.5 still has. An old and a new driver of the same part stop the program together, as on a real board |
| `nvs_flash.h`, `nvs.h` | values that stay when the power is gone |
| `led_strip.h` | strips and rings of WS2812 and SK6812 lights |
| `onewire_bus.h`, `ds18b20.h` | the components for the temperature sensor DS18B20, several of them on one wire |
| `esp_timer.h`, `esp_log.h`, `esp_check.h`, `esp_err.h` | timers, log lines with levels, checks |
| `esp_sleep.h`, `esp_system.h`, `esp_mac.h`, `esp_random.h` and more | deep and light sleep with every way to wake up that the chip has, why the board started, number of the board |
| `esp_task_wdt.h` | the watchdog. It is on from the beginning, as in a fresh project, and complains when a task never rests |
| `esp_pm.h` | power management, with `CONFIG_PM_ENABLE=y` |
| `freertos/…` | tasks, queues, semaphores, event groups, timers, stream and message buffers, parts that nobody may interrupt. With their settings also `vTaskList` and `vTaskGetRunTimeStats` |
| `esp_now.h`, `esp_http_server.h`, `esp_camera.h` | radio between boards, web server, camera |
| `esp_wifi.h`, `esp_event.h`, `esp_netif.h` | WiFi: join a network, make one, look around, and the events of it all in their real order. Also `protocol_examples_common.h` with `example_connect()`: it joins the network that `CONFIG_EXAMPLE_WIFI_SSID` and `CONFIG_EXAMPLE_WIFI_PASSWORD` name |
| `lwip/sockets.h`, `lwip/netdb.h`, `ping/ping_sock.h` | sockets with TCP and UDP, names of computers, ping |
| `esp_http_client.h`, `esp_tls.h`, `esp_crt_bundle.h` | pages and data from the internet, also over https |
| `mqtt_client.h` | messages over MQTT, version 3.1.1 |
| `esp_netif_sntp.h`, `esp_sntp.h`, `time.h` | the time from the internet, and time zones with `setenv("TZ", …)` |
| `mdns.h` | a name for the board: `myboard.local` |
| `cJSON.h` | JSON, to read and to write |
| `mbedtls/base64.h`, `mbedtls/sha256.h`, `mbedtls/md5.h`, `mbedtls/md.h`, `esp_rom_crc.h` | checksums and Base64 |
| `esp_littlefs.h`, `esp_spiffs.h`, `esp_vfs_fat.h` | files in the flash of the board |
| `esp_partition.h` | the parts of the flash, and bytes in a part of your own. They stay over a restart, but are not kept in the project |
| `esp_vfs_fat.h`, `sdmmc_cmd.h`, `driver/sdspi_host.h`, `driver/sdmmc_host.h` | files on a memory card, over SPI or over lines of its own |
| `stdio.h`, `sys/stat.h`, `dirent.h`, `fcntl.h`, `unistd.h` | `fopen`, `fprintf`, `fgets`, `fseek`, `stat`, `unlink`, `rename`, `mkdir`, `opendir`, `open`, `read` |

`printf`, `puts`, `getchar`, `fgets`, `malloc` and the other functions of C are there as well, and so are `assert.h`, `stdarg.h`, `stdatomic.h` and `strings.h`. A function of your own may take any number of values with `...`. A struct may end in a list without a length, `uint8_t data[];`, that fills the rest of what `malloc` gave. Until a program installs the driver of the serial line, `getchar()` does not wait and gives `EOF` when nothing was typed, as on a real board. The functions follow version 5.5 of ESP-IDF. Error numbers and their names are the same as on a real board, so `esp_err_to_name()` prints what you would read there.

## Files

A project of ESP-IDF has no room for files until you make some. Add a file `partitions.csv`:

```
nvs,      data, nvs,      0x9000,  0x6000,
phy_init, data, phy,      0xf000,  0x1000,
factory,  app,  factory,  0x10000, 1M,
storage,  data, littlefs, ,        0xF0000,
```

and a file `sdkconfig.defaults` with the line `CONFIG_PARTITION_TABLE_CUSTOM=y`. Without them mounting gives `ESP_ERR_NOT_FOUND`, and Coff.dev says which line is missing. The flash counts as 2 MB, as in a fresh project. `CONFIG_ESPTOOLPY_FLASHSIZE_4MB=y` makes it larger.

- **LittleFS** has real folders and is ready at once. It is a component of its own: `idf.py add-dependency "joltwallet/littlefs"`.
- **SPIFFS** knows no folders, its names have 31 letters at most, and the first time takes about 12 seconds for 1 MB.
- **FAT** is the way computers read, and the one for memory cards. With the usual settings a name has 8 letters, a point and 3 letters, in capital letters. `CONFIG_FATFS_LFN_HEAP=y` allows long ones.

What a program wrote is in the file after `fclose` or `fsync`. Files in the first area of the table are kept in the project and can be seen in the window of the board.

## What is not there

Bluetooth with `esp_bt.h` is not there. The editor says so, and names the library that does the same in an Arduino sketch.

Some parts exist only in some chips. Where there is none, a message names what to take instead: no touch pins on the C3, C6 and H2, no DAC on the S3, C3, C6 and H2, no pulse counter on the C3, no MCPWM on the S2 and C3, and no temperature sensor for programs on the first ESP32.

- **LVGL** (`lvgl.h`, `esp_lvgl_port.h`) is not there. Put your picture into a list and send it with `esp_lcd_panel_draw_bitmap()`, or take `TFT_eSPI.h` in an Arduino sketch.
- **CAN** (`driver/twai.h`) is not there, because no second device on such a bus is in the catalogue.
- The **small processor for deep sleep** (ULP, LP core) does not run. Wake the chip with `esp_sleep_enable_timer_wakeup()` and measure in the main program.
- Displays with parallel lines or MIPI, more than two sound channels on one line (TDM), and buttons of the button component that share an analog pin or stand in a matrix have messages of their own.
- The **extra memory** (PSRAM) is off until you choose it in the options of the board, in the menu "Program". Until then `heap_caps_malloc(…, MALLOC_CAP_SPIRAM)` gives `NULL`. For a real board write `CONFIG_SPIRAM=y` into `sdkconfig.defaults`.

These have a message of their own that says what to take instead: a new program over the air with `esp_ota_ops.h` or `esp_https_ota.h`, smartconfig, WPS and provisioning, networks with a user name, Ethernet, `regex.h`, and listening to the packets of other devices (promiscuous mode). Every board keeps the MAC address that it has. IPv6, MQTT 5 and AES are not there. `esp_vfs_register()` with a file system of your own and the single blocks of a memory card give `ESP_ERR_NOT_SUPPORTED`.

## On a real board

The Arduino IDE cannot build a program with `app_main()`. Install ESP-IDF, then:

1. Save the project as a folder. The folder of the program is a whole project for ESP-IDF: `main/main.c`, `CMakeLists.txt`, and `main/idf_component.yml` with the components that it needs, such as `led_strip.h`. Files of these names that you brought yourself stay as they are.
2. In this folder type `idf.py set-target esp32` with the name of your chip, and `idf.py build`.
3. Type `idf.py flash monitor`. Or open "Load onto the real board" here and choose the folder `build`: it reads `flasher_args.json` and writes the files named there, see [real-board.md](real-board.md).
