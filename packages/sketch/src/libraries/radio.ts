import type { Library } from '../library.ts';
import { ESP_ERR, ESP_NOW, ESP_WIFI, ESP_WIFI_TYPES, ESPNOW_8266 } from './radio-espnow.ts';
import { LORA_H } from './radio-lora.ts';
import { NRF24L01, PRINTF, RF24 } from './radio-rf24.ts';

/** Radio between boards. */
export const RADIO: Record<string, Library> = {
  'RF24.h': RF24,
  'nRF24L01.h': NRF24L01,
  'RF24_config.h': {},
  'printf.h': PRINTF,
  'LoRa.h': LORA_H,
  'esp_now.h': ESP_NOW,
  'espnow.h': ESPNOW_8266,
  'esp_wifi.h': ESP_WIFI,
  'esp_wifi_types.h': ESP_WIFI_TYPES,
  'esp_err.h': ESP_ERR,
};
