import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { ERRORS, refuse } from './help.ts';

/** iot_servo.h: the component espressif/servo, which turns servos with the PWM of driver/ledc.h. */

const LINES: Record<string, readonly [line: number, text: string, tr: string, en: string]> = {
  freq: [155, 'Servo pwm frequency out the range', '.freq 50 ile 400 arası olmalı. Servolar 50 ile çalışır.', '.freq has to be 50 to 400. Servos work with 50.'],
  angle: [209, 'Angle out of servo range', '.max_angle değerinden büyük bir açı yazılmış.', 'The angle is larger than .max_angle.'],
  below: [208, "Angle can't to be negative", 'Açı 0 ya da daha büyük olmalı.', 'The angle has to be 0 or more.'],
  used: [161, 'LEDC channel is already used by servo', 'Her servo kendi LEDC kanalını ister: .channel için başka bir sayı yaz.', 'Each servo needs an LEDC channel of its own: write another number for .channel.'],
  setup: [194, 'ledc channel configuration failed', '', ''],
  handle: [207, 'Servo handle is invalid', '', ''],
};
const PLACE: Record<string, string> = { freq: 'iot_servo_new', used: 'iot_servo_new', setup: 'iot_servo_new' };

export const SERVO: Library = {
  functions: {
    'int servo_refuse_(text what, int code)': (m: Machine, what: string, code: number) => {
      const [line, text, tr, en] = LINES[what]!;
      return refuse(m, 'servo', `${PLACE[what] ?? 'iot_servo_write_angle'}(${line})`, text, code, tr, en);
    },
  },
  // Version 1 has a handle for each servo. Version 0.1 before it had up to 8 servos in one config.
  code: `struct servo_channel_t { int servo_pin[8]; int ch[8]; };
struct servo_config_t { uint16_t max_angle; uint16_t min_width_us; uint16_t max_width_us; uint32_t freq; ledc_mode_t speed_mode; ledc_timer_t timer_number; ledc_channel_t channel; gpio_num_t gpio_num; servo_channel_t channels; uint8_t channel_number; };
struct servo_t { servo_config_t config; uint32_t full; }; typedef servo_t *servo_handle_t;
static bool servo_used_[2][8]; static servo_t servo_old_[2];
static uint32_t servo_duty_(const servo_config_t *c, uint32_t full, float angle, float half) { float us = angle / c->max_angle * (c->max_width_us - c->min_width_us) + c->min_width_us; return (uint32_t)((float)full * us * c->freq / 1000000.0f + half); }
static float servo_angle_(const servo_config_t *c, uint32_t full, uint32_t duty) { float us = (float)duty * 1000000.0f / full / c->freq - c->min_width_us; return us < 0 ? 0 : us * c->max_angle / (c->max_width_us - c->min_width_us); }
static esp_err_t servo_pin_(const servo_config_t *c, int mode, int channel, int pin, uint32_t duty) { ledc_channel_config_t cfg = { .gpio_num = pin, .speed_mode = mode, .channel = channel, .timer_sel = c->timer_number, .duty = duty }; return ledc_channel_config(&cfg); }
esp_err_t iot_servo_new(const servo_config_t *config, servo_handle_t *to) {
  if (config->freq < 50 || config->freq > 400) return servo_refuse_("freq", ${ERRORS.ESP_ERR_INVALID_ARG});
  *to = NULL;
  if (servo_used_[config->speed_mode][config->channel]) return servo_refuse_("used", ${ERRORS.ESP_ERR_INVALID_STATE});
  servo_handle_t servo = (servo_handle_t)malloc(sizeof(servo_t));
  servo->config = *config;
  servo->full = 2047;
  ledc_timer_config_t timer = { .speed_mode = config->speed_mode, .duty_resolution = LEDC_TIMER_11_BIT, .timer_num = config->timer_number, .freq_hz = config->freq, .clk_cfg = LEDC_AUTO_CLK };
  if (ledc_timer_config(&timer) != ESP_OK || servo_pin_(config, config->speed_mode, config->channel, config->gpio_num, servo_duty_(config, 2047, 0, 0.5f)) != ESP_OK) return servo_refuse_("setup", ${ERRORS.ESP_FAIL});
  servo_used_[config->speed_mode][config->channel] = true;
  *to = servo;
  return ESP_OK;
}
esp_err_t iot_servo_del(servo_handle_t servo) { if (!servo) return servo_refuse_("handle", ${ERRORS.ESP_ERR_INVALID_ARG}); ledc_stop(servo->config.speed_mode, servo->config.channel, 0); servo_used_[servo->config.speed_mode][servo->config.channel] = false; free(servo); return ESP_OK; }
static esp_err_t servo_to_(const servo_config_t *c, uint32_t full, int mode, int channel, float angle, float half) { if (angle < 0) return servo_refuse_("below", ${ERRORS.ESP_ERR_INVALID_ARG}); ledc_set_duty(mode, channel, servo_duty_(c, full, angle, half)); return ledc_update_duty(mode, channel); }
esp_err_t iot_servo_write_angle(servo_handle_t servo, float angle) { if (!servo) return servo_refuse_("handle", ${ERRORS.ESP_ERR_INVALID_ARG}); if (angle > servo->config.max_angle) return servo_refuse_("angle", ${ERRORS.ESP_ERR_INVALID_ARG}); return servo_to_(&servo->config, 2047, servo->config.speed_mode, servo->config.channel, angle, 0.5f); }
esp_err_t iot_servo_read_angle(servo_handle_t servo, float *angle) { if (!servo) return servo_refuse_("handle", ${ERRORS.ESP_ERR_INVALID_ARG}); *angle = servo_angle_(&servo->config, 2047, ledc_get_duty(servo->config.speed_mode, servo->config.channel)); return ESP_OK; }
esp_err_t iot_servo_init(int mode, const servo_config_t *config) {
  if (config->freq < 50 || config->freq > 400) return servo_refuse_("freq", ${ERRORS.ESP_ERR_INVALID_ARG});
  servo_old_[mode].config = *config;
  ledc_timer_config_t timer = { .speed_mode = mode, .duty_resolution = LEDC_TIMER_10_BIT, .timer_num = config->timer_number, .freq_hz = config->freq, .clk_cfg = LEDC_AUTO_CLK };
  esp_err_t ret = ledc_timer_config(&timer);
  for (int i = 0; i < config->channel_number && ret == ESP_OK; i++) ret = servo_pin_(config, mode, config->channels.ch[i], config->channels.servo_pin[i], servo_duty_(config, 1023, 0, 0));
  return ret;
}
esp_err_t iot_servo_deinit(int mode) { servo_config_t *c = &servo_old_[mode].config; for (int i = 0; i < c->channel_number; i++) ledc_stop(mode, c->channels.ch[i], 0); return ESP_OK; }
esp_err_t iot_servo_write_angle(int mode, uint8_t channel, float angle) { return servo_to_(&servo_old_[mode].config, 1023, mode, channel, angle, 0); }
esp_err_t iot_servo_read_angle(int mode, uint8_t channel, float *angle) { *angle = servo_angle_(&servo_old_[mode].config, 1023, ledc_get_duty(mode, channel)); return ESP_OK; }`,
  needs: ['esp_err.h', 'driver/gpio.h', 'driver/ledc.h'],
};
