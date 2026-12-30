import type { Kinds } from './device.ts';
import { Sx1278 } from './radio-lora.ts';
import { Nrf24 } from './radio-nrf24.ts';

/** Radio between boards. */
export const RADIO: Kinds = { nrf24l01: Nrf24, sx1278: Sx1278 };
