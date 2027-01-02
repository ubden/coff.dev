import type { LibraryKind, Row } from './library-list.ts';

/** The drivers of ESP-IDF and the components that projects add to it. They work in Arduino sketches for an ESP32 as well. */
export const IDF_DRIVERS: Partial<Record<LibraryKind, Row[]>> = {
  screen: [
    ['esp_lcd', 'esp_lcd_panel_ops.h esp_lcd_panel_io.h esp_lcd_panel_vendor.h esp_lcd_types.h esp_lcd_panel_commands.h esp_lcd_io_spi.h esp_lcd_io_i2c.h esp_lcd_panel_dev.h esp_lcd_panel_st7789.h esp_lcd_panel_ssd1306.h', "ESP-IDF'nin ekran sürücüsü: ST7789 ve SSD1306", 'The display driver of ESP-IDF: ST7789 and SSD1306', ['esp32']],
    ['esp_lcd_ili9341', 'esp_lcd_ili9341.h', 'esp_lcd için ILI9341 çipli renkli ekran', 'Color displays with the ILI9341 chip for esp_lcd', ['esp32']],
    ['esp_lcd_gc9a01', 'esp_lcd_gc9a01.h', 'esp_lcd için GC9A01 çipli yuvarlak ekran', 'Round displays with the GC9A01 chip for esp_lcd', ['esp32']],
    ['esp_lcd_sh1107', 'esp_lcd_sh1107.h', 'esp_lcd için SH1107 çipli OLED ekran', 'OLED displays with the SH1107 chip for esp_lcd', ['esp32']],
  ],
  measure: [
    ['esp_adc (continuous)', 'esp_adc/adc_continuous.h', 'ESP-IDF ile saniyede binlerce analog ölçüm, program beklemeden', 'Thousands of analog samples a second with ESP-IDF, while the program goes on', ['esp32']],
    ['pulse_cnt', 'driver/pulse_cnt.h hal/pcnt_types.h', 'ESP-IDF ile darbe sayar; encoder okumak için en iyi yol', 'Counts pulses with ESP-IDF; the best way to read an encoder', ['esp32']],
    ['driver/pcnt', 'driver/pcnt.h driver/pcnt_types_legacy.h', 'Darbe sayıcının eski sürücüsü; yeni programda driver/pulse_cnt.h kullan', 'The older driver of the pulse counter; use driver/pulse_cnt.h in a new program', ['esp32']],
    ['temperature_sensor', 'driver/temperature_sensor.h driver/temp_sensor.h', 'Çipin kendi sıcaklığı, odanınki değil', 'The temperature of the chip itself, not of the room', ['esp32']],
  ],
  motor: [
    ['mcpwm', 'driver/mcpwm_prelude.h driver/mcpwm_timer.h driver/mcpwm_oper.h driver/mcpwm_cmpr.h driver/mcpwm_gen.h driver/mcpwm_cap.h driver/mcpwm_fault.h driver/mcpwm_sync.h', 'ESP-IDF ile servo ve motorlar için dalga; bir kenarın zamanını da yakalar', 'Waves for servos and motors with ESP-IDF; it also catches the moment of an edge', ['esp32']],
    ['driver/mcpwm', 'driver/mcpwm.h driver/mcpwm_types_legacy.h', 'MCPWM için eski sürücü; yeni programda driver/mcpwm_prelude.h kullan', 'The older driver for MCPWM; use driver/mcpwm_prelude.h in a new program', ['esp32']],
    ['espressif/servo', 'iot_servo.h', 'ESP-IDF ile servo motoru açı yazarak döndürür', 'Turns a servo with ESP-IDF, by its angle', ['esp32']],
  ],
  input: [
    ['espressif/button', 'iot_button.h button_gpio.h button_types.h', 'ESP-IDF ile düğme: tık, çift tık, uzun basış', 'A button with ESP-IDF: click, double click, long press', ['esp32']],
    ['espressif/knob', 'iot_knob.h', 'ESP-IDF ile encoder: sağa ve sola her adım', 'An encoder with ESP-IDF: each step to the right and to the left', ['esp32']],
    ['touch_sens', 'driver/touch_sens.h', 'ESP-IDF ile dokunma pinleri', 'Touch pins with ESP-IDF', ['esp32']],
    ['driver/touch_pad', 'driver/touch_pad.h driver/touch_sensor.h', 'Dokunma pinleri için eski sürücü; yeni programda driver/touch_sens.h kullan', 'The older driver for touch pins; use driver/touch_sens.h in a new program', ['esp32']],
  ],
  time: [
    ['gptimer', 'driver/gptimer.h', 'ESP-IDF ile mikrosaniyesi şaşmayan zamanlayıcı', 'A timer with ESP-IDF that is exact to the microsecond', ['esp32']],
    ['driver/timer', 'driver/timer.h', 'Zamanlayıcının eski sürücüsü; yeni programda driver/gptimer.h kullan', 'The older driver of the timer; use driver/gptimer.h in a new program', ['esp32']],
  ],
  pins: [
    ['driver/gpio', 'driver/gpio.h', 'ESP-IDF ile pinler: yaz, oku, kesme kur', 'Pins with ESP-IDF: write, read, interrupts', ['esp32']],
    ['driver/ledc', 'driver/ledc.h', 'ESP-IDF ile PWM: LED parlaklığı ve ses', 'PWM with ESP-IDF: how bright an LED is, and tones', ['esp32']],
    ['driver/i2c_master', 'driver/i2c_master.h driver/i2c.h', 'ESP-IDF ile I2C hattındaki sensörler ve ekranlar', 'Sensors and displays on I2C with ESP-IDF', ['esp32']],
    ['driver/spi_master', 'driver/spi_master.h driver/spi_common.h hal/spi_types.h', 'ESP-IDF ile SPI hattındaki çipler', 'Chips on SPI with ESP-IDF', ['esp32']],
    ['driver/uart', 'driver/uart.h', 'ESP-IDF ile seri hatlar', 'Serial lines with ESP-IDF', ['esp32']],
    ['rmt', 'driver/rmt_tx.h driver/rmt_rx.h driver/rmt_encoder.h driver/rmt_common.h driver/rmt_types.h', 'ESP-IDF ile zamanı tam ayarlı darbeler: WS2812 ışıkları, kumanda', 'Pulses with exact times with ESP-IDF: WS2812 lights, remote controls', ['esp32']],
    ['driver/rmt', 'driver/rmt.h', 'RMT için eski sürücü; yeni programda driver/rmt_tx.h ve driver/rmt_rx.h kullan', 'The older driver for RMT; use driver/rmt_tx.h and driver/rmt_rx.h in a new program', ['esp32']],
    ['dac', 'driver/dac_oneshot.h driver/dac_cosine.h driver/dac_continuous.h driver/dac.h', 'ESP-IDF ile gerçek gerilim veren iki pin ve dalgalar', 'Two pins that give a real voltage with ESP-IDF, and waves', ['esp32']],
    ['sdm', 'driver/sdm.h driver/sigmadelta.h', 'ESP-IDF ile çok hızlı darbelerle ara gerilim', 'Voltages in between with very fast pulses, with ESP-IDF', ['esp32']],
    ['i2s_std', 'driver/i2s_std.h driver/i2s_pdm.h driver/i2s_common.h', 'ESP-IDF ile sayısal ses: yükselteç ve mikrofon', 'Digital sound with ESP-IDF: amplifiers and microphones', ['esp32']],
    ['dedic_gpio', 'driver/dedic_gpio.h', 'ESP-IDF ile birkaç pini aynı anda yazar', 'Writes several pins at the same moment with ESP-IDF', ['esp32']],
  ],
  core: [['ringbuf', 'freertos/ringbuf.h', 'Görevler arasında her boyda veri taşıyan halka bellek', 'A ring of memory that carries data of any size between tasks', ['esp32']]],
};
