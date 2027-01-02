/** What driver/touch_sens.h and driver/touch_pad.h write out in place. The first ESP32 has another kind of hardware than the S2 and the S3, and so other numbers. */
export function touchMacros(model: string): Record<string, string> {
  const kind = model === 'esp32' ? 1 : model === 'esp32-s2' || model === 'esp32-s3' ? 2 : 0;
  if (!kind) return {};
  return {
    TOUCH_SAMPLE_CFG_NUM: '1',
    TOUCH_MIN_CHAN_ID: kind === 1 ? '0' : '1',
    TOUCH_MAX_CHAN_ID: kind === 1 ? '9' : '14',
    TOUCH_TOTAL_CHAN_NUM: kind === 1 ? '10' : '14',
    TOUCH_PAD_MAX: kind === 1 ? '10' : '15',
    TOUCH_PAD_BIT_MASK_ALL: kind === 1 ? '0x3ff' : '0x7fff',
    TOUCH_PAD_BIT_MASK_MAX: kind === 1 ? '0x3ff' : '0x7fff',
    TOUCH_PAD_THRESHOLD_MAX: kind === 1 ? '0' : '0x1FFFFF',
    TOUCH_PAD_SLEEP_CYCLE_DEFAULT: kind === 1 ? '0x1000' : '0xf',
    TOUCH_PAD_MEASURE_CYCLE_DEFAULT: kind === 1 ? '0x7fff' : '500',
    SOC_TOUCH_SENSOR_NUM: kind === 1 ? '10' : '15',
    SOC_TOUCH_MIN_CHAN_ID: kind === 1 ? '0' : '1',
    SOC_TOUCH_MAX_CHAN_ID: kind === 1 ? '9' : '14',
    SOC_TOUCH_SAMPLE_CFG_NUM: '1',
    SOC_TOUCH_SUPPORT_SLEEP_WAKEUP: '1',
    'TOUCH_SENSOR_DEFAULT_LSLP_CONFIG()': '{ .slp_wakeup_lvl = TOUCH_LIGHT_SLEEP_WAKEUP }',
    'TOUCH_SENSOR_DEFAULT_DSLP_CONFIG()': '{ .slp_wakeup_lvl = TOUCH_DEEP_SLEEP_WAKEUP }',
    ...(kind === 1
      ? {
          // The same place under both names, as the union of the real struct has it.
          on_sw_active: 'on_active',
          on_sw_inactive: 'on_inactive',
          'TOUCH_SENSOR_DEFAULT_BASIC_CONFIG(count, list)': '{ .power_on_wait_us = 256, .meas_interval_us = 320.0, .intr_trig_mode = TOUCH_INTR_TRIG_ON_BELOW_THRESH, .intr_trig_group = TOUCH_INTR_TRIG_GROUP_BOTH, .sample_cfg_num = count, .sample_cfg = list }',
          'TOUCH_SENSOR_V1_DEFAULT_SAMPLE_CONFIG(ms, low, high)': '{ .charge_duration_ms = ms, .charge_volt_lim_h = high, .charge_volt_lim_l = low }',
          'TOUCH_SENSOR_DEFAULT_FILTER_CONFIG()': '{ .interval_ms = 10, .data_filter_fn = NULL }',
        }
      : {
          TOUCH_PROXIMITY_CHAN_NUM: '3',
          SOC_TOUCH_PROXIMITY_CHANNEL_NUM: '3',
          TOUCH_SHIELD_CHAN_ID: '14',
          SOC_TOUCH_SUPPORT_BENCHMARK: '1',
          SOC_TOUCH_SUPPORT_WATERPROOF: '1',
          SOC_TOUCH_SUPPORT_PROX_SENSING: '1',
          SOC_TOUCH_SUPPORT_DENOISE_CHAN: '1',
          'TOUCH_SENSOR_DEFAULT_BASIC_CONFIG(count, list)': '{ .power_on_wait_us = 256, .meas_interval_us = 32.0, .max_meas_time_us = 0, .sample_cfg_num = count, .sample_cfg = list }',
          'TOUCH_SENSOR_V2_DEFAULT_SAMPLE_CONFIG(times, low, high)': '{ .charge_times = times, .charge_volt_lim_h = high, .charge_volt_lim_l = low, .idle_conn = TOUCH_IDLE_CONN_GND, .bias_type = TOUCH_BIAS_TYPE_SELF }',
          'TOUCH_SENSOR_DEFAULT_FILTER_CONFIG()': '{ .benchmark = { .filter_mode = TOUCH_BM_IIR_FILTER_4, .jitter_step = 4, .denoise_lvl = 1 }, .data = { .smooth_filter = TOUCH_SMOOTH_IIR_FILTER_2, .active_hysteresis = 2, .debounce_cnt = 2 } }',
        }),
  };
}
