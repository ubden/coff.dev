import { expect, test } from 'vitest';
import { Trial } from './show.ts';

const ESP32 = 'espressif/esp32-devkitc-v4';
const S3 = 'espressif/esp32-s3-devkitc-1';
const POWER = ['u:3V3 d:VCC', 'u:GND1 d:GND'];
const IDF = '#include <stdio.h>\n#include "freertos/FreeRTOS.h"\n#include "freertos/task.h"\n#include "esp_err.h"\n#include "esp_log.h"\n';

/** Part of the time at which a pin is 1, as the board drives it. */
const share = (t: Trial, pin: string): number | undefined => {
  const hand = t.board.hands.get(pin);
  return typeof hand === 'object' && 'duty' in hand ? hand.duty : hand === 'high' ? 1 : hand === 'low' ? 0 : undefined;
};

test('ledc: a timer and a channel, a new duty after the update, and a fade that the chip does alone', () => {
  const t = new Trial({ u: ESP32, l: 'generic/led-5mm', r: 'generic/resistor' }, ['u:GPIO5 r:1', 'r:2 l:A', 'l:K u:GND1'], `${IDF}
#include "driver/ledc.h"

#define LEDC_TIMER              LEDC_TIMER_0
#define LEDC_MODE               LEDC_LOW_SPEED_MODE
#define LEDC_OUTPUT_IO          (5) // Define the output GPIO
#define LEDC_CHANNEL            LEDC_CHANNEL_0
#define LEDC_DUTY_RES           LEDC_TIMER_13_BIT // Set duty resolution to 13 bits
#define LEDC_DUTY               (4096)
#define LEDC_FREQUENCY          (4000)

static volatile int ended;
static bool on_end(const ledc_cb_param_t *param, void *arg) { if (param->event == LEDC_FADE_END_EVT) ended = param->duty; return false; }

static void example_ledc_init(void)
{
    // Prepare and then apply the LEDC PWM timer configuration
    ledc_timer_config_t ledc_timer = {
        .speed_mode       = LEDC_MODE,
        .duty_resolution  = LEDC_DUTY_RES,
        .timer_num        = LEDC_TIMER,
        .freq_hz          = LEDC_FREQUENCY,
        .clk_cfg          = LEDC_AUTO_CLK
    };
    ESP_ERROR_CHECK(ledc_timer_config(&ledc_timer));
    ledc_channel_config_t ledc_channel = {
        .speed_mode     = LEDC_MODE,
        .channel        = LEDC_CHANNEL,
        .timer_sel      = LEDC_TIMER,
        .intr_type      = LEDC_INTR_DISABLE,
        .gpio_num       = LEDC_OUTPUT_IO,
        .duty           = 0, // Set duty to 0%
        .hpoint         = 0
    };
    ESP_ERROR_CHECK(ledc_channel_config(&ledc_channel));
}

void app_main(void)
{
    example_ledc_init();
    ESP_ERROR_CHECK(ledc_set_duty(LEDC_MODE, LEDC_CHANNEL, LEDC_DUTY));
    vTaskDelay(pdMS_TO_TICKS(100));
    ESP_ERROR_CHECK(ledc_update_duty(LEDC_MODE, LEDC_CHANNEL));
    printf("%lu Hz, %lu\\n", ledc_get_freq(LEDC_MODE, LEDC_TIMER), ledc_get_duty(LEDC_MODE, LEDC_CHANNEL));
    vTaskDelay(pdMS_TO_TICKS(100));
    ledc_fade_func_install(0);
    ledc_cbs_t callbacks = { .fade_cb = on_end };
    ledc_cb_register(LEDC_MODE, LEDC_CHANNEL, &callbacks, NULL);
    ledc_set_fade_with_time(LEDC_MODE, LEDC_CHANNEL, 0, 200);
    ledc_fade_start(LEDC_MODE, LEDC_CHANNEL, LEDC_FADE_WAIT_DONE);
    printf("dark after %lld ms\\n", esp_timer_get_time() / 1000);
    ledc_set_fade_time_and_start(LEDC_MODE, LEDC_CHANNEL, 8191, 100, LEDC_FADE_NO_WAIT);
    printf("goes on\\n");
    vTaskDelay(pdMS_TO_TICKS(150));
    printf("ended at %d\\n", ended);
}
`);
  t.run(0.05);
  expect(share(t, 'GPIO5')).toBe(0);
  t.run(0.1);
  expect(share(t, 'GPIO5')).toBe(0.5);
  expect(t.board.hands.get('GPIO5')).toMatchObject({ hertz: 4000 });
  t.run(0.15);
  expect(share(t, 'GPIO5')).toBeGreaterThan(0.2);
  expect(share(t, 'GPIO5')).toBeLessThan(0.3);
  t.run(0.6);
  expect(t.text).toMatch(/^4000 Hz, 4096\ndark after 40\d ms\ngoes on\nended at 8191$/);
  expect(t.notes).toEqual([]);
});

