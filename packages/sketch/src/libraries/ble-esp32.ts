import type { Library } from '../library.ts';
import { BLE_FUNCTIONS } from './ble-core.ts';

/**
 * The BLE library that comes with the ESP32 core, version 3. The first ESP32 works with Bluedroid and all newer chips
 * with NimBLE, so callbacks with two values and the numbers of PROPERTY_… differ between them, as in the real one.
 */
const CODE = `
class BLEDevice; class BLEServer; class BLEService; class BLECharacteristic; class BLEDescriptor; class BLEAdvertising; class BLEScan; class BLEScanResults; class BLEAdvertisedDevice;
class BLEClient; class BLERemoteService; class BLERemoteCharacteristic; class BLERemoteDescriptor;
typedef uint8_t esp_bd_addr_t[6];
typedef uint8_t esp_ble_addr_type_t;
enum { BLE_ADDR_TYPE_PUBLIC = 0, BLE_ADDR_TYPE_RANDOM = 1, BLE_ADDR_PUBLIC = 0, BLE_ADDR_RANDOM = 1 };
#if defined(CONFIG_IDF_TARGET_ESP32)
enum esp_power_level_t { ESP_PWR_LVL_N12 = 0, ESP_PWR_LVL_N9, ESP_PWR_LVL_N6, ESP_PWR_LVL_N3, ESP_PWR_LVL_N0, ESP_PWR_LVL_P3, ESP_PWR_LVL_P6, ESP_PWR_LVL_P9 };
#define BLE_LEAST_ -12
#define BLE_NIMBLE_ false
#else
enum esp_power_level_t { ESP_PWR_LVL_N24 = 0, ESP_PWR_LVL_N21, ESP_PWR_LVL_N18, ESP_PWR_LVL_N15, ESP_PWR_LVL_N12, ESP_PWR_LVL_N9, ESP_PWR_LVL_N6, ESP_PWR_LVL_N3, ESP_PWR_LVL_N0, ESP_PWR_LVL_P3, ESP_PWR_LVL_P6, ESP_PWR_LVL_P9, ESP_PWR_LVL_P12, ESP_PWR_LVL_P15, ESP_PWR_LVL_P18, ESP_PWR_LVL_P20 };
#define BLE_LEAST_ -24
#define BLE_NIMBLE_ true
#endif
enum esp_ble_power_type_t { ESP_BLE_PWR_TYPE_CONN_HDL0 = 0, ESP_BLE_PWR_TYPE_ADV = 9, ESP_BLE_PWR_TYPE_SCAN = 10, ESP_BLE_PWR_TYPE_DEFAULT = 11 };
enum { ESP_BLE_ADV_FLAG_LIMIT_DISC = 1, ESP_BLE_ADV_FLAG_GEN_DISC = 2, ESP_BLE_ADV_FLAG_BREDR_NOT_SPT = 4 };
enum { ESP_GATT_AUTH_REQ_NONE = 0, ESP_GATT_AUTH_REQ_NO_MITM = 1, ESP_GATT_AUTH_REQ_MITM = 2, ESP_GATT_AUTH_REQ_SIGNED_NO_MITM = 3, ESP_GATT_AUTH_REQ_SIGNED_MITM = 4 };
enum esp_ble_adv_data_type { ESP_BLE_AD_TYPE_FLAG = 0x01, ESP_BLE_AD_TYPE_16SRV_PART = 0x02, ESP_BLE_AD_TYPE_16SRV_CMPL = 0x03, ESP_BLE_AD_TYPE_32SRV_PART = 0x04, ESP_BLE_AD_TYPE_32SRV_CMPL = 0x05, ESP_BLE_AD_TYPE_128SRV_PART = 0x06, ESP_BLE_AD_TYPE_128SRV_CMPL = 0x07, ESP_BLE_AD_TYPE_NAME_SHORT = 0x08, ESP_BLE_AD_TYPE_NAME_CMPL = 0x09, ESP_BLE_AD_TYPE_TX_PWR = 0x0A, ESP_BLE_AD_TYPE_INT_RANGE = 0x12, ESP_BLE_AD_TYPE_SERVICE_DATA = 0x16, ESP_BLE_AD_TYPE_APPEARANCE = 0x19, ESP_BLE_AD_TYPE_32SERVICE_DATA = 0x20, ESP_BLE_AD_TYPE_128SERVICE_DATA = 0x21, ESP_BLE_AD_TYPE_URI = 0x24, ESP_BLE_AD_MANUFACTURER_SPECIFIC_TYPE = 0xFF };
enum ble_frame_type_t { BLE_UNKNOWN_FRAME, BLE_EDDYSTONE_UUID_FRAME, BLE_EDDYSTONE_URL_FRAME, BLE_EDDYSTONE_TLM_FRAME, BLE_FRAME_MAX };
struct conn_status_t { void* peer_device; bool connected; uint16_t mtu; };
#if defined(CONFIG_BLUEDROID_ENABLED)
enum esp_ble_adv_type_t { ADV_TYPE_IND = 0, ADV_TYPE_DIRECT_IND_HIGH = 1, ADV_TYPE_SCAN_IND = 2, ADV_TYPE_NONCONN_IND = 3 };
enum { ESP_GATT_PERM_READ = 1, ESP_GATT_PERM_READ_ENCRYPTED = 2, ESP_GATT_PERM_READ_ENC_MITM = 4, ESP_GATT_PERM_WRITE = 16, ESP_GATT_PERM_WRITE_ENCRYPTED = 32, ESP_GATT_PERM_WRITE_ENC_MITM = 64, ESP_GATT_PERM_READ_AUTHORIZATION = 512, ESP_GATT_PERM_WRITE_AUTHORIZATION = 1024 };
#else
enum { BLE_GAP_CONN_MODE_NON = 0, BLE_GAP_CONN_MODE_DIR = 1, BLE_GAP_CONN_MODE_UND = 2 };
enum { ESP_GATT_PERM_READ = 1, ESP_GATT_PERM_WRITE = 2, ESP_GATT_PERM_READ_ENCRYPTED = 4, ESP_GATT_PERM_READ_ENC_MITM = 8, ESP_GATT_PERM_READ_AUTHORIZATION = 16, ESP_GATT_PERM_WRITE_ENCRYPTED = 32, ESP_GATT_PERM_WRITE_ENC_MITM = 64, ESP_GATT_PERM_WRITE_AUTHORIZATION = 128 };
#endif
void ble_permit_(int perm) { if (perm & ~(ESP_GATT_PERM_READ | ESP_GATT_PERM_WRITE)) ble_no_pairing_(); }
#if defined(CONFIG_BLUEDROID_ENABLED)
struct ble_connect_param_ { uint16_t conn_id; uint8_t link_role; esp_bd_addr_t remote_bda; };
struct ble_disconnect_param_ { uint16_t conn_id; uint8_t link_role; esp_bd_addr_t remote_bda; int reason; };
struct ble_read_param_ { uint16_t conn_id; uint32_t trans_id; esp_bd_addr_t bda; uint16_t handle; uint16_t offset; bool is_long; bool need_rsp; };
struct ble_write_param_ { uint16_t conn_id; uint32_t trans_id; esp_bd_addr_t bda; uint16_t handle; uint16_t offset; bool need_rsp; bool is_prep; uint16_t len; uint8_t* value; };
struct ble_mtu_param_ { uint16_t conn_id; uint16_t mtu; };
struct esp_ble_gatts_cb_param_t { ble_connect_param_ connect; ble_disconnect_param_ disconnect; ble_read_param_ read; ble_write_param_ write; ble_mtu_param_ mtu; };
typedef esp_ble_gatts_cb_param_t BLEPeer_;
void ble_fill_(BLEPeer_* p, int conn, int reason) {
  String who = ble_peer_(conn);
  p->connect.conn_id = p->disconnect.conn_id = p->read.conn_id = p->write.conn_id = p->mtu.conn_id = conn;
  p->connect.link_role = p->disconnect.link_role = 1;
  p->disconnect.reason = reason;
  p->mtu.mtu = ble_link_(conn, 1);
  ble_mac_into_(who, p->connect.remote_bda, false);
  ble_mac_into_(who, p->disconnect.remote_bda, false);
  ble_mac_into_(who, p->read.bda, false);
  ble_mac_into_(who, p->write.bda, false);
}
#else
struct ble_addr_t { uint8_t type; uint8_t val[6]; };
struct ble_gap_upd_params { uint16_t itvl_min; uint16_t itvl_max; uint16_t latency; uint16_t supervision_timeout; uint16_t min_ce_len; uint16_t max_ce_len; };
struct ble_gap_sec_state { bool encrypted; bool authenticated; bool bonded; };
struct ble_gap_conn_desc { ble_gap_sec_state sec_state; ble_addr_t our_id_addr; ble_addr_t peer_id_addr; ble_addr_t our_ota_addr; ble_addr_t peer_ota_addr; uint16_t conn_handle; uint16_t conn_itvl; uint16_t conn_latency; uint16_t supervision_timeout; uint8_t role; };
typedef ble_gap_conn_desc BLEPeer_;
void ble_fill_(BLEPeer_* p, int conn, int reason) {
  String who = ble_peer_(conn);
  p->conn_handle = conn; p->role = 1; p->conn_itvl = ble_link_(conn, 2); p->supervision_timeout = ble_link_(conn, 3);
  p->peer_id_addr.type = p->peer_ota_addr.type = ble_link_(conn, 5);
  ble_mac_into_(who, p->peer_id_addr.val, true);
  ble_mac_into_(who, p->peer_ota_addr.val, true);
  ble_mac_into_(ble_address_(), p->our_id_addr.val, true);
  ble_mac_into_(ble_address_(), p->our_ota_addr.val, true);
}
#endif

class BLEUUID {
 public:
  String u_;
  BLEUUID() {}
  BLEUUID(String uuid) : u_(ble_uuid_(uuid)) {}
  BLEUUID(uint16_t uuid) : u_(ble_uuid_of_(uuid, 4)) {}
  BLEUUID(uint32_t uuid) : u_(ble_uuid_of_(uuid, 8)) {}
  BLEUUID(uint32_t first, uint16_t second, uint16_t third, uint64_t fourth) : u_(ble_uuid_hex_(ble_uuid_of_(first, 8) + ble_uuid_of_(second, 4) + ble_uuid_of_(third, 4) + ble_uuid_of_(fourth >> 32, 8) + ble_uuid_of_(fourth, 8))) {}
  BLEUUID(uint8_t* pData, size_t size, bool msbFirst) : u_(ble_uuid_from_(pData, size, msbFirst)) {}
  uint8_t bitSize() const { return u_.length() == 4 ? 16 : u_.length() == 8 ? 32 : u_.length() ? 128 : 0; }
  bool equals(const BLEUUID& uuid) const { return ble_same_(u_, uuid.u_); }
  bool operator==(const BLEUUID& uuid) const { return ble_same_(u_, uuid.u_); }
  bool operator!=(const BLEUUID& uuid) const { return !ble_same_(u_, uuid.u_); }
  BLEUUID to128() { if (u_.length()) u_ = ble_wide_(u_); return *this; }
  BLEUUID to16() { u_ = ble_short_(u_); return *this; }
  String toString() const { return ble_wide_(u_); }
  static BLEUUID fromString(String uuid) { BLEUUID out; out.u_ = ble_uuid_hex_(uuid); return out; }
};

class BLEAddress {
 public:
  String a_;
  uint8_t t_;
  BLEAddress() : a_("00:00:00:00:00:00"), t_(0) {}
  BLEAddress(String stringAddress, uint8_t type = 0) : a_(ble_mac_(stringAddress)), t_(type) {}
  BLEAddress(const uint8_t* address, uint8_t type = 0) : a_(ble_mac_from_(address, false)), t_(type) {}
#if !defined(CONFIG_BLUEDROID_ENABLED)
  BLEAddress(ble_addr_t address) : a_(ble_mac_from_(address.val, true)), t_(address.type) {}
#endif
  bool equals(const BLEAddress& otherAddress) const { return a_ == otherAddress.a_; }
  bool operator==(const BLEAddress& otherAddress) const { return a_ == otherAddress.a_; }
  bool operator!=(const BLEAddress& otherAddress) const { return a_ != otherAddress.a_; }
  bool operator<(const BLEAddress& otherAddress) const { return a_ < otherAddress.a_; }
  bool operator<=(const BLEAddress& otherAddress) const { return a_ <= otherAddress.a_; }
  bool operator>(const BLEAddress& otherAddress) const { return a_ > otherAddress.a_; }
  bool operator>=(const BLEAddress& otherAddress) const { return a_ >= otherAddress.a_; }
  uint8_t getType() const { return t_; }
  void setType(uint8_t type) { t_ = type; }
  uint8_t* getNative() { uint8_t* to = new uint8_t[6]; ble_mac_into_(a_, to, false); return to; }
  String toString() const { return a_; }
};

// The message of an iBeacon. Its numbers stand with the big byte first, so what is written comes back turned, as on a real board.
class BLEBeacon {
 public:
  uint8_t d_[25];
  BLEBeacon() { memset(d_, 0, 25); d_[1] = 0x4c; d_[2] = 0x02; d_[3] = 0x15; }
  uint16_t at_(int i) const { return d_[i] | (d_[i + 1] << 8); }
  void put_(int i, uint16_t v) { d_[i] = v >> 8; d_[i + 1] = v & 255; }
  String getData() { return ble_bytes_(d_, 25); }
  uint16_t getMajor() { return at_(20); }
  uint16_t getMinor() { return at_(22); }
  uint16_t getManufacturerId() { return at_(0); }
  int8_t getSignalPower() { return (int8_t)d_[24]; }
  BLEUUID getProximityUUID() { return BLEUUID(d_ + 4, 16, true); }
  void setData(const String& data) { if (data.length() == 25) ble_into_(d_, 25, data); }
  void setMajor(uint16_t major) { put_(20, major); }
  void setMinor(uint16_t minor) { put_(22, minor); }
  void setManufacturerId(uint16_t manufacturerId) { put_(0, manufacturerId); }
  void setSignalPower(int8_t signalPower) { d_[24] = (uint8_t)signalPower; }
  void setProximityUUID(BLEUUID uuid) { ble_into_(d_ + 4, 16, ble_uuid_bytes_(uuid.toString())); }
};

#if defined(CONFIG_BLUEDROID_ENABLED)
struct esp_ble_auth_cmpl_t { esp_bd_addr_t bd_addr; bool key_present; uint8_t key[16]; uint8_t key_type; bool success; uint8_t fail_reason; esp_ble_addr_type_t addr_type; uint8_t dev_type; uint8_t auth_mode; };
#endif
class BLESecurityCallbacks {
 public:
  virtual ~BLESecurityCallbacks() {}
#if defined(CONFIG_BLUEDROID_ENABLED)
  virtual void onAuthenticationComplete(esp_ble_auth_cmpl_t desc) {}
#else
  virtual void onAuthenticationComplete(ble_gap_conn_desc* desc) {}
  virtual void onAuthenticationComplete(ble_gap_conn_desc* desc, int status) {}
#endif
  virtual bool onAuthorizationRequest(uint16_t connHandle, uint16_t attrHandle, bool isRead) { return true; }
  virtual uint32_t onPassKeyRequest() { return 0; }
  virtual void onPassKeyNotify(uint32_t pass_key) {}
  virtual bool onSecurityRequest() { return true; }
  virtual bool onConfirmPIN(uint32_t pin) { return true; }
};

uint32_t ble_pin_ = 123456;
enum { BLE_SM_DEFAULT_PASSKEY = 123456 };
class BLESecurity {
 public:
  BLESecurity() { ble_no_pairing_(); }
  static void setAuthenticationMode(uint8_t auth_req) { ble_no_pairing_(); }
  static void setAuthenticationMode(bool bonding, bool mitm, bool sc) { ble_no_pairing_(); }
  static void setCapability(uint8_t iocap) {}
  static void setInitEncryptionKey(uint8_t init_key = 3) {}
  static void setRespEncryptionKey(uint8_t resp_key = 3) {}
  static void setKeySize(uint8_t key_size = 16) {}
  static uint32_t generateRandomPassKey() { return random(0, 999999); }
  static uint32_t setPassKey(bool staticPasskey = false, uint32_t passkey = 123456) { ble_no_pairing_(); return ble_pin_ = staticPasskey ? passkey : generateRandomPassKey(); }
  static uint32_t getPassKey() { return ble_pin_; }
  static void regenPassKeyOnConnect(bool enable = false) {}
  static void setForceAuthentication(bool force) { ble_no_pairing_(); }
  static void waitForAuthenticationComplete(uint32_t timeoutMs = 10000) {}
};
enum { ESP_LE_AUTH_NO_BOND = 0, ESP_LE_AUTH_BOND = 1, ESP_LE_AUTH_REQ_MITM = 4, ESP_LE_AUTH_REQ_BOND_MITM = 5, ESP_LE_AUTH_REQ_SC_ONLY = 8, ESP_LE_AUTH_REQ_SC_BOND = 9, ESP_LE_AUTH_REQ_SC_MITM = 12, ESP_LE_AUTH_REQ_SC_MITM_BOND = 13 };
enum { ESP_IO_CAP_OUT = 0, ESP_IO_CAP_IO = 1, ESP_IO_CAP_IN = 2, ESP_IO_CAP_NONE = 3, ESP_IO_CAP_KBDISP = 4 };
enum { ESP_BLE_ENC_KEY_MASK = 1, ESP_BLE_ID_KEY_MASK = 2 };
enum { ESP_BLE_SEC_ENCRYPT = 1, ESP_BLE_SEC_ENCRYPT_NO_MITM = 2, ESP_BLE_SEC_ENCRYPT_MITM = 3 };

class BLEDescriptorCallbacks {
 public:
  virtual ~BLEDescriptorCallbacks() {}
  virtual void onRead(BLEDescriptor* pDescriptor) {}
  virtual void onWrite(BLEDescriptor* pDescriptor) {}
};
class BLEDescriptor {
 public:
  void* n_;
  BLECharacteristic* c_;
  BLEDescriptorCallbacks* calls_;
  BLEDescriptor(const char* uuid, uint16_t max_len = 100) : BLEDescriptor(BLEUUID(uuid), max_len) {}
  BLEDescriptor(BLEUUID uuid, uint16_t max_len = 100) : c_(nullptr), calls_(nullptr) { n_ = ble_desc_(this, uuid.u_, 10, max_len); }
  virtual ~BLEDescriptor() {}
  uint16_t getHandle() { return ble_handle_(n_); }
  size_t getLength() { return ble_get_(n_).length(); }
  BLEUUID getUUID() { return BLEUUID(ble_uuid_at_(n_)); }
  uint8_t* getValue() { return ble_memory_(ble_get_(n_)); }
  BLECharacteristic* getCharacteristic() { return c_; }
  void setAccessPermissions(uint16_t perm) { ble_permit_(perm); ble_flag_(n_, 2, perm & ESP_GATT_PERM_READ); ble_flag_(n_, 8, perm & ESP_GATT_PERM_WRITE); }
  void setCallbacks(BLEDescriptorCallbacks* pCallbacks) { calls_ = pCallbacks; }
  void setValue(const uint8_t* data, size_t size) { ble_set_(n_, ble_bytes_(data, size)); }
  void setValue(String value) { ble_set_(n_, value); }
  String toString() { return "UUID: " + getUUID().toString() + ", handle: 0x" + ble_number_(getHandle(), 4); }
};
class BLE2902 : public BLEDescriptor {
  void bit_(uint8_t bit, bool on) { uint8_t v[2] = {(uint8_t)(on ? getValue()[0] | bit : getValue()[0] & ~bit), 0}; setValue(v, 2); }
 public:
  BLE2902() : BLEDescriptor(BLEUUID((uint16_t)0x2902), 2) { uint8_t v[2] = {0, 0}; setValue(v, 2); }
  bool getNotifications() { return (getValue()[0] & 1) != 0; }
  bool getIndications() { return (getValue()[0] & 2) != 0; }
  void setNotifications(bool flag) { bit_(1, flag); }
  void setIndications(bool flag) { bit_(2, flag); }
};
class BLE2901 : public BLEDescriptor {
 public:
  BLE2901() : BLEDescriptor(BLEUUID((uint16_t)0x2901)) {}
  void setDescription(String desc) { setValue(desc); }
};
class BLE2904 : public BLEDescriptor {
  uint8_t v_[7];
  void put_(int i, uint8_t v) { v_[i] = v; setValue(v_, 7); }
 public:
  static const uint8_t FORMAT_BOOLEAN = 1; static const uint8_t FORMAT_UINT2 = 2; static const uint8_t FORMAT_UINT4 = 3; static const uint8_t FORMAT_UINT8 = 4; static const uint8_t FORMAT_UINT12 = 5;
  static const uint8_t FORMAT_UINT16 = 6; static const uint8_t FORMAT_UINT24 = 7; static const uint8_t FORMAT_UINT32 = 8; static const uint8_t FORMAT_UINT48 = 9; static const uint8_t FORMAT_UINT64 = 10; static const uint8_t FORMAT_UINT128 = 11;
  static const uint8_t FORMAT_SINT8 = 12; static const uint8_t FORMAT_SINT12 = 13; static const uint8_t FORMAT_SINT16 = 14; static const uint8_t FORMAT_SINT24 = 15; static const uint8_t FORMAT_SINT32 = 16; static const uint8_t FORMAT_SINT48 = 17;
  static const uint8_t FORMAT_SINT64 = 18; static const uint8_t FORMAT_SINT128 = 19; static const uint8_t FORMAT_FLOAT32 = 20; static const uint8_t FORMAT_FLOAT64 = 21; static const uint8_t FORMAT_SFLOAT16 = 22; static const uint8_t FORMAT_SFLOAT32 = 23;
  static const uint8_t FORMAT_IEEE20601 = 24; static const uint8_t FORMAT_UTF8 = 25; static const uint8_t FORMAT_UTF16 = 26; static const uint8_t FORMAT_OPAQUE = 27; static const uint8_t FORMAT_MEDASN1 = 28;
  BLE2904() : BLEDescriptor(BLEUUID((uint16_t)0x2904), 7) { for (int i = 0; i < 7; i++) v_[i] = 0; v_[4] = 1; setValue(v_, 7); }
  void setFormat(uint8_t format) { put_(0, format); }
  void setExponent(int8_t exponent) { put_(1, exponent); }
  void setUnit(uint16_t unit) { v_[2] = unit & 255; put_(3, unit >> 8); }
  void setNamespace(uint8_t namespace_value) { put_(4, namespace_value); }
  void setDescription(uint16_t description) { v_[5] = description & 255; put_(6, description >> 8); }
};

class BLECharacteristicCallbacks {
 public:
  enum Status { SUCCESS_INDICATE, SUCCESS_NOTIFY, ERROR_INDICATE_DISABLED, ERROR_NOTIFY_DISABLED, ERROR_GATT, ERROR_NO_CLIENT, ERROR_NO_SUBSCRIBER, ERROR_INDICATE_TIMEOUT, ERROR_INDICATE_FAILURE };
  virtual ~BLECharacteristicCallbacks() {}
  virtual void onRead(BLECharacteristic* pCharacteristic) {}
  virtual void onWrite(BLECharacteristic* pCharacteristic) {}
  virtual void onRead(BLECharacteristic* pCharacteristic, BLEPeer_* param) { onRead(pCharacteristic); }
  virtual void onWrite(BLECharacteristic* pCharacteristic, BLEPeer_* param) { onWrite(pCharacteristic); }
  virtual void onNotify(BLECharacteristic* pCharacteristic) {}
  virtual void onStatus(BLECharacteristic* pCharacteristic, Status s, uint32_t code) {}
#if !defined(CONFIG_BLUEDROID_ENABLED)
  virtual void onSubscribe(BLECharacteristic* pCharacteristic, BLEPeer_* desc, uint16_t subValue) {}
#endif
};

class BLECharacteristic {
  void flag_(uint32_t property, bool value) { ble_flag_(n_, bits_(property), value); }
  static int bits_(uint32_t p) {
#if defined(CONFIG_BLUEDROID_ENABLED)
    return (p & 1 ? 2 : 0) | (p & 2 ? 8 : 0) | (p & 4 ? 16 : 0) | (p & 8 ? 1 : 0) | (p & 16 ? 32 : 0) | (p & 32 ? 4 : 0);
#else
    if (p & ~0x3f) ble_no_pairing_();
    return p & 0x3f;
#endif
  }
 public:
#if defined(CONFIG_BLUEDROID_ENABLED)
  static const uint32_t PROPERTY_READ = 1 << 0;
  static const uint32_t PROPERTY_WRITE = 1 << 1;
  static const uint32_t PROPERTY_NOTIFY = 1 << 2;
  static const uint32_t PROPERTY_BROADCAST = 1 << 3;
  static const uint32_t PROPERTY_INDICATE = 1 << 4;
  static const uint32_t PROPERTY_WRITE_NR = 1 << 5;
  // They only mean something to NimBLE. Bluedroid looks at setAccessPermissions.
  static const uint32_t PROPERTY_READ_ENC = 0; static const uint32_t PROPERTY_READ_AUTHEN = 0; static const uint32_t PROPERTY_READ_AUTHOR = 0;
  static const uint32_t PROPERTY_WRITE_ENC = 0; static const uint32_t PROPERTY_WRITE_AUTHEN = 0; static const uint32_t PROPERTY_WRITE_AUTHOR = 0;
#else
  static const uint32_t PROPERTY_BROADCAST = 0x01;
  static const uint32_t PROPERTY_READ = 0x02;
  static const uint32_t PROPERTY_WRITE_NR = 0x04;
  static const uint32_t PROPERTY_WRITE = 0x08;
  static const uint32_t PROPERTY_NOTIFY = 0x10;
  static const uint32_t PROPERTY_INDICATE = 0x20;
  static const uint32_t PROPERTY_READ_ENC = 0x200; static const uint32_t PROPERTY_READ_AUTHEN = 0x400; static const uint32_t PROPERTY_READ_AUTHOR = 0x800;
  static const uint32_t PROPERTY_WRITE_ENC = 0x1000; static const uint32_t PROPERTY_WRITE_AUTHEN = 0x2000; static const uint32_t PROPERTY_WRITE_AUTHOR = 0x4000;
#endif
  static const uint32_t indicationTimeout = 1000;
  void* n_;
  uint32_t p_;
  BLEService* s_;
  BLECharacteristicCallbacks* calls_;
  BLECharacteristic(const char* uuid, uint32_t properties = 0) : BLECharacteristic(BLEUUID(uuid), properties) {}
  BLECharacteristic(BLEUUID uuid, uint32_t properties = 0) : p_(properties), s_(nullptr), calls_(nullptr) {
    n_ = ble_char_(this, uuid.u_, bits_(properties), 512);
#if !defined(CONFIG_BLUEDROID_ENABLED)
    if (properties & (PROPERTY_NOTIFY | PROPERTY_INDICATE)) addDescriptor(new BLE2902());
#endif
  }
  virtual ~BLECharacteristic() {}
  void addDescriptor(BLEDescriptor* pDescriptor) { pDescriptor->c_ = this; ble_add_desc_(n_, pDescriptor->n_); }
  BLEDescriptor* getDescriptorByUUID(const char* descriptorUUID) { return getDescriptorByUUID(BLEUUID(descriptorUUID)); }
  BLEDescriptor* getDescriptorByUUID(BLEUUID descriptorUUID) { return (BLEDescriptor*)ble_desc_of_(n_, descriptorUUID.u_); }
  BLEUUID getUUID() { return BLEUUID(ble_uuid_at_(n_)); }
  String getValue() { return ble_get_(n_); }
  uint8_t* getData() { return ble_memory_(ble_get_(n_)); }
  size_t getLength() { return ble_get_(n_).length(); }
  uint16_t getHandle() { return ble_handle_(n_); }
  uint32_t getProperties() { return p_; }
  BLEService* getService() { return s_; }
  void tell_(bool sure) {
    if (calls_) calls_->onNotify(this);
    int said = ble_notify_(n_, sure, indicationTimeout);
    if (calls_) calls_->onStatus(this, (BLECharacteristicCallbacks::Status)said, 0);
  }
  void indicate() { tell_(true); }
  void notify(bool is_notification = true) { tell_(!is_notification); }
  void setCallbacks(BLECharacteristicCallbacks* pCallbacks) { calls_ = pCallbacks; }
  void setAccessPermissions(uint16_t perm) { ble_permit_(perm); }
  void setBroadcastProperty(bool value) { flag_(PROPERTY_BROADCAST, value); }
  void setIndicateProperty(bool value) { flag_(PROPERTY_INDICATE, value); }
  void setNotifyProperty(bool value) { flag_(PROPERTY_NOTIFY, value); }
  void setReadProperty(bool value) { flag_(PROPERTY_READ, value); }
  void setWriteProperty(bool value) { flag_(PROPERTY_WRITE, value); }
  void setWriteNoResponseProperty(bool value) { flag_(PROPERTY_WRITE_NR, value); }
  void setValue(const uint8_t* data, size_t size) { ble_set_(n_, ble_bytes_(data, size)); }
  void setValue(String value) { ble_set_(n_, value); }
  void setValue(uint16_t data16) { ble_set_(n_, ble_bytes_(&data16, 2)); }
  void setValue(uint32_t data32) { ble_set_(n_, ble_bytes_(&data32, 4)); }
  void setValue(int data32) { ble_set_(n_, ble_bytes_(&data32, 4)); }
  void setValue(float data32) { ble_set_(n_, ble_bytes_(&data32, 4)); }
  void setValue(double data64) { ble_set_(n_, ble_bytes_(&data64, 8)); }
  String toString() {
    int f = ble_flags_(n_);
    return "UUID: " + getUUID().toString() + ", handle : 0x" + ble_number_(getHandle(), 4) + " " + (f & 2 ? "Read " : "") + (f & 8 ? "Write " : "") + (f & 4 ? "WriteNoResponse " : "") + (f & 1 ? "Broadcast " : "") + (f & 16 ? "Notify " : "") + (f & 32 ? "Indicate " : "");
  }
};

class BLEService {
 public:
  void* n_;
  BLEServer* server_;
  BLEService(BLEUUID uuid) : server_(nullptr) { n_ = ble_service_(this, uuid.u_); }
  void addCharacteristic(BLECharacteristic* pCharacteristic) { pCharacteristic->s_ = this; ble_add_char_(n_, pCharacteristic->n_); }
  BLECharacteristic* createCharacteristic(const char* uuid, uint32_t properties) { return createCharacteristic(BLEUUID(uuid), properties); }
  BLECharacteristic* createCharacteristic(BLEUUID uuid, uint32_t properties) { BLECharacteristic* c = new BLECharacteristic(uuid, properties); addCharacteristic(c); return c; }
  BLECharacteristic* getCharacteristic(const char* uuid) { return getCharacteristic(BLEUUID(uuid)); }
  BLECharacteristic* getCharacteristic(BLEUUID uuid) { return (BLECharacteristic*)ble_char_of_(n_, uuid.u_); }
  BLEUUID getUUID() { return BLEUUID(ble_uuid_at_(n_)); }
  BLEServer* getServer() { return server_; }
  uint16_t getHandle() { return ble_start_of_(n_, false); }
  bool start() { return ble_start_(n_, true); }
  void stop() { ble_start_(n_, false); }
  void dump() {}
#if !defined(CONFIG_BLUEDROID_ENABLED)
  void removeCharacteristic(BLECharacteristic* pCharacteristic, bool deleteChr = false) { ble_drop_char_(n_, pCharacteristic->n_); }
#endif
  String toString() { return "UUID: " + getUUID().toString() + ", handle: 0x" + ble_number_(getHandle(), 4); }
};

class BLEServerCallbacks {
 public:
  virtual ~BLEServerCallbacks() {}
  virtual void onConnect(BLEServer* pServer) {}
  virtual void onDisconnect(BLEServer* pServer) {}
  virtual void onConnect(BLEServer* pServer, BLEPeer_* param) {}
  virtual void onDisconnect(BLEServer* pServer, BLEPeer_* param) {}
#if defined(CONFIG_BLUEDROID_ENABLED)
  virtual void onMtuChanged(BLEServer* pServer, BLEPeer_* param) {}
  virtual void onConnParamsUpdate(esp_bd_addr_t remote_bda, uint16_t interval, uint16_t latency, uint16_t timeout, int status) {}
#else
  virtual void onMtuChanged(BLEServer* pServer, BLEPeer_* desc, uint16_t mtu) {}
  virtual void onConnParamsUpdate(uint16_t conn_handle, uint16_t interval, uint16_t latency, uint16_t timeout, uint8_t status) {}
#endif
};

class BLEAdvertisementData {
  String p_;
  void add_(int kind, String bytes) { p_ = ble_piece_(p_, kind, bytes); }
  String two_(uint16_t v) { return ble_bytes_(&v, 2); }
 public:
  void setAppearance(uint16_t appearance) { add_(0x19, two_(appearance)); }
  void setCompleteServices(BLEUUID uuid) { add_(uuid.bitSize() == 16 ? 3 : uuid.bitSize() == 32 ? 5 : 7, ble_uuid_bytes_(uuid.u_)); }
  void setPartialServices(BLEUUID uuid) { add_(uuid.bitSize() == 16 ? 2 : uuid.bitSize() == 32 ? 4 : 6, ble_uuid_bytes_(uuid.u_)); }
  void setFlags(uint8_t flag) { add_(1, ble_bytes_(&flag, 1)); }
  void setManufacturerData(String data) { add_(0xff, data); }
  void setName(String name) { add_(9, name); }
  void setShortName(String name) { add_(8, name); }
  void setServiceData(BLEUUID uuid, String data) { add_(uuid.bitSize() == 16 ? 0x16 : uuid.bitSize() == 32 ? 0x20 : 0x21, ble_uuid_bytes_(uuid.u_) + data); }
  void setPreferredParams(uint16_t min, uint16_t max) { add_(0x12, two_(min) + two_(max)); }
  void addTxPower() { int8_t p = ble_power_(); add_(0x0a, ble_bytes_(&p, 1)); }
  void addData(String data) { p_ = ble_more_(p_, data); }
  void addData(char* data, size_t length) { p_ = ble_more_(p_, ble_bytes_(data, length)); }
  String getPayload() { return p_; }
};

class BLEAdvertising {
  uint16_t speed_[2] = {0, 0};
  void (*over_)(BLEAdvertising*) = nullptr;
  // Only NimBLE sends it. A number out of range takes it away.
  void prefer_(int i, uint16_t v) {
#if !defined(CONFIG_BLUEDROID_ENABLED)
    if (v < 0x0006 || v > 0x0c80) { ble_ad_piece_(0x12, ""); return; }
    speed_[i] = v;
    if (speed_[0] > speed_[1]) speed_[1 - i] = v;
    ble_ad_piece_(0x12, ble_bytes_(speed_, 4));
#endif
  }
 public:
  void end_() { if (over_) over_(this); }
  void addServiceUUID(const char* serviceUUID) { addServiceUUID(BLEUUID(serviceUUID)); }
  void addServiceUUID(BLEUUID serviceUUID) { ble_ad_uuid_(serviceUUID.u_, true); }
  bool removeServiceUUID(const char* serviceUUID) { return removeServiceUUID(BLEUUID(serviceUUID)); }
  bool removeServiceUUID(BLEUUID serviceUUID) { return ble_ad_uuid_(serviceUUID.u_, false); }
  bool removeServiceUUID(int index) { return ble_ad_uuid_out_(index); }
  void setAppearance(uint16_t appearance) { ble_ad_piece_(0x19, ble_bytes_(&appearance, 2)); }
#if defined(CONFIG_BLUEDROID_ENABLED)
  void setAdvertisementType(uint8_t adv_type) { ble_ad_set_(2, adv_type == ADV_TYPE_IND); }
#else
  void setAdvertisementType(uint8_t adv_type) { ble_ad_set_(2, adv_type != BLE_GAP_CONN_MODE_NON); }
#endif
  void setMinInterval(uint16_t mininterval) { ble_ad_set_(0, mininterval); }
  void setMaxInterval(uint16_t maxinterval) { ble_ad_set_(1, maxinterval); }
  bool setAdvertisementData(BLEAdvertisementData& advertisementData) { ble_ad_data_(advertisementData.getPayload(), false); return true; }
  bool setScanResponseData(BLEAdvertisementData& advertisementData) { ble_ad_data_(advertisementData.getPayload(), true); return true; }
  void setScanFilter(bool scanRequestWhitelistOnly, bool connectWhitelistOnly) { ble_filter_(scanRequestWhitelistOnly || connectWhitelistOnly); }
  void setMinPreferred(uint16_t mininterval) { prefer_(0, mininterval); }
  void setMaxPreferred(uint16_t maxinterval) { prefer_(1, maxinterval); }
  void setScanResponse(bool set) { ble_ad_answer_(set); }
#if defined(CONFIG_BLUEDROID_ENABLED)
  bool start() { return ble_ad_start_(0); }
#else
  bool start(uint32_t duration = 0, void (*advCompleteCB)(BLEAdvertising* pAdv) = nullptr) { over_ = advCompleteCB; return ble_ad_start_(duration * 1000); }
  void setName(String name) { ble_ad_name_(name); }
  void addTxPower() { int8_t p = ble_power_(); ble_ad_piece_(0x0a, ble_bytes_(&p, 1)); }
  bool isAdvertising() { return ble_ad_on_(); }
#endif
  bool stop() { return ble_ad_stop_(); }
  void reset() { speed_[0] = speed_[1] = 0; ble_ad_reset_(); }
};

class BLEServer {
  bool on_ = false;
 public:
  BLEServerCallbacks* calls_;
  BLEServer() : calls_(nullptr) {}
  uint32_t getConnectedCount() { return ble_count_(); }
  BLEService* createService(const char* uuid) { return createService(BLEUUID(uuid)); }
  BLEService* createService(BLEUUID uuid, uint32_t numHandles = 15, uint8_t inst_id = 0) { BLEService* s = new BLEService(uuid); s->server_ = this; return s; }
  BLEAdvertising* getAdvertising();
  void setCallbacks(BLEServerCallbacks* pCallbacks) { calls_ = pCallbacks; }
  void startAdvertising() { ble_ad_start_(0); }
  void removeService(BLEService* service) { ble_remove_(service->n_); }
  std::map<uint16_t, conn_status_t> getPeerDevices(bool client) {
    std::map<uint16_t, conn_status_t> all;
    for (int i = 0, id; (id = ble_peers_(i)) >= 0; i++) { conn_status_t s = {this, true, (uint16_t)ble_link_(id, 1)}; all[id] = s; }
    return all;
  }
  BLEService* getServiceByUUID(const char* uuid) { return getServiceByUUID(BLEUUID(uuid)); }
  BLEService* getServiceByUUID(BLEUUID uuid) { return (BLEService*)ble_service_of_(uuid.u_); }
  void advertiseOnDisconnect(bool enable) { ble_again_(enable); }
  void start() { on_ = true; }
  bool isStarted() { return on_; }
  uint16_t getPeerMTU(uint16_t conn_id) { return ble_link_(conn_id, 1); }
  uint16_t getConnId() { return ble_last_(); }
#if defined(CONFIG_BLUEDROID_ENABLED)
  void disconnect(uint16_t connId) { ble_drop_(connId, 0x13); }
  bool requestConnParams(esp_bd_addr_t remote_bda, uint16_t minInterval, uint16_t maxInterval, uint16_t latency, uint16_t timeout) { return ble_pace_(minInterval, maxInterval); }
  void updateConnParams(esp_bd_addr_t remote_bda, uint16_t minInterval, uint16_t maxInterval, uint16_t latency, uint16_t timeout) { ble_pace_(minInterval, maxInterval); }
#else
  uint16_t getHandle() { return getConnId(); }
  int disconnect(uint16_t connId, uint8_t reason = 0x13) { int rc = ble_link_(connId, 0) ? 0 : 7; ble_drop_(connId, reason); return rc; }
  bool requestConnParams(uint16_t conn_handle, uint16_t minInterval, uint16_t maxInterval, uint16_t latency, uint16_t timeout) { return ble_pace_(minInterval, maxInterval); }
  void updateConnParams(uint16_t conn_handle, uint16_t minInterval, uint16_t maxInterval, uint16_t latency, uint16_t timeout) { ble_pace_(minInterval, maxInterval); }
#endif
};

class BLEAdvertisedDevice {
 public:
  void* n_;
  BLEAdvertisedDevice() : n_(nullptr) {}
  BLEAddress getAddress() { return BLEAddress(ble_found_(n_, 0, 0), ble_found_n_(n_, 6)); }
  uint8_t getAddressType() { return ble_found_n_(n_, 6); }
  uint16_t getAppearance() { return ble_found_n_(n_, 5); }
  String getManufacturerData() { return ble_found_(n_, 3, 0); }
  String getName() { return ble_found_(n_, 1, 0); }
  int getRSSI() { return ble_found_n_(n_, 0); }
  BLEScan* getScan();
  String getServiceData() { return getServiceData(0); }
  String getServiceData(int i) { return ble_found_(n_, 5, i); }
  BLEUUID getServiceDataUUID() { return getServiceDataUUID(0); }
  BLEUUID getServiceDataUUID(int i) { return BLEUUID(ble_found_(n_, 4, i)); }
  BLEUUID getServiceUUID() { return getServiceUUID(0); }
  BLEUUID getServiceUUID(int i) { return BLEUUID(ble_found_(n_, 2, i)); }
  int getServiceDataCount() { return ble_found_n_(n_, 2); }
  int getServiceDataUUIDCount() { return ble_found_n_(n_, 2); }
  int getServiceUUIDCount() { return ble_found_n_(n_, 1); }
  int8_t getTXPower() { return ble_found_n_(n_, 4); }
  uint8_t* getPayload() { return ble_memory_(ble_found_(n_, 6, 0)); }
  size_t getPayloadLength() { return ble_found_(n_, 6, 0).length(); }
  bool isAdvertisingService(BLEUUID uuid) { for (int i = 0; i < getServiceUUIDCount(); i++) if (getServiceUUID(i).equals(uuid)) return true; return false; }
  bool haveAppearance() { return ble_found_n_(n_, 10); }
  bool haveManufacturerData() { return ble_found_n_(n_, 3) > 0; }
  bool haveName() { return ble_found_n_(n_, 8); }
  bool haveRSSI() { return true; }
  bool haveServiceData() { return ble_found_n_(n_, 2) > 0; }
  bool haveServiceUUID() { return ble_found_n_(n_, 1) > 0; }
  bool haveTXPower() { return ble_found_n_(n_, 9); }
  bool isConnectable() { return ble_found_n_(n_, 7) == 0; }
  bool isScannable() { return ble_found_n_(n_, 7) != 3; }
  bool isLegacyAdvertisement() { return true; }
  uint8_t getAdvType() { return ble_found_n_(n_, 7); }
  ble_frame_type_t getFrameType() {
    for (int i = 0; i < getServiceDataCount(); i++) if (getServiceDataUUID(i).equals(BLEUUID((uint16_t)0xfeaa)) && getServiceData(i).length()) {
      uint8_t kind = getServiceData(i)[0];
      return kind == 0x00 ? BLE_EDDYSTONE_UUID_FRAME : kind == 0x10 ? BLE_EDDYSTONE_URL_FRAME : kind == 0x20 ? BLE_EDDYSTONE_TLM_FRAME : BLE_UNKNOWN_FRAME;
    }
    return BLE_UNKNOWN_FRAME;
  }
  String toString() {
    String res = "Name: " + getName() + ", Address: " + getAddress().toString();
    if (haveAppearance()) res += ", appearance: " + String(getAppearance());
    if (haveManufacturerData()) res += ", manufacturer data: " + ble_hex_(getManufacturerData());
    for (int i = 0; i < getServiceUUIDCount(); i++) res += ", serviceUUID: " + getServiceUUID(i).toString();
    if (haveTXPower()) res += ", txPower: " + String((int)getTXPower());
    res += ", rssi: " + String(getRSSI());
    for (int i = 0; i < getServiceDataCount(); i++) res += ", serviceData: " + getServiceData(i);
    return res;
  }
};
class BLEAdvertisedDeviceCallbacks {
 public:
  virtual ~BLEAdvertisedDeviceCallbacks() {}
  virtual void onResult(BLEAdvertisedDevice advertisedDevice) = 0;
};

class BLEScanResults {
 public:
  void dump() { for (int i = 0; i < getCount(); i++) Serial.println("- " + getDevice(i).toString()); }
  int getCount() { return ble_results_(); }
  BLEAdvertisedDevice getDevice(uint32_t i) { BLEAdvertisedDevice d; d.n_ = ble_result_(i, true); return d; }
};
class BLEScan {
 public:
  BLEAdvertisedDeviceCallbacks* calls_ = nullptr;
  void (*over_)(BLEScanResults) = nullptr;
  BLEScanResults r_;
  void setActiveScan(bool active) { ble_ear_(0, active); }
  void setAdvertisedDeviceCallbacks(BLEAdvertisedDeviceCallbacks* pAdvertisedDeviceCallbacks, bool wantDuplicates = false, bool shouldParse = true) {
    calls_ = pAdvertisedDeviceCallbacks;
    ble_ear_(3, wantDuplicates);
    ble_ear_(4, !wantDuplicates || !calls_);
    ble_ear_(5, calls_ != nullptr);
  }
  void setInterval(uint16_t intervalMSecs) { ble_ear_(1, intervalMSecs); }
  void setWindow(uint16_t windowMSecs) { ble_ear_(2, windowMSecs); }
  bool start(uint32_t duration, void (*scanCompleteCB)(BLEScanResults), bool is_continue = false) { over_ = scanCompleteCB; return ble_scan_(duration * 1000, is_continue); }
  BLEScanResults* start(uint32_t duration, bool is_continue = false) { over_ = nullptr; if (ble_scan_(duration * 1000, is_continue)) ble_scan_wait_(); return &r_; }
  bool stop() { return ble_scan_stop_(); }
  void erase(BLEAddress address) { ble_forget_(address.a_); }
  BLEScanResults* getResults() { return &r_; }
  void clearResults() { ble_forget_(""); }
  bool isScanning() { return ble_scanning_(); }
#if !defined(CONFIG_BLUEDROID_ENABLED)
  void setDuplicateFilter(bool enabled) { ble_ear_(3, !enabled); }
  void clearDuplicateCache() {}
#endif
};

class BLERemoteDescriptor {
 public:
  void* n_;
  BLERemoteCharacteristic* c_;
  BLERemoteDescriptor(void* n, BLERemoteCharacteristic* c) : n_(n), c_(c) { ble_own_(n, this); }
  uint16_t getHandle() { return ble_handle_(n_); }
  BLERemoteCharacteristic* getRemoteCharacteristic() { return c_; }
  BLEUUID getUUID() { return BLEUUID(ble_uuid_at_(n_)); }
  String readValue() { return ble_read_(n_); }
  uint8_t readUInt8() { String v = readValue(); return v.length() >= 1 ? ble_memory_(v)[0] : 0; }
  uint16_t readUInt16() { String s = readValue(); if (s.length() < 2) return 0; uint8_t* v = ble_memory_(s); return v[0] | v[1] << 8; }
  uint32_t readUInt32() { String s = readValue(); if (s.length() < 4) return 0; uint8_t* v = ble_memory_(s); return v[0] | v[1] << 8 | v[2] << 16 | (uint32_t)v[3] << 24; }
  void setAuth(uint8_t auth) { if (auth) ble_no_pairing_(); }
  bool writeValue(uint8_t* data, size_t length, bool response = false) { return ble_write_(n_, ble_bytes_(data, length), response); }
  bool writeValue(String newValue, bool response = false) { return ble_write_(n_, newValue, response); }
  bool writeValue(uint8_t newValue, bool response = false) { return ble_write_(n_, ble_bytes_(&newValue, 1), response); }
  String toString() { return "handle: " + String(getHandle()) + ", uuid: " + getUUID().toString(); }
};

typedef std::function<void(BLERemoteCharacteristic* pBLERemoteCharacteristic, uint8_t* pData, size_t length, bool isNotify)> notify_callback;
class BLEUtils {
 public:
  static String characteristicPropertiesToString(uint8_t prop) {
    String s = "broadcast: " + String(prop & 1) + ", read: " + String(prop >> 1 & 1) + ", write_nr: " + String(prop >> 2 & 1) + ", write: " + String(prop >> 3 & 1) + ", notify: " + String(prop >> 4 & 1) + ", indicate: " + String(prop >> 5 & 1);
#if defined(CONFIG_BLUEDROID_ENABLED)
    return s + ", auth: " + String(prop >> 6 & 1);
#else
    return s + ", auth_sign_write: " + String(prop >> 6 & 1) + ", extended: " + String(prop >> 7 & 1);
#endif
  }
  static String buildPrintData(uint8_t* source, size_t length) { String s; for (size_t i = 0; i < length; i++) s += isprint(source[i]) ? (char)source[i] : '.'; return s; }
};
class BLERemoteCharacteristic {
  std::map<std::string, BLERemoteDescriptor*> d_;
  String v_;
 public:
  void* n_;
  BLERemoteService* s_;
  notify_callback call_;
  BLERemoteCharacteristic(void* n, BLERemoteService* s) : n_(n), s_(s), call_(nullptr) {
    ble_own_(n, this);
    void* d;
    for (int i = 0; (d = ble_part_(n_, "", i)); i++) { BLERemoteDescriptor* one = new BLERemoteDescriptor(d, this); d_[one->getUUID().toString().c_str()] = one; }
  }
  bool canBroadcast() { return ble_flags_(n_) & 1; }
  bool canIndicate() { return ble_flags_(n_) & 32; }
  bool canNotify() { return ble_flags_(n_) & 16; }
  bool canRead() { return ble_flags_(n_) & 2; }
  bool canWrite() { return ble_flags_(n_) & 8; }
  bool canWriteNoResponse() { return ble_flags_(n_) & 4; }
  BLERemoteDescriptor* getDescriptor(BLEUUID uuid) { void* d = ble_part_(n_, uuid.u_, 0); return d ? (BLERemoteDescriptor*)ble_owner_(d) : nullptr; }
  std::map<std::string, BLERemoteDescriptor*>* getDescriptors() { return &d_; }
  uint16_t getHandle() { return ble_handle_(n_); }
  BLERemoteService* getRemoteService() { return s_; }
  BLEUUID getUUID() { return BLEUUID(ble_uuid_at_(n_)); }
  String readValue() { v_ = ble_read_(n_); return v_; }
  uint8_t readUInt8() { return readValue().length() >= 1 ? ble_memory_(v_)[0] : 0; }
  uint16_t readUInt16() { if (readValue().length() < 2) return 0; uint8_t* v = ble_memory_(v_); return v[0] | v[1] << 8; }
  uint32_t readUInt32() { if (readValue().length() < 4) return 0; uint8_t* v = ble_memory_(v_); return v[0] | v[1] << 8 | v[2] << 16 | (uint32_t)v[3] << 24; }
  float readFloat() { if (readValue().length() < 4) return 0; float f; uint8_t* v = ble_memory_(v_); memcpy(&f, v, 4); return f; }
  uint8_t* readRawData() { return ble_memory_(v_); }
  void registerForNotify(notify_callback _callback, bool notifications = true, bool descriptorRequiresRegistration = true) {
    call_ = _callback;
    BLERemoteDescriptor* d = getDescriptor(BLEUUID((uint16_t)0x2902));
    if (!d || !descriptorRequiresRegistration) return;
    uint8_t val[2] = {(uint8_t)(!_callback ? 0 : notifications ? 1 : 2), 0};
    d->writeValue(val, 2, true);
  }
#if !defined(CONFIG_BLUEDROID_ENABLED)
  bool ask_(uint16_t val, bool response) { BLERemoteDescriptor* d = getDescriptor(BLEUUID((uint16_t)0x2902)); return d ? d->writeValue((uint8_t*)&val, 2, response) : true; }
  bool subscribe(bool notifications = true, notify_callback notifyCallback = nullptr, bool response = true) { call_ = notifyCallback; return ask_(notifications ? 1 : 2, response); }
  bool unsubscribe(bool response = true) { call_ = nullptr; return ask_(0, response); }
#endif
  bool writeValue(uint8_t* data, size_t length, bool response = false) { return ble_write_(n_, ble_bytes_(data, length), response); }
  bool writeValue(String newValue, bool response = false) { return ble_write_(n_, newValue, response); }
  bool writeValue(uint8_t newValue, bool response = false) { return ble_write_(n_, ble_bytes_(&newValue, 1), response); }
  void setAuth(uint8_t auth) { if (auth) ble_no_pairing_(); }
  String toString() { return "Characteristic: uuid: " + getUUID().toString() + ", handle: " + String(getHandle()) + " 0x" + ble_number_(getHandle(), 4) + ", props: " + BLEUtils::characteristicPropertiesToString(ble_flags_(n_)); }
};

class BLERemoteService {
  std::map<std::string, BLERemoteCharacteristic*> c_;
  std::map<uint16_t, BLERemoteCharacteristic*> h_;
 public:
  void* n_;
  BLEClient* client_;
  BLERemoteService(void* n, BLEClient* client) : n_(n), client_(client) {
    ble_own_(n, this);
    void* c;
    for (int i = 0; (c = ble_part_(n_, "", i)); i++) { BLERemoteCharacteristic* one = new BLERemoteCharacteristic(c, this); c_[one->getUUID().toString().c_str()] = one; h_[one->getHandle()] = one; }
  }
  BLERemoteCharacteristic* getCharacteristic(const char* uuid) { return getCharacteristic(BLEUUID(uuid)); }
  BLERemoteCharacteristic* getCharacteristic(BLEUUID uuid) { void* c = ble_part_(n_, uuid.u_, 0); return c ? (BLERemoteCharacteristic*)ble_owner_(c) : nullptr; }
  BLERemoteCharacteristic* getCharacteristic(uint16_t uuid) { return getCharacteristic(BLEUUID(uuid)); }
  std::map<std::string, BLERemoteCharacteristic*>* getCharacteristics() { return &c_; }
  std::map<uint16_t, BLERemoteCharacteristic*>* getCharacteristicsByHandle() { return &h_; }
  BLEClient* getClient() { return client_; }
  uint16_t getHandle() { return ble_start_of_(n_, false); }
  BLEUUID getUUID() { return BLEUUID(ble_uuid_at_(n_)); }
  String getValue(BLEUUID characteristicUuid) { BLERemoteCharacteristic* c = getCharacteristic(characteristicUuid); return c ? c->readValue() : String(""); }
  void setValue(BLEUUID characteristicUuid, String value) { BLERemoteCharacteristic* c = getCharacteristic(characteristicUuid); if (c) c->writeValue(value); }
  String toString() {
    int a = ble_start_of_(n_, false), b = ble_start_of_(n_, true);
    String s = "Service: uuid: " + getUUID().toString() + ", start_handle: " + String(a) + " 0x" + ble_number_(a, 4) + ", end_handle: " + String(b) + " 0x" + ble_number_(b, 4);
    for (auto& one : c_) s += "\\n" + one.second->toString();
    return s;
  }
};

class BLEClientCallbacks {
 public:
  virtual ~BLEClientCallbacks() {}
  virtual void onConnect(BLEClient* pClient) {}
  virtual void onDisconnect(BLEClient* pClient) {}
#if !defined(CONFIG_BLUEDROID_ENABLED)
  virtual bool onConnParamsUpdateRequest(BLEClient* pClient, const ble_gap_upd_params* params) { return true; }
#endif
};
std::map<int, BLEClient*> ble_clients_;
int ble_next_client_ = 0;
class BLEClient {
  std::map<std::string, BLERemoteService*> s_;
  int id_ = -1;
  int mine_;
  void look_() {
    if (id_ == ble_client_id_(n_) && s_.size()) return;
    s_.clear();
    id_ = ble_client_id_(n_);
    if (!ble_explore_(n_)) return;
    void* s;
    for (int i = 0; (s = ble_part_(n_, "", i)); i++) { BLERemoteService* one = new BLERemoteService(s, this); s_[one->getUUID().toString().c_str()] = one; }
  }
 public:
  void* n_;
  BLEClientCallbacks* calls_;
  BLEClient() : calls_(nullptr) { n_ = ble_client_(this); mine_ = ble_next_client_++; ble_clients_[mine_] = this; }
  ~BLEClient() { ble_clients_.erase(mine_); ble_client_gone_(n_); }
  bool connect(BLEAdvertisedDevice* device) { return connect(device->getAddress()); }
  bool connect(BLEAddress address, uint8_t type = 0xFF, uint32_t timeoutMs = 30000) { if (!isConnected()) s_.clear(); return ble_connect_(n_, address.a_, timeoutMs); }
  bool connectTimeout(BLEAdvertisedDevice* device, uint32_t timeoutMs = 30000) { return connect(device->getAddress(), 0xFF, timeoutMs); }
  int disconnect(uint8_t reason = 0x13) { ble_leave_(n_); return 0; }
  bool isConnected() { return ble_joined_(n_); }
  BLEAddress getPeerAddress() { return BLEAddress(ble_client_peer_(n_)); }
  int getRssi() { return isConnected() ? ble_link_(ble_client_id_(n_), 6) : 0; }
  std::map<std::string, BLERemoteService*>* getServices() { look_(); return &s_; }
  BLERemoteService* getService(const char* uuid) { return getService(BLEUUID(uuid)); }
  BLERemoteService* getService(BLEUUID uuid) { look_(); void* s = ble_part_(n_, uuid.u_, 0); return s ? (BLERemoteService*)ble_owner_(s) : nullptr; }
  String getValue(BLEUUID serviceUUID, BLEUUID characteristicUUID) { BLERemoteService* s = getService(serviceUUID); return s ? s->getValue(characteristicUUID) : String(""); }
  void setValue(BLEUUID serviceUUID, BLEUUID characteristicUUID, String value) { BLERemoteService* s = getService(serviceUUID); if (s) s->setValue(characteristicUUID, value); }
  void setClientCallbacks(BLEClientCallbacks* pClientCallbacks) { calls_ = pClientCallbacks; }
  bool secureConnection() { ble_no_pairing_(); return isConnected(); }
  bool updateConnParams(uint16_t minInterval, uint16_t maxInterval, uint16_t latency, uint16_t timeout) { ble_pace_(minInterval, maxInterval); return isConnected(); }
  uint16_t getConnId() { return ble_client_id_(n_); }
  uint16_t getMTU() { return isConnected() ? ble_link_(ble_client_id_(n_), 1) : 23; }
  bool setMTU(uint16_t mtu) { ble_set_mtu_(mtu); return true; }
  String toString() {
    String s = "peer address: " + getPeerAddress().toString() + "\\nServices:\\n";
    for (auto& one : s_) s += one.second->toString() + "\\n";
    return s;
  }
};

BLEServer* ble_server_one_ = nullptr;
BLEAdvertising ble_ad_one_;
BLEScan ble_scan_one_;
uint16_t ble_wish_ = 23;
enum class BLEStack { BLUEDROID, NIMBLE, UNKNOWN };
class BLEDevice {
 public:
  static bool init(String deviceName = "") { return ble_init_(deviceName, BLE_NIMBLE_, false); }
  static BLEServer* createServer() {
    if (!ble_on_()) { ble_check_(); return nullptr; }
    if (!ble_server_one_) ble_server_one_ = new BLEServer();
    return ble_server_one_;
  }
  static BLEServer* getServer() { return ble_server_one_; }
  static BLEClient* createClient() { ble_check_(); return new BLEClient(); }
  static BLEScan* getScan() { ble_check_(); return &ble_scan_one_; }
  static BLEAdvertising* getAdvertising() { ble_check_(); return &ble_ad_one_; }
  static void startAdvertising() { ble_ad_start_(0); }
  static void stopAdvertising() { ble_ad_stop_(); }
  static BLEAddress getAddress() { return BLEAddress(ble_address_()); }
  static String getDeviceName() { return ble_name_(); }
  static bool getInitialized() { return ble_on_(); }
  static void setPower(esp_power_level_t powerLevel, esp_ble_power_type_t powerType = ESP_BLE_PWR_TYPE_DEFAULT) { ble_set_power_(BLE_LEAST_ + 3 * (int)powerLevel); }
  static int getPower(esp_ble_power_type_t powerType = ESP_BLE_PWR_TYPE_DEFAULT) { return ble_on_() ? ble_power_() : -128; }
  static int setMTU(uint16_t mtu) { if (!ble_on_()) return -1; if (mtu < 23 || mtu > 517) return 0x102; ble_set_mtu_(mtu); ble_wish_ = mtu; return 0; }
  static uint16_t getMTU() { return ble_wish_; }
  static BLEStack getBLEStack() { return BLE_NIMBLE_ ? BLEStack::NIMBLE : BLEStack::BLUEDROID; }
  static bool isHostedBLE() { return false; }
  static void whiteListAdd(BLEAddress address) {}
  static void whiteListRemove(BLEAddress address) {}
  static BLEClient* getClientByID(uint16_t conn_id) { for (auto& one : ble_clients_) if (one.second->isConnected() && one.second->getConnId() == conn_id) return one.second; return nullptr; }
  static BLEClient* getClientByAddress(BLEAddress address) { for (auto& one : ble_clients_) if (one.second->isConnected() && one.second->getPeerAddress() == address) return one.second; return nullptr; }
  static std::map<uint16_t, conn_status_t> getPeerDevices(bool client) {
    std::map<uint16_t, conn_status_t> all;
    for (auto& one : ble_clients_) if (one.second->isConnected()) { conn_status_t s = {one.second, true, one.second->getMTU()}; all[one.second->getConnId()] = s; }
    return all;
  }
  static String getBLEStackString() {
#if defined(CONFIG_BLUEDROID_ENABLED)
    return "Bluedroid";
#else
    return "NimBLE";
#endif
  }
  static String toString() { return "BD Address: " + getAddress().toString(); }
  static void deinit(bool release_memory = false) { ble_deinit_(); ble_server_one_ = nullptr; }
  static String getValue(BLEAddress bdAddress, BLEUUID serviceUUID, BLEUUID characteristicUUID) { BLEClient* c = createClient(); c->connect(bdAddress); String v = c->getValue(serviceUUID, characteristicUUID); c->disconnect(); return v; }
  static void setValue(BLEAddress bdAddress, BLEUUID serviceUUID, BLEUUID characteristicUUID, String value) { BLEClient* c = createClient(); c->connect(bdAddress); c->setValue(serviceUUID, characteristicUUID, value); c->disconnect(); }
  static void setSecurityCallbacks(BLESecurityCallbacks* pCallbacks) { ble_no_pairing_(); }
  static void setEncryptionLevel(int level) { ble_no_pairing_(); }
};
BLEAdvertising* BLEServer::getAdvertising() { return &ble_ad_one_; }
BLEScan* BLEAdvertisedDevice::getScan() { return &ble_scan_one_; }

void ble_on_connect_(int conn) {
  ble_in_();
  BLEPeer_ p;
  ble_fill_(&p, conn, 0);
  if (ble_server_one_ && ble_server_one_->calls_) { ble_server_one_->calls_->onConnect(ble_server_one_); ble_server_one_->calls_->onConnect(ble_server_one_, &p); }
  ble_out_();
}
void ble_on_disconnect_(int conn, int reason) {
  ble_in_();
  BLEPeer_ p;
  ble_fill_(&p, conn, reason);
  if (ble_server_one_ && ble_server_one_->calls_) { ble_server_one_->calls_->onDisconnect(ble_server_one_); ble_server_one_->calls_->onDisconnect(ble_server_one_, &p); }
  ble_out_();
}
void ble_on_mtu_(int conn, int mtu) {
  ble_in_();
  BLEPeer_ p;
  ble_fill_(&p, conn, 0);
#if defined(CONFIG_BLUEDROID_ENABLED)
  if (ble_server_one_ && ble_server_one_->calls_) ble_server_one_->calls_->onMtuChanged(ble_server_one_, &p);
#else
  if (ble_server_one_ && ble_server_one_->calls_) ble_server_one_->calls_->onMtuChanged(ble_server_one_, &p, mtu);
#endif
  ble_out_();
}
void ble_on_read_(BLECharacteristic* c, int conn) {
  ble_in_();
  if (c->calls_) { BLEPeer_ p; ble_fill_(&p, conn, 0); c->calls_->onRead(c, &p); }
  ble_out_();
}
void ble_on_write_(BLECharacteristic* c, int conn) {
  ble_in_();
  if (c->calls_) {
    BLEPeer_ p;
    ble_fill_(&p, conn, 0);
#if defined(CONFIG_BLUEDROID_ENABLED)
    p.write.handle = c->getHandle(); p.write.len = c->getLength(); p.write.value = c->getData();
#endif
    c->calls_->onWrite(c, &p);
  }
  ble_out_();
}
void ble_on_subscribe_(BLECharacteristic* c, int conn, int how) {
  ble_in_();
#if !defined(CONFIG_BLUEDROID_ENABLED)
  if (c->calls_) { BLEPeer_ p; ble_fill_(&p, conn, 0); c->calls_->onSubscribe(c, &p, how); }
#endif
  ble_out_();
}
void ble_on_desc_(BLEDescriptor* d, int conn, bool wrote) {
  ble_in_();
  if (d->calls_) { if (wrote) d->calls_->onWrite(d); else d->calls_->onRead(d); }
  ble_out_();
}
void ble_on_ad_end_() { ble_in_(); ble_ad_one_.end_(); ble_out_(); }
void ble_on_result_(void* device) {
  ble_in_();
  if (ble_scan_one_.calls_) { BLEAdvertisedDevice d; d.n_ = device; ble_scan_one_.calls_->onResult(d); }
  ble_out_();
}
void ble_on_scan_end_(int reason) { ble_in_(); if (ble_scan_one_.over_) ble_scan_one_.over_(ble_scan_one_.r_); ble_out_(); }
void ble_on_client_(BLEClient* c, int what, int reason) {
  ble_in_();
  if (c->calls_ && what == 1) c->calls_->onConnect(c);
  if (c->calls_ && what == 0) c->calls_->onDisconnect(c);
  ble_out_();
}
void ble_on_notify_(BLERemoteCharacteristic* c, uint8_t* data, size_t length, bool isNotify) { ble_in_(); if (c->call_) c->call_(c, data, length, isNotify); ble_out_(); }
`;

export const ESP32_BLE: Library = {
  functions: {
    ...BLE_FUNCTIONS,
  },
  code: CODE,
  needs: ['map', 'string', 'functional', 'esp_err.h'],
};
