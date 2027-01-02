import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';

/** esp_wifi.h: what a program could hear and change on the radio itself. Here networks and ESP-NOW are in the air, but not the packets of others. */

const deaf = (m: Machine): never =>
  m.stop(
    'Başkalarının radyo paketlerini dinlemek (promiscuous, CSI) burada yok: havada yalnız ağlar ve ESP-NOW iletileri var. Çevredeki ağları görmek için esp_wifi_scan_start(…), iki kartın konuşması için esp_now.h kullan.',
    'Listening to the radio packets of others (promiscuous, CSI) is not here: only networks and messages of ESP-NOW are in the air. Use esp_wifi_scan_start(…) to see the networks around you, and esp_now.h to let two boards talk.',
  );
/** The address stays the one of the board, because the other devices of the circuit know it by that. */
const fixed = (m: Machine): number => {
  m.world.note('mac fixed', "Kartın MAC adresi burada değişmez: her kartın kendi adresi vardır ve okurken hep o gelir. Adresi programa yaz ya da esp_read_mac(…) ile oku.", 'The MAC address of the board does not change here: every board has its own, and reading always gives that one. Write the address into the program or read it with esp_read_mac(…).');
  return 0;
};

export const PACKETS: Functions = {
  ...Object.fromEntries(
    ['set_promiscuous_rx_cb(any call)', 'set_csi_rx_cb(any call, void* context)', 'set_csi_config(any config)', 'set_csi(bool on)', '80211_tx(int from, any packet, int length, bool number)'].map((text) => [`esp_err_t esp_wifi_${text}`, deaf]),
  ),
  ...Object.fromEntries(['set_promiscuous_filter(const wifi_promiscuous_filter_t* which)', 'set_promiscuous_ctrl_filter(const wifi_promiscuous_filter_t* which)'].map((text) => [`esp_err_t esp_wifi_${text}`, () => 0])),
  'esp_err_t esp_wifi_set_mac(int interface, const uint8_t* mac)': fixed,
};
export const PACKET_NAMES: NonNullable<Library['constants']> = {
  ...Object.fromEntries(['MGMT', 'CTRL', 'DATA', 'MISC'].flatMap((name, i) => [[`WIFI_PKT_${name}`, i], [`WIFI_PROMIS_FILTER_MASK_${name}`, 1 << i]])),
  WIFI_PROMIS_FILTER_MASK_ALL: ['uint32_t', 0xffffffff],
};
export const PACKET_TYPES = `typedef int wifi_promiscuous_pkt_type_t; struct wifi_promiscuous_filter_t { uint32_t filter_mask; };
struct wifi_pkt_rx_ctrl_t { int rssi; uint32_t rate; uint32_t sig_mode; uint32_t mcs; uint32_t cwb; uint32_t channel; uint32_t secondary_channel; uint32_t timestamp; uint32_t ant; uint32_t sig_len; uint32_t rx_state; };
struct wifi_promiscuous_pkt_t { wifi_pkt_rx_ctrl_t rx_ctrl; uint8_t payload[1]; }; typedef void (*wifi_promiscuous_cb_t)(void *buf, wifi_promiscuous_pkt_type_t type);
struct wifi_csi_info_t { wifi_pkt_rx_ctrl_t rx_ctrl; uint8_t mac[6]; uint8_t dmac[6]; bool first_word_invalid; int8_t *buf; uint16_t len; }; typedef void (*wifi_csi_cb_t)(void *ctx, wifi_csi_info_t *data);`;
/** For esp_mac.h. */
export const FIXED_MAC: Functions = { 'esp_err_t esp_base_mac_addr_set(any from)': fixed, 'esp_err_t esp_iface_mac_addr_set(any from, int kind)': fixed };
