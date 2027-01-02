/** What the chips of the ESP32 family have inside, as soc_caps.h of ESP-IDF 5.5 tells it. 0: there is none. */
export interface Inside {
  /** General purpose timers. */
  timers: number;
  /** Units that count pulses, whether they can also tell about every so many steps, and whether another pin can set them to 0. */
  counters: number;
  steps?: 1;
  clears?: 1;
  /** Groups of the part that makes waves for motors. */
  motors: number;
  /** Channels that turn a number into fast pulses (sigma-delta). */
  deltas: number;
  /** Which kind of touch pins. */
  touch: 0 | 1 | 2 | 3;
  /** Real voltages on two pins. */
  dac: 0 | 1;
  /** A thermometer in the chip. */
  heat: 0 | 1;
  /** Pins that belong to one core. */
  bundles: 0 | 1;
  /** Bytes of one result of the ADC that measures all the time. */
  result: 0 | 2 | 4;
  /** Hertz of the crystal. */
  crystal: number;
}
const SMALL = { timers: 2, counters: 0, motors: 0, deltas: 4, touch: 0, dac: 0, heat: 1, bundles: 1, result: 4, crystal: 40e6 } as const;
export const CHIPS: Record<string, Inside> = {
  esp32: { timers: 4, counters: 8, motors: 2, deltas: 8, touch: 1, dac: 1, heat: 0, bundles: 0, result: 2, crystal: 40e6 },
  esp32s2: { timers: 4, counters: 4, motors: 0, deltas: 8, touch: 2, dac: 1, heat: 1, bundles: 1, result: 2, crystal: 40e6 },
  esp32s3: { timers: 4, counters: 4, motors: 2, deltas: 8, touch: 2, dac: 0, heat: 1, bundles: 1, result: 4, crystal: 40e6 },
  esp32c2: { ...SMALL, timers: 1, deltas: 0, result: 0 },
  esp32c3: SMALL,
  esp32c5: { ...SMALL, counters: 4, steps: 1, clears: 1, motors: 1 },
  esp32c6: { ...SMALL, counters: 4, motors: 1 },
  esp32c61: { ...SMALL, deltas: 0 },
  esp32h2: { ...SMALL, counters: 4, steps: 1, motors: 1, crystal: 32e6 },
  esp32p4: { timers: 4, counters: 4, clears: 1, motors: 2, deltas: 8, touch: 3, dac: 0, heat: 1, bundles: 1, result: 4, crystal: 40e6 },
};

/** Of the ADC that measures all the time: channels that take turns at most, and the slowest and the fastest measurements in a second. */
export const ADC_LIMITS: Record<string, readonly [pattern: number, slowest: number, fastest: number]> = {
  esp32: [16, 20000, 2000000],
  esp32s2: [32, 611, 83333],
  esp32s3: [24, 611, 83333],
  ...Object.fromEntries(['esp32c3', 'esp32c5', 'esp32c6', 'esp32c61', 'esp32h2'].map((name) => [name, [8, 611, 83333] as const])),
  esp32p4: [16, 611, 83333],
};
/** Channels of ADC1 and ADC2. */
const ADCS: Record<string, readonly [number, number]> = { esp32: [8, 10], esp32s2: [10, 10], esp32s3: [10, 10], esp32c2: [5, 0], esp32c3: [5, 1], esp32c5: [6, 0], esp32c6: [7, 0], esp32c61: [4, 0], esp32h2: [5, 0], esp32p4: [8, 6] };

const all = (prefix: string, values: Record<string, number>): Record<string, string> => Object.fromEntries(Object.entries(values).map(([name, n]) => [`SOC_${prefix}${name}`, String(n)]));
/** What programs ask with `#if` to fit themselves to the chip. Things that a chip does not have get no name, as there. */
export function socMacros(model: string): Record<string, string> {
  const c = CHIPS[model.replace('-', '')];
  if (!c) return {};
  const old = model === 'esp32';
  const limits = ADC_LIMITS[model.replace('-', '')];
  const [adc1, adc2] = ADCS[model.replace('-', '')] ?? [5, 0];
  const first = old || model === 'esp32-s2';
  const big = first || model === 'esp32-s3';
  return {
    ...all('', { GPTIMER_SUPPORTED: 1, TIMER_GROUPS: 2, TIMER_GROUP_TIMERS_PER_GROUP: c.timers / 2, TIMER_GROUP_TOTAL_TIMERS: c.timers, TWAI_SUPPORTED: 1, ADC_PERIPH_NUM: adc2 ? 2 : 1, ADC_MAX_CHANNEL_NUM: Math.max(adc1, adc2), SPI_PERIPH_NUM: big ? 3 : 2, LEDC_CHANNEL_NUM: big ? 8 : 6 }),
    'SOC_ADC_CHANNEL_NUM(unit)': `((unit) ? ${adc2} : ${adc1})`,
    ...(c.result && limits && all('ADC_', { DMA_SUPPORTED: 1, DIGI_RESULT_BYTES: c.result, DIGI_DATA_BYTES_PER_CONV: 4, DIGI_MAX_BITWIDTH: 12, DIGI_MIN_BITWIDTH: old ? 9 : 12, PATT_LEN_MAX: limits[0], SAMPLE_FREQ_THRES_LOW: limits[1], SAMPLE_FREQ_THRES_HIGH: limits[2] })),
    ...(c.counters && all('PCNT_', { SUPPORTED: 1, GROUPS: 1, UNITS_PER_GROUP: c.counters, CHANNELS_PER_UNIT: 2, THRES_POINT_PER_UNIT: 2, ...(c.steps && { SUPPORT_STEP_NOTIFY: 1 }), ...(c.clears && { SUPPORT_CLEAR_SIGNAL: 1 }) })),
    ...(c.motors && all('MCPWM_', { SUPPORTED: 1, GROUPS: c.motors, TIMERS_PER_GROUP: 3, OPERATORS_PER_GROUP: 3, COMPARATORS_PER_OPERATOR: 2, GENERATORS_PER_OPERATOR: 2, TRIGGERS_PER_OPERATOR: 2, GPIO_FAULTS_PER_GROUP: 3, CAPTURE_TIMERS_PER_GROUP: 1, CAPTURE_CHANNELS_PER_TIMER: 3, GPIO_SYNCHROS_PER_GROUP: 3 })),
    ...(c.deltas && all('SDM_', { SUPPORTED: 1, GROUPS: 1, CHANNELS_PER_GROUP: c.deltas })),
    ...(c.touch && all('TOUCH_SENSOR_', { SUPPORTED: 1, VERSION: c.touch })),
    ...(c.dac && all('DAC_', { SUPPORTED: 1, CHAN_NUM: 2, RESOLUTION: 8 })),
    ...(c.heat && all('TEMP_SENSOR_', { SUPPORTED: 1 })),
    ...(c.bundles && all('DEDIC', { ATED_GPIO_SUPPORTED: 1, _GPIO_OUT_CHANNELS_NUM: 8, _GPIO_IN_CHANNELS_NUM: 8 })),
    ...(!old && all('RMT_SUPPORT_', { RX_DEMODULATION: 1, TX_ASYNC_STOP: 1, TX_LOOP_COUNT: 1, TX_SYNCHRO: 1, TX_CARRIER_DATA_ONLY: 1 })),
    ...(!first && all('RMT_SUPPORT_', { RX_PINGPONG: 1, ...(model === 'esp32-s3' && { DMA: 1 }) })),
  };
}
