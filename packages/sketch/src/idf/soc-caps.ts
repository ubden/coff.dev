/** soc/soc_caps.h: what each chip can do, for `#if SOC_LIGHT_SLEEP_SUPPORTED`. Only what programs ask for, without `SOC_`. The timers, the ADC and others stand in soc.ts. */

const CHIPS = ['esp32', 'esp32-s2', 'esp32-s3', 'esp32-c2', 'esp32-c3', 'esp32-c5', 'esp32-c6', 'esp32-c61', 'esp32-h2', 'esp32-p4'];
/** What these chips have and the others do not. The first ESP32 is `1`. */
const SOME: readonly (readonly [chips: string, names: string])[] = [
  ['1 s2 s3 c2 c3 c5 c6 c61 h2 p4', 'ADC_SUPPORTED UART_SUPPORTED GPSPI_SUPPORTED LEDC_SUPPORTED I2C_SUPPORTED CLK_TREE_SUPPORTED LIGHT_SLEEP_SUPPORTED DEEP_SLEEP_SUPPORTED PM_SUPPORTED UART_WAKEUP_SUPPORT_ACTIVE_THRESH_MODE'],
  ['1 s2 s3 c2 c3 c5 c6 c61 h2', 'PHY_SUPPORTED GPIO_SUPPORT_HOLD_IO_IN_DSLP'],
  ['1 s2 s3 c2 c3 c5 c6 c61', 'WIFI_SUPPORTED'],
  ['1 s2 s3 c3 c5 c6 c61', 'WIFI_CSI_SUPPORT'],
  ['1 s2 c5 c61', 'WIFI_NAN_SUPPORT'],
  ['s2 s3 c2 c3 c5 c6', 'WIFI_FTM_SUPPORT'],
  ['c5 c6 c61', 'WIFI_HE_SUPPORT'],
  ['c5', 'WIFI_SUPPORT_5G'],
  ['1 s3 c2 c3 c5 c6 c61 h2', 'BT_SUPPORTED BLE_SUPPORTED'],
  ['1 s3 c2 c3 c6 c61', 'BLUFI_SUPPORTED'],
  ['c5 c6 h2', 'IEEE802154_SUPPORTED'],
  ['s2 s3 p4', 'USB_OTG_SUPPORTED'],
  ['s3 c3 c5 c6 c61 h2 p4', 'USB_SERIAL_JTAG_SUPPORTED'],
  ['1 s2 s3 c5 c6 p4', 'ULP_SUPPORTED'],
  ['1 s2 s3', 'ULP_FSM_SUPPORTED RTC_SLOW_MEM_SUPPORTED PM_SUPPORT_EXT0_WAKEUP PM_SUPPORT_EXT_WAKEUP'],
  ['s2 s3', 'RISCV_COPROC_SUPPORTED'],
  ['c5 c6 p4', 'LP_CORE_SUPPORTED UART_LP_NUM'],
  ['1 s2 s3 c3 c5 c6 h2 p4', 'RTC_FAST_MEM_SUPPORTED RMT_GROUPS'],
  ['1 s2 s3 c5 c61 p4', 'SPIRAM_SUPPORTED'],
  ['s2 s3 c5 p4', 'PSRAM_DMA_CAPABLE'],
  ['1 s2 s3 c5 c6 c61 p4', 'RTCIO_INPUT_OUTPUT_SUPPORTED RTCIO_WAKE_SUPPORTED PM_SUPPORT_RTC_PERIPH_PD'],
  ['1 s2 s3 c5 c6 c61 h2 p4', 'RTCIO_HOLD_SUPPORTED PM_SUPPORT_EXT1_WAKEUP'],
  ['c5 c6 c61 h2 p4', 'ETM_SUPPORTED GPIO_SUPPORT_ETM LEDC_GAMMA_CURVE_FADE_SUPPORTED UART_WAKEUP_SUPPORT_FIFO_THRESH_MODE UART_WAKEUP_SUPPORT_START_BIT_MODE UART_WAKEUP_SUPPORT_CHAR_SEQ_MODE PM_SUPPORT_EXT1_WAKEUP_MODE_PER_PIN'],
  ['1 s2 s3 p4', 'PM_SUPPORT_TOUCH_SENSOR_WAKEUP'],
  ['1 s2', 'PM_SUPPORT_RTC_FAST_MEM_PD PM_SUPPORT_RTC_SLOW_MEM_PD I2C_SUPPORT_APB LEDC_SUPPORT_REF_TICK UART_SUPPORT_REF_TICK'],
  ['s2 s3 c2 c3 c5 c6 c61 p4', 'PM_SUPPORT_WIFI_WAKEUP'],
  ['s3 c2 c3 c5 c6 c61 h2', 'PM_SUPPORT_BT_WAKEUP'],
  ['c2 c3 c5 c6 c61 p4', 'GPIO_SUPPORT_DEEPSLEEP_WAKEUP'],
  ['s2 s3 c2 c3 c5 c6 c61 h2 p4', 'ASYNC_MEMCPY_SUPPORTED GPIO_SUPPORT_PIN_GLITCH_FILTER GPIO_SUPPORT_FORCE_HOLD LEDC_SUPPORT_XTAL_CLOCK LEDC_SUPPORT_FADE_STOP UART_SUPPORT_WAKEUP_INT'],
  ['s2 s3 c5 c6 c61 h2 p4', 'GPIO_SUPPORT_RTC_INDEPENDENT'],
  ['1 s2 s3 c3', 'LEDC_SUPPORT_APB_CLOCK UART_SUPPORT_APB_CLK'],
  ['c2 c5 c6 c61 h2 p4', 'LEDC_SUPPORT_PLL_DIV_CLOCK'],
  ['1', 'LEDC_SUPPORT_HS_MODE'],
  ['s3 c2 c3 c5 c6 c61 h2 p4', 'UART_SUPPORT_RTC_CLK UART_SUPPORT_XTAL_CLK I2C_SUPPORT_XTAL I2C_SUPPORT_RTC'],
  ['1 s2 s3 c3 c5 c6 c61 h2 p4', 'I2C_SUPPORT_SLAVE'],
  ['1 s3 c2 c3 c5 c6 c61 h2 p4', 'I2C_SUPPORT_10BIT_ADDR'],
  ['s3 c5 c6 h2 p4', 'MCPWM_SWSYNC_CAN_PROPAGATE'],
  ['1 p4', 'SDMMC_USE_IOMUX'],
  ['s3 p4', 'SDMMC_USE_GPIO_MATRIX'],
  ['p4', 'SDMMC_IO_POWER_EXTERNAL'],
];
/** Numbers, in the order of the chips above. -1: this chip has no such name. */
const COUNTS: Record<string, readonly number[]> = {
  CPU_CORES_NUM: [2, 1, 2, 1, 1, 1, 1, 1, 1, 2],
  GPIO_PIN_COUNT: [40, 47, 49, 21, 22, 29, 31, 25, 28, 55],
  GPIO_IN_RANGE_MAX: [39, 46, 48, 20, 21, 28, 30, 24, 27, 54],
  GPIO_OUT_RANGE_MAX: [33, 45, 48, 20, 21, 28, 30, 24, 27, 54],
  RTCIO_PIN_COUNT: [18, 22, 22, 0, 0, 7, 8, 7, 8, 16],
  I2C_NUM: [2, 2, 2, 1, 1, 2, 2, 1, 2, 3],
  HP_I2C_NUM: [2, 2, 2, 1, 1, 1, 1, 1, 2, 2],
  I2C_FIFO_LEN: [32, 32, 32, 16, 32, 32, 32, 32, 32, 32],
  LEDC_TIMER_NUM: [4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
  LEDC_TIMER_BIT_WIDTH: [20, 14, 14, 14, 14, 20, 20, 20, 20, 20],
  LEDC_GAMMA_CURVE_FADE_RANGE_MAX: [-1, -1, -1, -1, -1, 16, 16, 16, 16, 16],
  RMT_TX_CANDIDATES_PER_GROUP: [8, 4, 4, -1, 2, 2, 2, -1, 2, 4],
  RMT_RX_CANDIDATES_PER_GROUP: [8, 4, 4, -1, 2, 2, 2, -1, 2, 4],
  RMT_CHANNELS_PER_GROUP: [8, 4, 8, -1, 4, 4, 4, -1, 4, 8],
  SPI_MAX_CS_NUM: [3, 6, 6, 6, 6, 6, 6, 6, 6, 6],
  SPI_MAXIMUM_BUFFER_SIZE: [64, 72, 64, 64, 64, 64, 64, 64, 64, 64],
  UART_NUM: [3, 2, 3, 2, 2, 3, 3, 3, 2, 6],
  UART_HP_NUM: [3, 2, 3, 2, 2, 2, 2, 3, 2, 5],
  UART_BITRATE_MAX: [5_000_000, 5_000_000, 5_000_000, 2_500_000, 5_000_000, 5_000_000, 5_000_000, 5_000_000, 5_000_000, 5_000_000],
  UART_WAKEUP_CHARS_SEQ_MAX_LEN: [-1, -1, -1, -1, -1, 5, 5, 5, 5, 5],
};

export function capsOf(model: string): Record<string, string> {
  const n = CHIPS.indexOf(model);
  if (n < 0) return {};
  const short = model === 'esp32' ? '1' : model.slice(6);
  const has = SOME.filter(([chips]) => chips.split(' ').includes(short)).flatMap(([, names]) => names.split(' ').map((name) => [`SOC_${name}`, '1']));
  const counts = Object.entries(COUNTS).flatMap(([name, all]) => (all[n]! < 0 ? [] : [[`SOC_${name}`, String(all[n])]]));
  return Object.fromEntries([...has, ...counts]) as Record<string, string>;
}
