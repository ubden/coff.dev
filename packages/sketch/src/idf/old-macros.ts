/** What small drivers of ESP-IDF write out in place, such as the usual numbers of a channel of the old driver/rmt.h. */
export const oldMacros = (model: string): Record<string, string> => {
  const start = (way: string, rest: string): string => `{ .rmt_mode = ${way}, .channel = channel_id, .gpio_num = gpio, .clk_div = RMT_DEFAULT_CLK_DIV, .mem_block_num = 1, .flags = 0, ${rest} }`;
  return {
    RMT_DEFAULT_CLK_DIV: model === 'esp32-h2' ? '32' : '80',
    'RMT_DEFAULT_CONFIG_TX(gpio, channel_id)': start('RMT_MODE_TX', '.tx_config = { .carrier_freq_hz = 38000, .carrier_level = RMT_CARRIER_LEVEL_HIGH, .idle_level = RMT_IDLE_LEVEL_LOW, .carrier_duty_percent = 33, .loop_count = 0, .carrier_en = false, .loop_en = false, .idle_output_en = true }'),
    'RMT_DEFAULT_CONFIG_RX(gpio, channel_id)': start('RMT_MODE_RX', '.rx_config = { .idle_threshold = 12000, .filter_ticks_thresh = 100, .filter_en = true }'),
    'TEMPERATURE_SENSOR_CONFIG_DEFAULT(min, max)': '{ .range_min = min, .range_max = max, .clk_src = TEMPERATURE_SENSOR_CLK_SRC_DEFAULT, .flags = { .allow_pd = 0 } }',
    'TSENS_CONFIG_DEFAULT()': '{ .dac_offset = TSENS_DAC_L2, .clk_div = 6 }',
    'RTC_GPIO_IS_VALID_GPIO(pin)': 'rtc_gpio_is_valid_gpio(pin)',
  };
};