test('ledc says what is missing', () => {
  const says = (body: string, board = S3): string => {
    const t = new Trial({ u: board }, [], `${IDF}#include "driver/ledc.h"\nvoid app_main(void) { ${body} }`);
    t.rig.run(0.05);
    return t.board.problem?.text.en ?? t.notes.join('\n');
  };
  expect(says('ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_2, 100);')).toBe('The PWM channel 2 is not set up yet: ledc_channel_config(…) has to come first.');
  expect(says('ledc_timer_config_t c = { .speed_mode = LEDC_HIGH_SPEED_MODE, .duty_resolution = LEDC_TIMER_8_BIT, .freq_hz = 1000 }; ledc_timer_config(&c);')).toBe('Only the first ESP32 has LEDC_HIGH_SPEED_MODE. Write LEDC_LOW_SPEED_MODE for this board.');
  expect(says('ledc_timer_config_t c = { .speed_mode = LEDC_LOW_SPEED_MODE, .duty_resolution = LEDC_TIMER_13_BIT, .freq_hz = 40000 }; printf("%s\\n", esp_err_to_name(ledc_timer_config(&c)));')).toContain('Take 10 bits at most');
});

const KNOB = ['u:3V3 p:3', 'u:GND1 p:1', 'u:GPIO34 p:2'];
test('adc_oneshot with a scheme for millivolts, as the example oneshot_read has it', () => {
  const t = new Trial({ u: ESP32, p: 'generic/potentiometer' }, KNOB, `${IDF}
#include "esp_adc/adc_oneshot.h"
#include "esp_adc/adc_cali.h"
#include "esp_adc/adc_cali_scheme.h"
const static char *TAG = "EXAMPLE";
#if CONFIG_IDF_TARGET_ESP32
#define EXAMPLE_ADC1_CHAN0          ADC_CHANNEL_6
#else
#define EXAMPLE_ADC1_CHAN0          ADC_CHANNEL_2
#endif
#define EXAMPLE_ADC_ATTEN           ADC_ATTEN_DB_12
static int adc_raw[2][10];
static int voltage[2][10];

static bool example_adc_calibration_init(adc_unit_t unit, adc_channel_t channel, adc_atten_t atten, adc_cali_handle_t *out_handle)
{
    adc_cali_handle_t handle = NULL;
    esp_err_t ret = ESP_FAIL;
    bool calibrated = false;
#if ADC_CALI_SCHEME_CURVE_FITTING_SUPPORTED
    if (!calibrated) {
        adc_cali_curve_fitting_config_t cali_config = { .unit_id = unit, .chan = channel, .atten = atten, .bitwidth = ADC_BITWIDTH_DEFAULT, };
        ret = adc_cali_create_scheme_curve_fitting(&cali_config, &handle);
        if (ret == ESP_OK) { calibrated = true; }
    }
#endif
#if ADC_CALI_SCHEME_LINE_FITTING_SUPPORTED
    if (!calibrated) {
        ESP_LOGI(TAG, "calibration scheme version is %s", "Line Fitting");
        adc_cali_line_fitting_config_t cali_config = { .unit_id = unit, .atten = atten, .bitwidth = ADC_BITWIDTH_DEFAULT, };
        ret = adc_cali_create_scheme_line_fitting(&cali_config, &handle);
        if (ret == ESP_OK) { calibrated = true; }
    }
#endif
    *out_handle = handle;
    return calibrated;
}

void app_main(void)
{
    adc_oneshot_unit_handle_t adc1_handle;
    adc_oneshot_unit_init_cfg_t init_config1 = { .unit_id = ADC_UNIT_1, };
    ESP_ERROR_CHECK(adc_oneshot_new_unit(&init_config1, &adc1_handle));
    adc_oneshot_chan_cfg_t config = { .atten = EXAMPLE_ADC_ATTEN, .bitwidth = ADC_BITWIDTH_DEFAULT, };
    ESP_ERROR_CHECK(adc_oneshot_config_channel(adc1_handle, EXAMPLE_ADC1_CHAN0, &config));
    adc_cali_handle_t adc1_cali_chan0_handle = NULL;
    bool do_calibration1_chan0 = example_adc_calibration_init(ADC_UNIT_1, EXAMPLE_ADC1_CHAN0, EXAMPLE_ADC_ATTEN, &adc1_cali_chan0_handle);
    while (1) {
        ESP_ERROR_CHECK(adc_oneshot_read(adc1_handle, EXAMPLE_ADC1_CHAN0, &adc_raw[0][0]));
        ESP_LOGI(TAG, "ADC%d Channel[%d] Raw Data: %d", ADC_UNIT_1 + 1, EXAMPLE_ADC1_CHAN0, adc_raw[0][0]);
        if (do_calibration1_chan0) {
            ESP_ERROR_CHECK(adc_cali_raw_to_voltage(adc1_cali_chan0_handle, adc_raw[0][0], &voltage[0][0]));
            ESP_LOGI(TAG, "ADC%d Channel[%d] Cali Voltage: %d mV", ADC_UNIT_1 + 1, EXAMPLE_ADC1_CHAN0, voltage[0][0]);
        }
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}
`);
  t.hold('p', { turned: 0.5 }).run(0.5);
  const [, raw, mv] = t.text.split('\n').map((l) => Number(/(\d+)( mV)?$/.exec(l)?.[1]));
  expect(raw).toBeGreaterThan(1900);
  expect(raw).toBeLessThan(2200);
  expect(mv).toBeGreaterThan(1550);
  expect(mv).toBeLessThan(1750);
  expect(t.notes).toEqual([]);
});

