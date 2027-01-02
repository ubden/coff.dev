const busMacro = (kind: string): Record<string, string> => ({
  [`${kind}_PANEL_BUS_SPI_CONFIG(sclk, mosi, max_trans_sz)`]: '{ .mosi_io_num = mosi, .miso_io_num = -1, .sclk_io_num = sclk, .quadwp_io_num = -1, .quadhd_io_num = -1, .max_transfer_sz = max_trans_sz }',
  [`${kind}_PANEL_IO_SPI_CONFIG(cs, dc, callback, callback_ctx)`]: `{ .cs_gpio_num = cs, .dc_gpio_num = dc, .spi_mode = 0, .pclk_hz = ${kind === 'GC9A01' ? 80 : 40} * 1000 * 1000, .trans_queue_depth = 10, .on_color_trans_done = callback, .user_ctx = callback_ctx, .lcd_cmd_bits = 8, .lcd_param_bits = 8 }`,
});
/** Settings that the components bring as macros. */
export const LCD_MACROS: Record<string, string> = {
  ...busMacro('ILI9341'),
  ...busMacro('GC9A01'),
  'ESP_LCD_IO_I2C_SH1107_CONFIG()': '{ .scl_speed_hz = 100000, .dev_addr = ESP_LCD_IO_I2C_SH1107_ADDRESS, .control_phase_bytes = 1, .dc_bit_offset = 0, .lcd_cmd_bits = 8, .lcd_param_bits = 8, .flags = { .disable_control_phase = 1 } }',
};
