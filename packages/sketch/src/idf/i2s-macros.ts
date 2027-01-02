/** The ready settings of driver/i2s_std.h and driver/i2s_pdm.h. They differ between the chips. */
export function i2sMacros(model: string): Record<string, string> {
  const first = model === 'esp32' || model === 'esp32-s2';
  const slot = (bits: string, rest: string): string => `{ .data_bit_width = ${bits}, .slot_bit_width = I2S_SLOT_BIT_WIDTH_AUTO, .slot_mode = sides, ${rest} }`;
  const std = (width: string, high: boolean, shift: boolean): string =>
    slot('bits', `.slot_mask = ${first ? '((sides) == I2S_SLOT_MODE_MONO) ? I2S_STD_SLOT_LEFT : I2S_STD_SLOT_BOTH' : 'I2S_STD_SLOT_BOTH'}, .ws_width = ${width}, .ws_pol = ${high}, .bit_shift = ${shift}, ${first ? `.msb_right = ${model === 'esp32' ? '(bits) <= 16' : 'true'}` : '.left_align = true, .big_endian = false, .bit_order_lsb = false'}`);
  const philips = std('bits', false, true);
  const rx = (format: string): string => slot('bits', `.slot_mask = ((sides) == I2S_SLOT_MODE_MONO) ? I2S_PDM_SLOT_LEFT : I2S_PDM_SLOT_BOTH, .data_fmt = ${format}`);
  const tx = (format: string, dac: boolean): string =>
    slot('bits', `${first ? '.slot_mask = I2S_PDM_SLOT_BOTH, ' : ''}.data_fmt = ${format}, .sd_prescale = 0, .sd_scale = I2S_PDM_SIG_SCALING_MUL_1, .hp_scale = ${first || dac ? 'I2S_PDM_SIG_SCALING_MUL_1' : 'I2S_PDM_SIG_SCALING_DIV_2'}, .lp_scale = I2S_PDM_SIG_SCALING_MUL_1, .sinc_scale = I2S_PDM_SIG_SCALING_MUL_1${first ? '' : `, .line_mode = ${dac ? '((sides) == I2S_SLOT_MODE_MONO ? I2S_PDM_TX_ONE_LINE_DAC : I2S_PDM_TX_TWO_LINE_DAC)' : 'I2S_PDM_TX_ONE_LINE_CODEC'}, .hp_en = true, .hp_cut_off_freq_hz = 35.5, .sd_dither = 0, .sd_dither2 = 1`}`);
  const [pcm, raw] = ['I2S_PDM_DATA_FMT_PCM', 'I2S_PDM_DATA_FMT_RAW'];
  const big = model === 'esp32' || model === 'esp32-s3';
  return {
    SOC_I2S_SUPPORTED: '1', SOC_I2S_NUM: big ? '2' : '1', [`SOC_I2S_HW_VERSION_${first ? 1 : 2}`]: '1',
    ...(model !== 'esp32-s2' && { SOC_I2S_SUPPORTS_PDM: '1', SOC_I2S_SUPPORTS_PDM_TX: '1', SOC_I2S_SUPPORTS_PDM_RX: '1', SOC_I2S_SUPPORTS_PCM2PDM: '1', SOC_I2S_PDM_MAX_TX_LINES: first ? '1' : '2', SOC_I2S_PDM_MAX_RX_LINES: model === 'esp32-s3' ? '4' : '1' }),
    ...(big && { SOC_I2S_SUPPORTS_PDM2PCM: '1' }),
    ...(!first && { SOC_I2S_SUPPORTS_TDM: '1' }),
    'I2S_CHANNEL_DEFAULT_CONFIG(num, part)': '{ .id = num, .role = part, .dma_desc_num = 6, .dma_frame_num = 240, .auto_clear_after_cb = false, .auto_clear_before_cb = false, .allow_pd = false, .intr_priority = 0 }',
    'I2S_STD_CLK_DEFAULT_CONFIG(rate)': '{ .sample_rate_hz = rate, .clk_src = I2S_CLK_SRC_DEFAULT, .mclk_multiple = I2S_MCLK_MULTIPLE_256, .bclk_div = 8 }',
    'I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(bits, sides)': philips,
    'I2S_STD_PHILIP_SLOT_DEFAULT_CONFIG(bits, sides)': philips,
    'I2S_STD_MSB_SLOT_DEFAULT_CONFIG(bits, sides)': std('bits', false, false),
    'I2S_STD_PCM_SLOT_DEFAULT_CONFIG(bits, sides)': std('1', true, true),
    'I2S_PDM_RX_CLK_DEFAULT_CONFIG(rate)': '{ .sample_rate_hz = rate, .clk_src = I2S_CLK_SRC_DEFAULT, .mclk_multiple = I2S_MCLK_MULTIPLE_256, .dn_sample_mode = I2S_PDM_DSR_8S, .bclk_div = 8 }',
    'I2S_PDM_RX_SLOT_PCM_FMT_DEFAULT_CONFIG(bits, sides)': rx(pcm),
    'I2S_PDM_RX_SLOT_RAW_FMT_DEFAULT_CONFIG(bits, sides)': rx(raw),
    // Only the first ESP32 and the S3 turn PDM into numbers by themselves.
    'I2S_PDM_RX_SLOT_DEFAULT_CONFIG(bits, sides)': rx(big ? pcm : raw),
    'I2S_PDM_TX_CLK_DEFAULT_CONFIG(rate)': '{ .sample_rate_hz = rate, .clk_src = I2S_CLK_SRC_DEFAULT, .mclk_multiple = I2S_MCLK_MULTIPLE_256, .up_sample_fp = 960, .up_sample_fs = 480, .bclk_div = 8 }',
    'I2S_PDM_TX_CLK_DAC_DEFAULT_CONFIG(rate)': '{ .sample_rate_hz = rate, .clk_src = I2S_CLK_SRC_DEFAULT, .mclk_multiple = I2S_MCLK_MULTIPLE_256, .up_sample_fp = 960, .up_sample_fs = (rate) / 100, .bclk_div = 13 }',
    'I2S_PDM_TX_SLOT_PCM_FMT_DEFAULT_CONFIG(bits, sides)': tx(pcm, false),
    'I2S_PDM_TX_SLOT_DEFAULT_CONFIG(bits, sides)': tx(pcm, false),
    'I2S_PDM_TX_SLOT_RAW_FMT_DEFAULT_CONFIG(bits, sides)': tx(raw, false),
    ...(!first && { 'I2S_PDM_TX_SLOT_PCM_FMT_DAC_DEFAULT_CONFIG(bits, sides)': tx(pcm, true), 'I2S_PDM_TX_SLOT_DAC_DEFAULT_CONFIG(bits, sides)': tx(pcm, true), 'I2S_PDM_TX_SLOT_RAW_FMT_DAC_DEFAULT_CONFIG(bits, sides)': tx(raw, true) }),
  };
}