test('the older adc1_get_raw works in a sketch too', () => {
  const t = new Trial({ u: ESP32, p: 'generic/potentiometer' }, KNOB, `
#include "driver/adc.h"
#include "esp_adc_cal.h"
esp_adc_cal_characteristics_t chars;
void setup() {
  Serial.begin(115200);
  adc1_config_width(ADC_WIDTH_BIT_12);
  adc1_config_channel_atten(ADC1_CHANNEL_6, ADC_ATTEN_DB_11);
  esp_adc_cal_characterize(ADC_UNIT_1, ADC_ATTEN_DB_11, ADC_WIDTH_BIT_12, 1100, &chars);
  int raw = adc1_get_raw(ADC1_CHANNEL_6);
  uint32_t mv = esp_adc_cal_raw_to_voltage(raw, &chars);
  Serial.printf("%d %u\\n", raw, mv);
}
void loop() {}`);
  t.hold('p', { turned: 0.25 }).run(0.1);
  const [raw, mv] = t.text.split(' ').map(Number) as [number, number];
  expect(raw).toBeGreaterThan(900);
  expect(raw).toBeLessThan(1150);
  expect(mv / raw).toBeCloseTo(3300 / 4096, 1);
});

test('uart with a queue of events: what the computer writes comes back', () => {
  const t = new Trial({ u: ESP32 }, [], `${IDF}
#include <string.h>
#include "freertos/queue.h"
#include "driver/uart.h"
static const char *TAG = "uart_events";
#define EX_UART_NUM UART_NUM_0
#define BUF_SIZE (1024)
#define RD_BUF_SIZE (BUF_SIZE)
static QueueHandle_t uart0_queue;

static void uart_event_task(void *pvParameters)
{
    uart_event_t event;
    uint8_t* dtmp = (uint8_t*) malloc(RD_BUF_SIZE);
    for (;;) {
        if (xQueueReceive(uart0_queue, (void *)&event, (TickType_t)portMAX_DELAY)) {
            bzero(dtmp, RD_BUF_SIZE);
            switch (event.type) {
            case UART_DATA:
                ESP_LOGI(TAG, "[UART DATA]: %d", event.size);
                uart_read_bytes(EX_UART_NUM, dtmp, event.size, portMAX_DELAY);
                uart_write_bytes(EX_UART_NUM, (const char*) dtmp, event.size);
                break;
            case UART_FIFO_OVF:
                uart_flush_input(EX_UART_NUM);
                xQueueReset(uart0_queue);
                break;
            default:
                ESP_LOGI(TAG, "uart event type: %d", event.type);
                break;
            }
        }
    }
    free(dtmp);
    dtmp = NULL;
    vTaskDelete(NULL);
}

void app_main(void)
{
    uart_config_t uart_config = {
        .baud_rate = 115200,
        .data_bits = UART_DATA_8_BITS,
        .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };
    uart_driver_install(EX_UART_NUM, BUF_SIZE * 2, BUF_SIZE * 2, 20, &uart0_queue, 0);
    uart_param_config(EX_UART_NUM, &uart_config);
    uart_set_pin(EX_UART_NUM, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE);
    xTaskCreate(uart_event_task, "uart_event_task", 3072, NULL, 12, NULL);
}
`);
  t.run(0.1);
  t.board.send('merhaba', '');
  t.run(0.2);
  expect(t.text).toMatch(/^I \(0\) uart: queue free spaces: 20\r?\nI \(1\d\d\) uart_events: \[UART DATA\]: 7\r?\nmerhaba$/);
});

test('a second uart waits for its bytes, and gives up when the time is over', () => {
  const t = new Trial({ u: ESP32 }, ['u:GPIO17 u:GPIO16'], `${IDF}
#include "driver/uart.h"
void app_main(void) {
  const uart_config_t c = { .baud_rate = 9600, .data_bits = UART_DATA_8_BITS, .parity = UART_PARITY_DISABLE, .stop_bits = UART_STOP_BITS_1, .flow_ctrl = UART_HW_FLOWCTRL_DISABLE };
  ESP_ERROR_CHECK(uart_driver_install(UART_NUM_1, 256, 0, 0, NULL, 0));
  ESP_ERROR_CHECK(uart_param_config(UART_NUM_1, &c));
  ESP_ERROR_CHECK(uart_set_pin(UART_NUM_1, GPIO_NUM_17, GPIO_NUM_16, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE));
  const char *text = "loop\\n";
  uart_write_bytes(UART_NUM_1, text, strlen(text));
  uint8_t data[64];
  int n = uart_read_bytes(UART_NUM_1, data, 5, pdMS_TO_TICKS(100));
  data[n] = 0;
  printf("%d %s", n, (char *)data);
  n = uart_read_bytes(UART_NUM_1, data, 5, pdMS_TO_TICKS(100));
  printf("%d after %d ms\\n", n, (int)(esp_timer_get_time() / 10000) * 10);
}`);
  t.run(0.5);
  expect(t.text).toBe('5 loop\n0 after 100 ms');
});

const MOTION = { u: ESP32, d: 'generic/gy-521' } as const;
const BUS = [...POWER, 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL'];
test('i2c_master: a bus with a device, and what a wrong address gives', () => {
  const t = new Trial(MOTION, BUS, `${IDF}
#include "driver/i2c_master.h"
static const char *TAG = "example";
#define I2C_MASTER_SCL_IO           GPIO_NUM_22
#define I2C_MASTER_SDA_IO           GPIO_NUM_21
#define MPU9250_SENSOR_ADDR         0x68
#define MPU9250_WHO_AM_I_REG_ADDR   0x75
#define MPU9250_PWR_MGMT_1_REG_ADDR 0x6B

static esp_err_t mpu9250_register_read(i2c_master_dev_handle_t dev_handle, uint8_t reg_addr, uint8_t *data, size_t len)
{
    return i2c_master_transmit_receive(dev_handle, &reg_addr, 1, data, len, 1000 / portTICK_PERIOD_MS);
}
static esp_err_t mpu9250_register_write_byte(i2c_master_dev_handle_t dev_handle, uint8_t reg_addr, uint8_t data)
{
    uint8_t write_buf[2] = {reg_addr, data};
    return i2c_master_transmit(dev_handle, write_buf, sizeof(write_buf), 1000 / portTICK_PERIOD_MS);
}
static void i2c_master_init(i2c_master_bus_handle_t *bus_handle, i2c_master_dev_handle_t *dev_handle)
{
    i2c_master_bus_config_t bus_config = {
        .i2c_port = I2C_NUM_0,
        .sda_io_num = I2C_MASTER_SDA_IO,
        .scl_io_num = I2C_MASTER_SCL_IO,
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,
    };
    ESP_ERROR_CHECK(i2c_new_master_bus(&bus_config, bus_handle));
    i2c_device_config_t dev_config = { .dev_addr_length = I2C_ADDR_BIT_LEN_7, .device_address = MPU9250_SENSOR_ADDR, .scl_speed_hz = 400000, };
    ESP_ERROR_CHECK(i2c_master_bus_add_device(*bus_handle, &dev_config, dev_handle));
}
void app_main(void)
{
    uint8_t data[6];
    i2c_master_bus_handle_t bus_handle;
    i2c_master_dev_handle_t dev_handle;
    i2c_master_init(&bus_handle, &dev_handle);
    ESP_LOGI(TAG, "I2C initialized successfully");
    ESP_ERROR_CHECK(mpu9250_register_read(dev_handle, MPU9250_WHO_AM_I_REG_ADDR, data, 1));
    ESP_LOGI(TAG, "WHO_AM_I = %X", data[0]);
    ESP_ERROR_CHECK(mpu9250_register_write_byte(dev_handle, MPU9250_PWR_MGMT_1_REG_ADDR, 0));
    vTaskDelay(pdMS_TO_TICKS(50));
    mpu9250_register_read(dev_handle, 0x3B, data, 6);
    int16_t z = (data[4] << 8) | data[5];
    printf("z %.1f g\\n", z / 16384.0);
    printf("%s %s\\n", esp_err_to_name(i2c_master_probe(bus_handle, 0x68, 50)), esp_err_to_name(i2c_master_probe(bus_handle, 0x42, 50)));
    i2c_device_config_t other = { .device_address = 0x42, .scl_speed_hz = 100000 };
    i2c_master_dev_handle_t nobody;
    i2c_master_bus_add_device(bus_handle, &other, &nobody);
    printf("%s\\n", esp_err_to_name(i2c_master_transmit(nobody, data, 1, 50)));
}
`);
  t.run(0.3);
  expect(t.text.split('\n').map((l) => l.replace(/\(\d+\)/, '(t)'))).toEqual(['I (t) example: I2C initialized successfully', 'I (t) example: WHO_AM_I = 68', 'z 1.0 g', 'ESP_OK ESP_ERR_NOT_FOUND', 'ESP_ERR_INVALID_STATE']);
  expect(t.notes).toEqual([expect.stringContaining('Nobody answers at 0x42')]);
});

test('the older driver/i2c.h with a list of steps', () => {
  const t = new Trial(MOTION, BUS, `${IDF}
#include "driver/i2c.h"
static esp_err_t read_reg(uint8_t reg, uint8_t *to, size_t n) {
  i2c_cmd_handle_t cmd = i2c_cmd_link_create();
  i2c_master_start(cmd);
  i2c_master_write_byte(cmd, (0x68 << 1) | I2C_MASTER_WRITE, true);
  i2c_master_write_byte(cmd, reg, true);
  i2c_master_start(cmd);
  i2c_master_write_byte(cmd, (0x68 << 1) | I2C_MASTER_READ, true);
  if (n > 1) i2c_master_read(cmd, to, n - 1, I2C_MASTER_ACK);
  i2c_master_read_byte(cmd, to + n - 1, I2C_MASTER_NACK);
  i2c_master_stop(cmd);
  esp_err_t ret = i2c_master_cmd_begin(I2C_NUM_0, cmd, pdMS_TO_TICKS(100));
  i2c_cmd_link_delete(cmd);
  return ret;
}
void app_main(void) {
  i2c_config_t conf = { .mode = I2C_MODE_MASTER, .sda_io_num = 21, .scl_io_num = 22, .sda_pullup_en = GPIO_PULLUP_ENABLE, .scl_pullup_en = GPIO_PULLUP_ENABLE, .master.clk_speed = 400000, };
  ESP_ERROR_CHECK(i2c_param_config(I2C_NUM_0, &conf));
  ESP_ERROR_CHECK(i2c_driver_install(I2C_NUM_0, conf.mode, 0, 0, 0));
  uint8_t who = 0;
  esp_err_t err = read_reg(0x75, &who, 1);
  printf("%s 0x%02x\\n", esp_err_to_name(err), who);
  uint8_t wake[] = { 0x6B, 0 }, reg = 0x3B, all[14];
  ESP_ERROR_CHECK(i2c_master_write_to_device(I2C_NUM_0, 0x68, wake, 2, pdMS_TO_TICKS(100)));
  vTaskDelay(5);
  ESP_ERROR_CHECK(i2c_master_write_read_device(I2C_NUM_0, 0x68, &reg, 1, all, 14, pdMS_TO_TICKS(100)));
  printf("%.1f\\n", (int16_t)((all[4] << 8) | all[5]) / 16384.0);
  printf("%s\\n", esp_err_to_name(i2c_master_write_to_device(I2C_NUM_0, 0x10, wake, 2, 10)));
}`);
  t.run(0.3);
  expect(t.text).toBe('ESP_OK 0x68\n1.0\nESP_FAIL');
});

test('nvs keeps a number and a text when the board starts again', () => {
  const t = new Trial({ u: ESP32 }, [], `${IDF}
#include "nvs_flash.h"
#include "nvs.h"
void app_main(void)
{
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(err);
    nvs_handle_t my_handle;
    err = nvs_open("storage", NVS_READWRITE, &my_handle);
    int32_t restart_counter = 0; // value will default to 0, if not set yet in NVS
    err = nvs_get_i32(my_handle, "restart_counter", &restart_counter);
    switch (err) {
        case ESP_OK: printf("Restart counter = %" PRIu32 "\\n", restart_counter); break;
        case ESP_ERR_NVS_NOT_FOUND: printf("The value is not initialized yet!\\n"); break;
        default: printf("Error (%s) reading!\\n", esp_err_to_name(err));
    }
    restart_counter++;
    err = nvs_set_i32(my_handle, "restart_counter", restart_counter);
    size_t size = 0;
    if (nvs_get_str(my_handle, "name", NULL, &size) == ESP_OK) {
      char *name = malloc(size);
      nvs_get_str(my_handle, "name", name, &size);
      printf("%s %d\\n", name, (int)size);
      free(name);
    } else nvs_set_str(my_handle, "name", "coff");
    err = nvs_commit(my_handle);
    nvs_close(my_handle);
}
`);
  t.run(0.1);
  expect(t.text).toBe('The value is not initialized yet!');
  t.board.reset();
  t.run(0.1);
  expect(t.text).toContain('Restart counter = 1\ncoff 5');
  const early = new Trial({ u: ESP32 }, [], `#include "nvs.h"\n#include "esp_err.h"\n#include <stdio.h>\nvoid app_main(void) { nvs_handle_t h; printf("%s\\n", esp_err_to_name(nvs_open("a", NVS_READWRITE, &h))); }`);
  early.run(0.1);
  expect(early.text).toBe('ESP_ERR_NVS_NOT_INITIALIZED');
  expect(early.notes).toEqual(['nvs_open did not work, because nvs_flash_init(); has to come first.']);
});

test('led_strip gives each light its color', () => {
  const t = new Trial({ u: ESP32, d: 'adafruit/neopixel-stick-8' }, ['u:5V d:5V', 'u:GND1 d:GND', 'u:GPIO18 d:DIN'], `${IDF}
#include "led_strip.h"
#define LED_STRIP_RMT_RES_HZ  (10 * 1000 * 1000)
void app_main(void)
{
    led_strip_config_t strip_config = {
        .strip_gpio_num = 18,
        .max_leds = 8,
        .led_model = LED_MODEL_WS2812,
        .color_component_format = LED_STRIP_COLOR_COMPONENT_FMT_GRB,
        .flags = { .invert_out = false, }
    };
    led_strip_rmt_config_t rmt_config = { .clk_src = RMT_CLK_SRC_DEFAULT, .resolution_hz = LED_STRIP_RMT_RES_HZ, .mem_block_symbols = 64, .flags = { .with_dma = false, } };
    led_strip_handle_t led_strip;
    ESP_ERROR_CHECK(led_strip_new_rmt_device(&strip_config, &rmt_config, &led_strip));
    ESP_ERROR_CHECK(led_strip_set_pixel(led_strip, 0, 255, 0, 0));
    led_strip_set_pixel(led_strip, 1, 0, 255, 0);
    led_strip_set_pixel_hsv(led_strip, 2, 240, 255, 255);
    ESP_ERROR_CHECK(led_strip_refresh(led_strip));
    vTaskDelay(10);
    led_strip_clear(led_strip);
    printf("%s\\n", esp_err_to_name(led_strip_set_pixel(led_strip, 8, 1, 1, 1)));
}
`);
  const colors = (): string[] => [0, 1, 2, 3].map((n) => (t.rig.wiring.device('d')?.light(String(n))?.color ?? 0).toString(16).padStart(6, '0'));
  t.run(0.05);
  expect(colors()).toEqual(['ff0000', '00ff00', '0000ff', '000000']);
  t.run(0.1);
  expect(colors()).toEqual(['000000', '000000', '000000', '000000']);
  expect(t.text).toBe('ESP_ERR_INVALID_ARG');
});
