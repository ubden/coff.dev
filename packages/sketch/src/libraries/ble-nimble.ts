import type { Library } from '../library.ts';
import { BLE_FUNCTIONS } from './ble-core.ts';

/** NimBLE-Arduino, version 2: smaller than the library of the core, and nearly the same. Its texts are std::string. */
const CODE = `
enum NIMBLE_PROPERTY { READ = 0x0002, READ_ENC = 0x0200, READ_AUTHEN = 0x0400, READ_AUTHOR = 0x0800, WRITE = 0x0008, WRITE_NR = 0x0004, WRITE_ENC = 0x1000, WRITE_AUTHEN = 0x2000, WRITE_AUTHOR = 0x4000, BROADCAST = 0x0001, NOTIFY = 0x0010, INDICATE = 0x0020 };
enum { BLE_ADDR_PUBLIC = 0, BLE_ADDR_RANDOM = 1, BLE_HS_CONN_HANDLE_NONE = 0xffff, BLE_ERR_REM_USER_CONN_TERM = 0x13, BLE_HS_EDONE = 14, BLE_ATT_ATTR_MAX_LEN = 512 };
enum { BLE_GAP_CONN_MODE_NON = 0, BLE_GAP_CONN_MODE_DIR = 1, BLE_GAP_CONN_MODE_UND = 2, BLE_GAP_DISC_MODE_NON = 0, BLE_GAP_DISC_MODE_LTD = 1, BLE_GAP_DISC_MODE_GEN = 2 };
enum { BLE_HS_ADV_F_DISC_LTD = 1, BLE_HS_ADV_F_DISC_GEN = 2, BLE_HS_ADV_F_BREDR_UNSUP = 4 };
enum { BLE_SM_PAIR_AUTHREQ_BOND = 1, BLE_SM_PAIR_AUTHREQ_MITM = 4, BLE_SM_PAIR_AUTHREQ_SC = 8, BLE_SM_PAIR_KEY_DIST_ENC = 1, BLE_SM_PAIR_KEY_DIST_ID = 2, BLE_SM_PAIR_KEY_DIST_SIGN = 4, BLE_SM_PAIR_KEY_DIST_LINK = 8 };
enum { NIMBLE_MAX_CONNECTIONS = 3, BLE_HS_FOREVER = 2147483647 };
enum { BLE_HS_IO_DISPLAY_ONLY = 0, BLE_HS_IO_DISPLAY_YESNO = 1, BLE_HS_IO_KEYBOARD_ONLY = 2, BLE_HS_IO_NO_INPUT_OUTPUT = 3, BLE_HS_IO_KEYBOARD_DISPLAY = 4 };
class NimBLEDevice; class NimBLEServer; class NimBLEService; class NimBLECharacteristic; class NimBLEDescriptor; class NimBLEAdvertising; class NimBLEScan; class NimBLEScanResults; class NimBLEAdvertisedDevice;
class NimBLEClient; class NimBLERemoteService; class NimBLERemoteCharacteristic; class NimBLERemoteDescriptor;
std::string ble_std_(String bytes) { return std::string((const char*)ble_memory_(bytes), bytes.length()); }
String ble_str_(const std::string& bytes) { return ble_bytes_(bytes.data(), bytes.size()); }
String ble_list_(const std::vector<uint8_t>& bytes) { return ble_bytes_(bytes.data(), bytes.size()); }
std::vector<uint8_t> ble_vec_(String bytes) { uint8_t* p = ble_memory_(bytes); return std::vector<uint8_t>(p, p + bytes.length()); }

class NimBLEUUID {
 public:
  String u_;
  NimBLEUUID() {}
  NimBLEUUID(const char* uuid) : u_(ble_uuid_(uuid)) {}
  NimBLEUUID(const std::string& uuid) : u_(ble_uuid_(uuid.c_str())) {}
  NimBLEUUID(uint16_t uuid) : u_(ble_uuid_of_(uuid, 4)) {}
  NimBLEUUID(uint32_t uuid) : u_(ble_uuid_of_(uuid, 8)) {}
  NimBLEUUID(const uint8_t* pData, size_t size) : u_(ble_uuid_from_(pData, size, false)) {}
  NimBLEUUID(uint32_t first, uint16_t second, uint16_t third, uint64_t fourth) : u_(ble_uuid_hex_(ble_uuid_of_(first, 8) + ble_uuid_of_(second, 4) + ble_uuid_of_(third, 4) + ble_uuid_of_(fourth >> 32, 8) + ble_uuid_of_(fourth, 8))) {}
  uint8_t bitSize() const { return u_.length() == 4 ? 16 : u_.length() == 8 ? 32 : u_.length() ? 128 : 0; }
  const uint8_t* getValue() const { return ble_memory_(ble_uuid_bytes_(u_)); }
  bool equals(const NimBLEUUID& uuid) const { return ble_same_(u_, uuid.u_); }
  bool operator==(const NimBLEUUID& uuid) const { return ble_same_(u_, uuid.u_); }
  bool operator!=(const NimBLEUUID& uuid) const { return !ble_same_(u_, uuid.u_); }
  const NimBLEUUID& to128() { if (u_.length()) u_ = ble_wide_(u_); return *this; }
  const NimBLEUUID& to16() { u_ = ble_short_(u_); return *this; }
  const NimBLEUUID& reverseByteOrder() { u_ = ble_uuid_from_(getValue(), bitSize() / 8, true); return *this; }
  std::string toString() const { return ble_std_(u_.length() > 8 || !u_.length() ? u_ : "0x" + u_); }
  operator std::string() const { return toString(); }
  static NimBLEUUID fromString(const std::string& uuid) { NimBLEUUID out; out.u_ = ble_uuid_hex_(uuid.c_str()); return out; }
};

class NimBLEAddress {
 public:
  String a_;
  uint8_t t_;
  NimBLEAddress() : a_("00:00:00:00:00:00"), t_(0) {}
  NimBLEAddress(const std::string& stringAddress, uint8_t type) : a_(ble_mac_(stringAddress.c_str())), t_(type) {}
  NimBLEAddress(const uint8_t* address, uint8_t type) : a_(ble_mac_from_(address, false)), t_(type) {}
  NimBLEAddress(const uint64_t& address, uint8_t type) : a_(ble_mac_from_((const uint8_t*)&address, true)), t_(type) {}
  bool isPublic() const { return t_ == 0; }
  bool isRpa() const { return t_ == 1 && getVal()[5] >> 6 == 1; }
  bool isNrpa() const { return t_ == 1 && getVal()[5] >> 6 == 0; }
  bool isStatic() const { return t_ == 1 && getVal()[5] >> 6 == 3; }
  const NimBLEAddress& reverseByteOrder() { a_ = ble_mac_from_(getVal(), false); return *this; }
  bool isNull() const { return a_ == "00:00:00:00:00:00"; }
  bool equals(const NimBLEAddress& otherAddress) const { return a_ == otherAddress.a_ && t_ == otherAddress.t_; }
  bool operator==(const NimBLEAddress& rhs) const { return equals(rhs); }
  bool operator!=(const NimBLEAddress& rhs) const { return !equals(rhs); }
  uint8_t getType() const { return t_; }
  const uint8_t* getVal() const { uint8_t* to = new uint8_t[6]; ble_mac_into_(a_, to, true); return to; }
  std::string toString() const { return ble_std_(a_); }
  operator std::string() const { return toString(); }
  operator uint64_t() const { uint64_t v = 0; const uint8_t* b = getVal(); for (int i = 5; i >= 0; i--) v = v << 8 | b[i]; return v; }
};

class NimBLEAttValue {
 public:
  String s_;
  NimBLEAttValue() {}
  NimBLEAttValue(const char* value) : s_(value) {}
  NimBLEAttValue(const std::string& value) : s_(ble_str_(value)) {}
  NimBLEAttValue(const String& value) : s_(value) {}
  NimBLEAttValue(const std::vector<uint8_t>& value) : s_(ble_list_(value)) {}
  NimBLEAttValue(const uint8_t* value, uint16_t len) : s_(ble_bytes_(value, len)) {}
  uint16_t max_size() const { return 512; }
  uint16_t capacity() const { return s_.length() > 20 ? s_.length() : 20; }
  const uint8_t* begin() const { return ble_memory_(s_); }
  bool setValue(const uint8_t* value, uint16_t len) { s_ = ble_bytes_(value, len); return true; }
  bool setValue(const char* value) { s_ = value; return true; }
  NimBLEAttValue& append(const uint8_t* value, uint16_t len) { s_ += ble_bytes_(value, len); return *this; }
  NimBLEAttValue& operator+=(const NimBLEAttValue& source) { s_ += source.s_; return *this; }
  uint16_t length() const { return s_.length(); }
  uint16_t size() const { return s_.length(); }
  const uint8_t* data() const { return ble_memory_(s_); }
  const char* c_str() const { return (const char*)ble_memory_(s_); }
  uint8_t operator[](int pos) const { return s_[pos]; }
  bool operator==(const NimBLEAttValue& source) const { return s_ == source.s_; }
  bool operator!=(const NimBLEAttValue& source) const { return s_ != source.s_; }
  operator std::string() const { return ble_std_(s_); }
  operator std::vector<uint8_t>() const { return ble_vec_(s_); }
  operator String() const { return s_; }
  template <typename T> T getValue(time_t* timestamp = nullptr, bool skipSizeCheck = false) const { T v{}; if (skipSizeCheck || s_.length() >= sizeof(T)) ble_into_(&v, sizeof(T), s_); return v; }
};

class NimBLEConnInfo {
 public:
  int id_;
  String who_;
  uint8_t kind_;
  bool outer_;
  uint16_t every_;
  uint16_t late_;
  uint16_t mtu_;
  NimBLEConnInfo(int id = 0) : id_(id), who_(ble_peer_(id)), kind_(ble_link_(id, 5)), outer_(!ble_link_(id, 4)), every_(ble_link_(id, 2)), late_(ble_link_(id, 3)), mtu_(ble_link_(id, 1)) {}
  NimBLEAddress getAddress() const { return NimBLEAddress(ble_std_(who_), kind_); }
  NimBLEAddress getIdAddress() const { return getAddress(); }
  uint16_t getConnHandle() const { return id_; }
  uint16_t getConnInterval() const { return every_; }
  uint16_t getConnTimeout() const { return late_; }
  uint16_t getConnLatency() const { return 0; }
  uint16_t getMTU() const { return mtu_; }
  bool isMaster() const { return !outer_; }
  bool isSlave() const { return outer_; }
  bool isBonded() const { return false; }
  bool isEncrypted() const { return false; }
  bool isAuthenticated() const { return false; }
  uint8_t getSecKeySize() const { return 0; }
  std::string toString() const {
    String s = "  Address: " + who_ + "\\n  ID Address: " + who_ + "\\n  Connection Handle: " + String(id_) + "\\n  Connection Interval: " + String(every_ * 1.25f, 1) + " ms\\n  Connection Timeout: " + String(late_ * 10) + " ms\\n  Connection Latency: 0\\n  MTU: " + String(mtu_) + " bytes\\n  Role: " + (outer_ ? "Slave" : "Master") + "\\n  Bonded: No\\n  Encrypted: No\\n  Authenticated: No\\n  Security Key Size: 0\\n";
    return ble_std_(s);
  }
};

int ble_plain_(uint32_t properties) { if (properties & ~0x3f) ble_no_pairing_(); return properties & 0x3f; }
struct ble_gap_upd_params { uint16_t itvl_min; uint16_t itvl_max; uint16_t latency; uint16_t supervision_timeout; uint16_t min_ce_len; uint16_t max_ce_len; };
class NimBLEDescriptorCallbacks {
 public:
  virtual ~NimBLEDescriptorCallbacks() {}
  virtual void onRead(NimBLEDescriptor* pDescriptor, NimBLEConnInfo& connInfo) {}
  virtual void onWrite(NimBLEDescriptor* pDescriptor, NimBLEConnInfo& connInfo) {}
};
class NimBLEDescriptor {
 public:
  void* n_;
  NimBLECharacteristic* c_;
  NimBLEDescriptorCallbacks* calls_;
  NimBLEDescriptor(NimBLEUUID uuid, uint16_t properties, uint16_t maxLen, NimBLECharacteristic* pCharacteristic = nullptr) : c_(pCharacteristic), calls_(nullptr) { n_ = ble_desc_(this, uuid.u_, ble_plain_(properties), maxLen); }
  uint16_t getHandle() const { return ble_handle_(n_); }
  NimBLEUUID getUUID() const { return NimBLEUUID(ble_std_(ble_uuid_at_(n_))); }
  NimBLECharacteristic* getCharacteristic() const { return c_; }
  void setCallbacks(NimBLEDescriptorCallbacks* pCallbacks) { calls_ = pCallbacks; }
  void setValue(const uint8_t* data, size_t size) { ble_set_(n_, ble_bytes_(data, size)); }
  void setValue(const char* str) { ble_set_(n_, str); }
  void setValue(const std::string& value) { ble_set_(n_, ble_str_(value)); }
  void setValue(const String& value) { ble_set_(n_, value); }
  void setValue(const std::vector<uint8_t>& vec) { ble_set_(n_, ble_list_(vec)); }
  template <typename T> void setValue(const T& val) { ble_set_(n_, ble_bytes_(&val, sizeof(T))); }
  size_t getLength() const { return ble_get_(n_).length(); }
  NimBLEAttValue getValue() const { NimBLEAttValue v; v.s_ = ble_get_(n_); return v; }
  template <typename T> T getValue(time_t* timestamp = nullptr, bool skipSizeCheck = false) const { return getValue().getValue<T>(timestamp, skipSizeCheck); }
  std::string toString() const { return "UUID: " + getUUID().toString() + ", handle: 0x" + ble_number_(getHandle(), 4).c_str(); }
};
class NimBLE2904 : public NimBLEDescriptor {
  uint8_t v_[7];
  void put_(int i, uint8_t v) { v_[i] = v; ble_set_(n_, ble_bytes_(v_, 7)); }
 public:
  static const uint8_t FORMAT_BOOLEAN = 1; static const uint8_t FORMAT_UINT2 = 2; static const uint8_t FORMAT_UINT4 = 3; static const uint8_t FORMAT_UINT8 = 4; static const uint8_t FORMAT_UINT12 = 5; static const uint8_t FORMAT_UINT16 = 6; static const uint8_t FORMAT_UINT24 = 7; static const uint8_t FORMAT_UINT32 = 8; static const uint8_t FORMAT_UINT48 = 9; static const uint8_t FORMAT_UINT64 = 10; static const uint8_t FORMAT_UINT128 = 11;
  static const uint8_t FORMAT_SINT8 = 12; static const uint8_t FORMAT_SINT12 = 13; static const uint8_t FORMAT_SINT16 = 14; static const uint8_t FORMAT_SINT24 = 15; static const uint8_t FORMAT_SINT32 = 16; static const uint8_t FORMAT_SINT48 = 17; static const uint8_t FORMAT_SINT64 = 18; static const uint8_t FORMAT_SINT128 = 19;
  static const uint8_t FORMAT_FLOAT32 = 20; static const uint8_t FORMAT_FLOAT64 = 21; static const uint8_t FORMAT_SFLOAT16 = 22; static const uint8_t FORMAT_SFLOAT32 = 23; static const uint8_t FORMAT_IEEE20601 = 24; static const uint8_t FORMAT_UTF8 = 25; static const uint8_t FORMAT_UTF16 = 26; static const uint8_t FORMAT_OPAQUE = 27; static const uint8_t FORMAT_MEDASN1 = 28;
  NimBLE2904(NimBLECharacteristic* pChr = nullptr) : NimBLEDescriptor(NimBLEUUID((uint16_t)0x2904), 2, 7, pChr) { for (int i = 0; i < 7; i++) v_[i] = 0; setNamespace(1); setUnit(0x2700); }
  void setFormat(uint8_t format) { put_(0, format); }
  void setExponent(int8_t exponent) { put_(1, exponent); }
  void setUnit(uint16_t unit) { v_[2] = unit & 255; put_(3, unit >> 8); }
  void setNamespace(uint8_t namespace_value) { put_(4, namespace_value); }
  void setDescription(uint16_t description) { v_[5] = description & 255; put_(6, description >> 8); }
};

class NimBLECharacteristicCallbacks {
 public:
  virtual ~NimBLECharacteristicCallbacks() {}
  virtual void onRead(NimBLECharacteristic* pCharacteristic, NimBLEConnInfo& connInfo) {}
  virtual void onWrite(NimBLECharacteristic* pCharacteristic, NimBLEConnInfo& connInfo) {}
  virtual void onStatus(NimBLECharacteristic* pCharacteristic, int code) {}
  virtual void onStatus(NimBLECharacteristic* pCharacteristic, NimBLEConnInfo& connInfo, int code) {}
  virtual void onSubscribe(NimBLECharacteristic* pCharacteristic, NimBLEConnInfo& connInfo, uint16_t subValue) {}
};
class NimBLECharacteristic {
  bool send_(bool sure, int to, String bytes, bool own) const {
    for (int i = 0, id; (id = ble_peers_(i)) >= 0; i++) {
      if (to != BLE_HS_CONN_HANDLE_NONE && to != id) continue;
      int said = ble_notify_to_(n_, sure, id, bytes, own);
      // Whoever has not asked for it gets nothing, and that is no mistake.
      if (said == 2 || said == 3 || said == 6) continue;
      if (said > 1) return false;
      if (calls_) { NimBLEConnInfo info(id); calls_->onStatus((NimBLECharacteristic*)this, said == 0 ? BLE_HS_EDONE : 0); calls_->onStatus((NimBLECharacteristic*)this, info, said == 0 ? BLE_HS_EDONE : 0); }
    }
    return true;
  }
 public:
  void* n_;
  NimBLEService* s_;
  uint32_t p_;
  NimBLECharacteristicCallbacks* calls_;
  NimBLECharacteristic(NimBLEUUID uuid, uint16_t properties = NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::WRITE, uint16_t maxLen = 512, NimBLEService* pService = nullptr) : s_(pService), p_(properties), calls_(nullptr) {
    n_ = ble_char_(this, uuid.u_, ble_plain_(properties), maxLen);
    if (properties & (NIMBLE_PROPERTY::NOTIFY | NIMBLE_PROPERTY::INDICATE)) ble_add_desc_(n_, ble_desc_(this, "2902", 10, 2));
  }
  uint16_t getHandle() const { return ble_handle_(n_); }
  NimBLEUUID getUUID() const { return NimBLEUUID(ble_std_(ble_uuid_at_(n_))); }
  uint16_t getProperties() const { return p_; }
  NimBLEService* getService() const { return s_; }
  void setCallbacks(NimBLECharacteristicCallbacks* pCallbacks) { calls_ = pCallbacks; }
  NimBLECharacteristicCallbacks* getCallbacks() const { return calls_; }
  NimBLEDescriptor* createDescriptor(NimBLEUUID uuid, uint32_t properties = NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::WRITE, uint16_t maxLen = 512) { NimBLEDescriptor* d = new NimBLEDescriptor(uuid, properties, maxLen, this); ble_add_desc_(n_, d->n_); return d; }
  NimBLE2904* create2904() { NimBLE2904* d = new NimBLE2904(this); ble_add_desc_(n_, d->n_); return d; }
  void addDescriptor(NimBLEDescriptor* pDescriptor) { pDescriptor->c_ = this; ble_add_desc_(n_, pDescriptor->n_); }
  NimBLEDescriptor* getDescriptorByUUID(NimBLEUUID uuid, uint16_t index = 0) const { return (NimBLEDescriptor*)ble_desc_of_(n_, uuid.u_); }
  void setValue(const uint8_t* data, size_t size) { ble_set_(n_, ble_bytes_(data, size)); }
  void setValue(const char* str) { ble_set_(n_, str); }
  void setValue(const std::string& value) { ble_set_(n_, ble_str_(value)); }
  void setValue(const String& value) { ble_set_(n_, value); }
  void setValue(const std::vector<uint8_t>& vec) { ble_set_(n_, ble_list_(vec)); }
  template <typename T> void setValue(const T& val) { ble_set_(n_, ble_bytes_(&val, sizeof(T))); }
  size_t getLength() const { return ble_get_(n_).length(); }
  NimBLEAttValue getValue() const { NimBLEAttValue v; v.s_ = ble_get_(n_); return v; }
  template <typename T> T getValue(time_t* timestamp = nullptr, bool skipSizeCheck = false) const { return getValue().getValue<T>(timestamp, skipSizeCheck); }
  bool notify() const { return send_(false, BLE_HS_CONN_HANDLE_NONE, "", false); }
  bool notify(uint16_t connHandle) const { return send_(false, connHandle, "", false); }
  bool notify(const uint8_t* value, size_t length, uint16_t connHandle = BLE_HS_CONN_HANDLE_NONE) const { return send_(false, connHandle, ble_bytes_(value, length), true); }
  bool notify(const std::string& value, uint16_t connHandle = BLE_HS_CONN_HANDLE_NONE) const { return send_(false, connHandle, ble_str_(value), true); }
  bool notify(const String& value, uint16_t connHandle = BLE_HS_CONN_HANDLE_NONE) const { return send_(false, connHandle, value, true); }
  bool notify(const std::vector<uint8_t>& value, uint16_t connHandle = BLE_HS_CONN_HANDLE_NONE) const { return send_(false, connHandle, ble_list_(value), true); }
  template <typename T> bool notify(const T& value, uint16_t connHandle = BLE_HS_CONN_HANDLE_NONE) const { return send_(false, connHandle, ble_bytes_(&value, sizeof(T)), true); }
  bool indicate() const { return send_(true, BLE_HS_CONN_HANDLE_NONE, "", false); }
  bool indicate(uint16_t connHandle) const { return send_(true, connHandle, "", false); }
  bool indicate(const uint8_t* value, size_t length, uint16_t connHandle = BLE_HS_CONN_HANDLE_NONE) const { return send_(true, connHandle, ble_bytes_(value, length), true); }
  bool indicate(const std::string& value, uint16_t connHandle = BLE_HS_CONN_HANDLE_NONE) const { return send_(true, connHandle, ble_str_(value), true); }
  bool indicate(const String& value, uint16_t connHandle = BLE_HS_CONN_HANDLE_NONE) const { return send_(true, connHandle, value, true); }
  bool indicate(const std::vector<uint8_t>& value, uint16_t connHandle = BLE_HS_CONN_HANDLE_NONE) const { return send_(true, connHandle, ble_list_(value), true); }
  template <typename T> bool indicate(const T& value, uint16_t connHandle = BLE_HS_CONN_HANDLE_NONE) const { return send_(true, connHandle, ble_bytes_(&value, sizeof(T)), true); }
  std::string toString() const {
    std::string res = "UUID: " + getUUID().toString() + ", handle : 0x" + ble_number_(getHandle(), 4).c_str() + " ";
    if (p_ & NIMBLE_PROPERTY::READ) res += "Read ";
    if (p_ & NIMBLE_PROPERTY::WRITE) res += "Write ";
    if (p_ & NIMBLE_PROPERTY::WRITE_NR) res += "WriteNoResponse ";
    if (p_ & NIMBLE_PROPERTY::BROADCAST) res += "Broadcast ";
    if (p_ & NIMBLE_PROPERTY::NOTIFY) res += "Notify ";
    if (p_ & NIMBLE_PROPERTY::INDICATE) res += "Indicate ";
    return res;
  }
};

class NimBLEService {
  std::vector<NimBLECharacteristic*> c_;
 public:
  void* n_;
  NimBLEServer* server_;
  NimBLEService(NimBLEUUID uuid) : server_(nullptr) { n_ = ble_service_(this, uuid.u_); }
  NimBLECharacteristic* createCharacteristic(NimBLEUUID uuid, uint32_t properties = NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::WRITE, uint16_t max_len = 512) { NimBLECharacteristic* c = new NimBLECharacteristic(uuid, properties, max_len, this); addCharacteristic(c); return c; }
  void addCharacteristic(NimBLECharacteristic* pCharacteristic) { pCharacteristic->s_ = this; c_.push_back(pCharacteristic); ble_add_char_(n_, pCharacteristic->n_); }
  NimBLECharacteristic* getCharacteristic(NimBLEUUID uuid, uint16_t instanceId = 0) const { return (NimBLECharacteristic*)ble_char_of_(n_, uuid.u_); }
  const std::vector<NimBLECharacteristic*>& getCharacteristics() const { return c_; }
  NimBLEUUID getUUID() const { return NimBLEUUID(ble_std_(ble_uuid_at_(n_))); }
  uint16_t getHandle() const { return ble_start_of_(n_, false); }
  NimBLEServer* getServer() const { return server_; }
  bool start() { ble_start_(n_, true); return true; }
  bool isStarted() const { return ble_start_of_(n_, false) > 0; }
  void dump() const {}
  void removeCharacteristic(NimBLECharacteristic* pCharacteristic, bool deleteChr = false) { for (size_t i = 0; i < c_.size(); i++) if (c_[i] == pCharacteristic) { c_.erase(c_.begin() + i); ble_drop_char_(n_, pCharacteristic->n_); return; } }
  NimBLECharacteristic* getCharacteristicByHandle(uint16_t handle) const { for (auto c : c_) if (c->getHandle() == handle) return c; return nullptr; }
  std::string toString() const { return "UUID: " + getUUID().toString() + ", handle: 0x" + ble_number_(getHandle(), 4).c_str(); }
};

class NimBLEServerCallbacks {
 public:
  virtual ~NimBLEServerCallbacks() {}
  virtual void onConnect(NimBLEServer* pServer, NimBLEConnInfo& connInfo) {}
  virtual void onDisconnect(NimBLEServer* pServer, NimBLEConnInfo& connInfo, int reason) {}
  virtual void onMTUChange(uint16_t MTU, NimBLEConnInfo& connInfo) {}
  virtual uint32_t onPassKeyDisplay() { return 123456; }
  virtual void onPassKeyEntry(NimBLEConnInfo& connInfo) {}
  virtual void onConfirmPassKey(NimBLEConnInfo& connInfo, uint32_t pin) {}
  virtual void onAuthenticationComplete(NimBLEConnInfo& connInfo) {}
  virtual void onIdentity(NimBLEConnInfo& connInfo) {}
  virtual void onConnParamsUpdate(NimBLEConnInfo& connInfo) {}
  virtual void onPhyUpdate(NimBLEConnInfo& connInfo, uint8_t txPhy, uint8_t rxPhy) {}
};

// Every piece goes behind the others, and nothing is written over an earlier one. false: no room for it.
class NimBLEAdvertisementData {
  int all_(const NimBLEUUID& uuid) { return uuid.bitSize() == 16 ? 3 : uuid.bitSize() == 32 ? 5 : 7; }
  bool list_(bool all, int size, const std::vector<NimBLEUUID>& uuids) {
    String bytes;
    for (auto& u : uuids) if (u.bitSize() == size) {
      if (bytes.length() + size / 8 > 28) { all = false; break; }
      bytes += ble_uuid_bytes_(u.u_);
    }
    return add_((size == 16 ? 3 : size == 32 ? 5 : 7) - (all ? 0 : 1), bytes);
  }
 public:
  String p_;
  bool more_(String bytes) { int before = p_.length(); p_ = ble_more_(p_, bytes); return p_.length() == before + bytes.length(); }
  bool add_(int kind, String bytes) { int before = p_.length(); p_ = ble_piece_(p_, kind, bytes); return p_.length() > before; }
  bool out_(int kind) { int before = p_.length(); p_ = ble_without_(p_, kind); return p_.length() < before; }
  bool has_(int kind) const { return ble_without_(p_, kind).length() < p_.length(); }
  bool addData(const uint8_t* data, size_t length) { return more_(ble_bytes_(data, length)); }
  bool addData(const std::vector<uint8_t>& data) { return more_(ble_list_(data)); }
  bool setAppearance(uint16_t appearance) { return appearance ? add_(0x19, ble_bytes_(&appearance, 2)) : out_(0x19); }
  bool setFlags(uint8_t flag) {
    if (!flag && has_(1)) return out_(1);
    uint8_t f = flag | BLE_HS_ADV_F_BREDR_UNSUP;
    if (has_(1)) { p_ = ble_flags_in_(p_, f); return true; }
    return add_(1, ble_bytes_(&f, 1));
  }
  bool addTxPower() { int8_t p = ble_power_(); return add_(0x0a, ble_bytes_(&p, 1)); }
  bool setPreferredParams(uint16_t minInterval, uint16_t maxInterval) {
    uint16_t v[2] = {(uint16_t)constrain(minInterval, 0x6, 0xC80), (uint16_t)constrain(maxInterval, 0x6, 0xC80)};
    if (v[1] < v[0]) v[1] = v[0];
    return add_(0x12, ble_bytes_(v, 4));
  }
  int room_(const NimBLEUUID& uuid) { return uuid.bitSize() / 8 + (has_(all_(uuid)) ? 0 : 2); }
  bool addServiceUUID(const NimBLEUUID& serviceUUID) {
    if (!serviceUUID.bitSize()) return false;
    if (!has_(all_(serviceUUID)) || p_.length() + room_(serviceUUID) > 31) return add_(all_(serviceUUID), ble_uuid_bytes_(serviceUUID.u_));
    p_ = ble_uuid_in_(p_, all_(serviceUUID), ble_uuid_bytes_(serviceUUID.u_));
    return true;
  }
  bool removeServiceUUID(const NimBLEUUID& serviceUUID) { if (!serviceUUID.bitSize()) return false; p_ = ble_uuid_out_(p_, all_(serviceUUID), ble_uuid_bytes_(serviceUUID.u_)); return true; }
  bool removeServices() { for (int k = 2; k < 8; k++) out_(k); return true; }
  bool setCompleteServices(const NimBLEUUID& uuid) { return list_(true, uuid.bitSize(), {uuid}); }
  bool setCompleteServices16(const std::vector<NimBLEUUID>& uuids) { return list_(true, 16, uuids); }
  bool setCompleteServices32(const std::vector<NimBLEUUID>& uuids) { return list_(true, 32, uuids); }
  bool setPartialServices(const NimBLEUUID& uuid) { return list_(false, uuid.bitSize(), {uuid}); }
  bool setPartialServices16(const std::vector<NimBLEUUID>& uuids) { return list_(false, 16, uuids); }
  bool setPartialServices32(const std::vector<NimBLEUUID>& uuids) { return list_(false, 32, uuids); }
  bool setManufacturerData(const uint8_t* data, size_t length) { return add_(0xff, ble_bytes_(data, length)); }
  bool setManufacturerData(const std::string& data) { return add_(0xff, ble_str_(data)); }
  bool setManufacturerData(const std::vector<uint8_t>& data) { return add_(0xff, ble_list_(data)); }
  bool setURI(const std::string& uri) { return add_(0x24, ble_str_(uri)); }
  void removeNames() { out_(8); out_(9); }
  // A name of more than 29 letters is cut. One name takes the place of the other.
  bool setName(const std::string& name, bool isComplete = true) {
    String before = p_;
    removeNames();
    if (add_(isComplete && name.length() <= 29 ? 9 : 8, ble_str_(name.substr(0, 29)))) return true;
    p_ = before;
    return false;
  }
  bool setShortName(const std::string& name) { return setName(name, false); }
  bool data_(const NimBLEUUID& uuid, String bytes) {
    int kind = uuid.bitSize() == 16 ? 0x16 : uuid.bitSize() == 32 ? 0x20 : 0x21;
    if (!bytes.length()) { out_(kind); return true; }
    return add_(kind, ble_uuid_bytes_(uuid.u_) + bytes);
  }
  bool setServiceData(const NimBLEUUID& uuid, const uint8_t* data, size_t length) { return data_(uuid, ble_bytes_(data, length)); }
  bool setServiceData(const NimBLEUUID& uuid, const std::string& data) { return data_(uuid, ble_str_(data)); }
  bool setServiceData(const NimBLEUUID& uuid, const std::vector<uint8_t>& data) { return data_(uuid, ble_list_(data)); }
  void clearData() { p_ = ""; }
  std::vector<uint8_t> getPayload() const { return ble_vec_(p_); }
  std::string toString() const { return ble_std_(ble_spaced_(p_)); }
};
class NimBLEAdvertising {
  NimBLEAdvertisementData a_;
  NimBLEAdvertisementData s_;
  bool answer_ = false;
  bool sent_ = false;
  std::function<void(NimBLEAdvertising*)> over_ = nullptr;
  // What has no room in the first message waits in the answer.
  bool first_(int n) { sent_ = false; return a_.p_.length() + n <= 31; }
  bool put_(int kind, String bytes) { return first_(bytes.length() + 2) ? a_.add_(kind, bytes) : s_.add_(kind, bytes); }
 public:
  NimBLEAdvertising() { a_.setFlags(BLE_HS_ADV_F_DISC_GEN); }
  void end_() { if (over_) over_(this); }
  bool start(uint32_t duration = 0, const NimBLEAddress* dirAddr = nullptr) {
    if (ble_ad_on_()) return true;
    ble_start_all_();
    if (!sent_) {
      setAdvertisementData(a_);
      if (answer_ && s_.p_.length()) setScanResponseData(s_);
      ble_ad_look_(a_.p_, s_.p_, answer_);
    }
    return ble_ad_start_(duration);
  }
  bool stop() { return ble_ad_stop_(); }
  bool isAdvertising() { return ble_ad_on_(); }
  bool reset() { ble_ad_reset_(); over_ = nullptr; enableScanResponse(false); clearData(); return true; }
  void setAdvertisingCompleteCallback(std::function<void(NimBLEAdvertising*)> callback) { over_ = callback; }
  bool addServiceUUID(const NimBLEUUID& serviceUUID) { return first_(a_.room_(serviceUUID)) ? a_.addServiceUUID(serviceUUID) : s_.addServiceUUID(serviceUUID); }
  bool removeServiceUUID(const NimBLEUUID& serviceUUID) { sent_ = false; a_.removeServiceUUID(serviceUUID); return s_.removeServiceUUID(serviceUUID); }
  bool removeServices() { sent_ = false; a_.removeServices(); return s_.removeServices(); }
  bool setAppearance(uint16_t appearance) { return first_(4) ? a_.setAppearance(appearance) : s_.setAppearance(appearance); }
  bool setName(const std::string& name) {
    sent_ = false;
    if (answer_ && s_.setName(name)) { a_.removeNames(); return true; }
    if (!a_.setName(name)) return false;
    s_.removeNames();
    return true;
  }
  bool setManufacturerData(const uint8_t* data, size_t length) { return put_(0xff, ble_bytes_(data, length)); }
  bool setManufacturerData(const std::string& data) { return put_(0xff, ble_str_(data)); }
  bool setManufacturerData(const std::vector<uint8_t>& data) { return put_(0xff, ble_list_(data)); }
  bool setURI(const std::string& uri) { return put_(0x24, ble_str_(uri)); }
  bool data_(const NimBLEUUID& uuid, String bytes) { return first_(uuid.bitSize() / 8 + bytes.length() + 2) ? a_.data_(uuid, bytes) : s_.data_(uuid, bytes); }
  bool setServiceData(const NimBLEUUID& uuid, const uint8_t* data, size_t length) { return data_(uuid, ble_bytes_(data, length)); }
  bool setServiceData(const NimBLEUUID& uuid, const std::string& data) { return data_(uuid, ble_str_(data)); }
  bool setServiceData(const NimBLEUUID& uuid, const std::vector<uint8_t>& data) { return data_(uuid, ble_list_(data)); }
  bool addTxPower() { return first_(3) ? a_.addTxPower() : s_.addTxPower(); }
  bool setPreferredParams(uint16_t minInterval, uint16_t maxInterval) { return first_(6) ? a_.setPreferredParams(minInterval, maxInterval) : s_.setPreferredParams(minInterval, maxInterval); }
  void enableScanResponse(bool enable) { answer_ = enable; sent_ = false; }
  void setAdvertisingInterval(uint16_t interval) { ble_ad_set_(0, interval); ble_ad_set_(1, interval); }
  void setMinInterval(uint16_t minInterval) { ble_ad_set_(0, minInterval); }
  void setMaxInterval(uint16_t maxInterval) { ble_ad_set_(1, maxInterval); }
  void setScanFilter(bool scanRequestWhitelistOnly, bool connectWhitelistOnly) { ble_filter_(scanRequestWhitelistOnly || connectWhitelistOnly); }
  bool setConnectableMode(uint8_t mode) { if (mode > BLE_GAP_CONN_MODE_UND) return false; if (mode == BLE_GAP_CONN_MODE_NON) a_.setFlags(0); ble_ad_set_(2, mode != BLE_GAP_CONN_MODE_NON); return true; }
  bool setDiscoverableMode(uint8_t mode) { return mode > BLE_GAP_DISC_MODE_GEN ? false : a_.setFlags(mode == BLE_GAP_DISC_MODE_NON ? BLE_HS_ADV_F_BREDR_UNSUP : mode); }
  bool setAdvertisementData(const NimBLEAdvertisementData& data) { ble_ad_data_(data.p_, false); a_.p_ = data.p_; return sent_ = true; }
  bool setScanResponseData(const NimBLEAdvertisementData& data) { ble_ad_data_(data.p_, true); s_.p_ = data.p_; return true; }
  const NimBLEAdvertisementData& getAdvertisementData() { return a_; }
  const NimBLEAdvertisementData& getScanData() { return a_; }
  void clearData() { a_.clearData(); a_.setFlags(BLE_HS_ADV_F_DISC_GEN); s_.clearData(); sent_ = false; }
  bool refreshAdvertisingData() { setAdvertisementData(a_); if (answer_) setScanResponseData(s_); return true; }
};

// An iBeacon. Company, major and minor are turned round, as Apple wants them.
class NimBLEBeacon {
 public:
  struct BeaconData {
    uint16_t manufacturerId = 0x4c00; uint8_t subType = 2; uint8_t subTypeLength = 21; uint8_t proximityUUID[16] = {0}; uint16_t major = 0; uint16_t minor = 0; int8_t signalPower = 0;
    operator std::vector<uint8_t>() const { return ble_vec_(ble_bytes_(&manufacturerId, 2) + (char)subType + (char)subTypeLength + ble_bytes_(proximityUUID, 16) + ble_bytes_(&major, 2) + ble_bytes_(&minor, 2) + (char)signalPower); }
  };
 private:
  BeaconData d_;
  uint16_t turn_(uint16_t v) { return v >> 8 | v << 8; }
 public:
  const BeaconData& getData() { return d_; }
  uint16_t getMajor() { return d_.major; }
  uint16_t getMinor() { return d_.minor; }
  uint16_t getManufacturerId() { return d_.manufacturerId; }
  int8_t getSignalPower() { return d_.signalPower; }
  NimBLEUUID getProximityUUID() { return NimBLEUUID(ble_std_(ble_uuid_from_(d_.proximityUUID, 16, true))); }
  void setData(const uint8_t* data, uint8_t length) {
    if (length != 25) return;
    d_.manufacturerId = data[0] | data[1] << 8; d_.subType = data[2]; d_.subTypeLength = data[3];
    memcpy(d_.proximityUUID, data + 4, 16);
    d_.major = data[20] | data[21] << 8; d_.minor = data[22] | data[23] << 8; d_.signalPower = data[24];
  }
  void setData(const BeaconData& data) { d_ = data; }
  void setMajor(uint16_t major) { d_.major = turn_(major); }
  void setMinor(uint16_t minor) { d_.minor = turn_(minor); }
  void setManufacturerId(uint16_t manufacturerId) { d_.manufacturerId = turn_(manufacturerId); }
  void setProximityUUID(const NimBLEUUID& uuid) { String b = ble_uuid_bytes_(ble_wide_(uuid.u_)); for (int i = 0; i < 16; i++) d_.proximityUUID[i] = b[15 - i]; }
  void setSignalPower(int8_t signalPower) { d_.signalPower = signalPower; }
};

NimBLEAdvertising ble_ad_one_;
class NimBLEServer {
  std::vector<NimBLEService*> s_;
 public:
  NimBLEServerCallbacks* calls_;
  NimBLEServer() : calls_(nullptr) {}
  bool start() { ble_start_all_(); return true; }
  uint8_t getConnectedCount() const { return ble_count_(); }
  bool disconnect(uint16_t connHandle, uint8_t reason = 0x13) const { ble_drop_(connHandle, reason); return true; }
  bool disconnect(const NimBLEConnInfo& connInfo, uint8_t reason = 0x13) const { return disconnect(connInfo.getConnHandle(), reason); }
  void setCallbacks(NimBLEServerCallbacks* pCallbacks, bool deleteCallbacks = true) { calls_ = pCallbacks; }
  NimBLEService* createService(NimBLEUUID uuid) { NimBLEService* s = new NimBLEService(uuid); s->server_ = this; s_.push_back(s); return s; }
  void removeService(NimBLEService* service, bool deleteSvc = false) { ble_remove_(service->n_); }
  NimBLEService* getServiceByUUID(NimBLEUUID uuid, uint16_t instanceId = 0) const { return (NimBLEService*)ble_service_of_(uuid.u_); }
  std::vector<uint16_t> getPeerDevices() const { std::vector<uint16_t> all; for (int i = 0, id; (id = ble_peers_(i)) >= 0; i++) all.push_back(id); return all; }
  NimBLEConnInfo getPeerInfo(uint8_t index) const { return NimBLEConnInfo(ble_peers_(index)); }
  NimBLEConnInfo getPeerInfo(const NimBLEAddress& address) const { for (int i = 0, id; (id = ble_peers_(i)) >= 0; i++) if (address.a_ == ble_peer_(id)) return NimBLEConnInfo(id); return NimBLEConnInfo(BLE_HS_CONN_HANDLE_NONE); }
  NimBLEConnInfo getPeerInfoByHandle(uint16_t connHandle) const { return NimBLEConnInfo(connHandle); }
  uint16_t getPeerMTU(uint16_t connHandle) const { return ble_link_(connHandle, 1); }
  void updateConnParams(uint16_t connHandle, uint16_t minInterval, uint16_t maxInterval, uint16_t latency, uint16_t timeout) const { ble_pace_(minInterval, maxInterval); }
  void setDataLen(uint16_t connHandle, uint16_t tx_octets) const {}
  void sendServiceChangedIndication() const {}
  void addService(NimBLEService* service) { s_.push_back(service); }
  NimBLEService* getServiceByHandle(uint16_t handle) const { for (auto s : s_) if (s->getHandle() == handle) return s; return nullptr; }
  void advertiseOnDisconnect(bool enable) { ble_again_(enable); }
  NimBLEAdvertising* getAdvertising() const { return &ble_ad_one_; }
  bool startAdvertising(uint32_t duration = 0) const { return ble_ad_one_.start(duration); }
  bool stopAdvertising() const { return ble_ad_stop_(); }
};

class NimBLEAdvertisedDevice {
 public:
  void* n_;
  NimBLEAddress a_;
  NimBLEAdvertisedDevice(void* n = nullptr) : n_(n) { if (n) a_ = NimBLEAddress(ble_std_(ble_found_(n, 0, 0)), ble_found_n_(n, 6)); }
  uint8_t getAdvType() const { return ble_found_n_(n_, 7); }
  uint8_t getAdvFlags() const { return ble_found_n_(n_, 11); }
  uint16_t getAppearance() const { return ble_found_n_(n_, 5); }
  uint8_t getManufacturerDataCount() const { return ble_found_n_(n_, 3); }
  const NimBLEAddress& getAddress() const { return a_; }
  uint8_t getAddressType() const { return a_.t_; }
  std::string getManufacturerData(uint8_t index = 0) const { return ble_std_(ble_found_(n_, 3, index)); }
  std::string getName() const { return ble_std_(ble_found_(n_, 1, 0)); }
  int8_t getRSSI() const { return ble_found_n_(n_, 0); }
  NimBLEScan* getScan() const;
  uint8_t getServiceDataCount() const { return ble_found_n_(n_, 2); }
  std::string getServiceData(uint8_t index = 0) const { return ble_std_(ble_found_(n_, 5, index)); }
  std::string getServiceData(const NimBLEUUID& uuid) const { for (int i = 0; i < getServiceDataCount(); i++) if (getServiceDataUUID(i) == uuid) return getServiceData((uint8_t)i); return ""; }
  NimBLEUUID getServiceDataUUID(uint8_t index = 0) const { return NimBLEUUID(ble_std_(ble_found_(n_, 4, index))); }
  NimBLEUUID getServiceUUID(uint8_t index = 0) const { return NimBLEUUID(ble_std_(ble_found_(n_, 2, index))); }
  uint8_t getServiceUUIDCount() const { return ble_found_n_(n_, 1); }
  int8_t getTXPower() const { return haveTXPower() ? ble_found_n_(n_, 4) : -99; }
  uint16_t getAdvLength() const { return ble_found_(n_, 6, 0).length(); }
  std::vector<uint8_t> getPayload() const { return ble_vec_(ble_found_(n_, 6, 0)); }
  bool isAdvertisingService(const NimBLEUUID& uuid) const { for (int i = 0; i < getServiceUUIDCount(); i++) if (getServiceUUID(i) == uuid) return true; return false; }
  bool haveAppearance() const { return ble_found_n_(n_, 10); }
  bool haveManufacturerData() const { return ble_found_n_(n_, 3) > 0; }
  bool haveName() const { return ble_found_n_(n_, 8); }
  bool haveType(uint16_t type) const { return ble_without_(ble_found_(n_, 6, 0), type).length() < getAdvLength(); }
  bool haveURI() const { return haveType(0x24); }
  bool haveConnParams() const { return haveType(0x12); }
  std::string getPayloadByType(uint16_t type, uint8_t index = 0) const { return ble_std_(ble_only_(ble_found_(n_, 6, 0), type, index)); }
  std::string getURI() const { return getPayloadByType(0x24); }
  uint16_t getMinInterval() const { String s = ble_only_(ble_found_(n_, 6, 0), 0x12, 0); return s.length() < 4 ? 0 : ble_memory_(s)[0] | ble_memory_(s)[1] << 8; }
  uint16_t getMaxInterval() const { String s = ble_only_(ble_found_(n_, 6, 0), 0x12, 0); return s.length() < 4 ? 0 : ble_memory_(s)[2] | ble_memory_(s)[3] << 8; }
  operator NimBLEAddress() const { return a_; }
  bool haveServiceData() const { return ble_found_n_(n_, 2) > 0; }
  bool haveServiceUUID() const { return ble_found_n_(n_, 1) > 0; }
  bool haveTXPower() const { return ble_found_n_(n_, 9); }
  bool isConnectable() const { return ble_found_n_(n_, 7) == 0; }
  bool isScannable() const { return ble_found_n_(n_, 7) != 3; }
  bool isLegacyAdvertisement() const { return true; }
  std::string toString() const {
    std::string res = "Name: " + getName() + ", Address: " + getAddress().toString();
    if (haveAppearance()) res += ", appearance: " + std::to_string(getAppearance());
    if (haveManufacturerData()) res += std::string(", manufacturer data: ") + ble_hex_(ble_found_(n_, 3, 0)).c_str();
    if (haveServiceUUID()) res += ", serviceUUID: " + getServiceUUID().toString();
    if (haveTXPower()) res += ", txPower: " + std::to_string((int)getTXPower());
    if (haveServiceData()) {
      res += "\\nService Data:";
      for (uint8_t i = 0; i < getServiceDataCount(); i++) { res += "\\nUUID: " + getServiceDataUUID(i).toString(); res += ", Data: " + getServiceData(i); }
    }
    return res;
  }
};
class NimBLEScanResults {
  mutable std::vector<const NimBLEAdvertisedDevice*> v_;
 public:
  std::vector<const NimBLEAdvertisedDevice*>::const_iterator begin() const { v_.clear(); for (int i = 0; i < getCount(); i++) v_.push_back(getDevice(i)); return v_.begin(); }
  std::vector<const NimBLEAdvertisedDevice*>::const_iterator end() const { return v_.end(); }
  const NimBLEAdvertisedDevice* getDevice(const NimBLEAddress& address) const { for (int i = 0; i < getCount(); i++) { const NimBLEAdvertisedDevice* d = getDevice(i); if (d->a_ == address) return d; } return nullptr; }
  int getCount() const { return ble_results_(); }
  const NimBLEAdvertisedDevice* getDevice(uint32_t idx) const { void* d = ble_result_(idx, false); return d ? new NimBLEAdvertisedDevice(d) : nullptr; }
  void dump() const { Serial.printf(">> Dump scan results:\\n"); for (int i = 0; i < getCount(); i++) Serial.printf("- %s\\n", getDevice(i)->toString().c_str()); }
};
class NimBLEScanCallbacks {
 public:
  virtual ~NimBLEScanCallbacks() {}
  virtual void onDiscovered(const NimBLEAdvertisedDevice* advertisedDevice) {}
  virtual void onResult(const NimBLEAdvertisedDevice* advertisedDevice) {}
  virtual void onScanEnd(const NimBLEScanResults& scanResults, int reason) {}
};
class NimBLEScan {
 public:
  NimBLEScanCallbacks* calls_ = nullptr;
  NimBLEScanResults r_;
  bool start(uint32_t duration, bool isContinue = false, bool restart = true) { if (isScanning()) { if (!restart) return true; stop(); } return ble_scan_(duration, isContinue); }
  bool isScanning() { return ble_scanning_(); }
  void setScanCallbacks(NimBLEScanCallbacks* pScanCallbacks, bool wantDuplicates = false) { calls_ = pScanCallbacks; ble_ear_(3, wantDuplicates); ble_ear_(5, calls_ != nullptr); }
  void setActiveScan(bool active) { ble_ear_(0, active); }
  void setInterval(uint16_t intervalMs) { ble_ear_(1, intervalMs); }
  void setWindow(uint16_t windowMs) { ble_ear_(2, windowMs); }
  void setDuplicateFilter(uint8_t enabled) { ble_ear_(3, !enabled); }
  void setMaxResults(uint8_t maxResults) { ble_ear_(4, maxResults > 0); ble_ear_(6, maxResults ? maxResults : 255); }
  void setScanResponseTimeout(uint32_t timeoutMs) {}
  void setLimitedOnly(bool enabled) {}
  void setFilterPolicy(uint8_t filter) { ble_filter_(filter); }
  bool stop() { return ble_scan_stop_(); }
  void clearResults() { ble_forget_(""); }
  NimBLEScanResults getResults() { return r_; }
  NimBLEScanResults getResults(uint32_t duration, bool is_continue = false) { if (start(duration, is_continue)) ble_scan_wait_(); return r_; }
  void erase(const NimBLEAddress& address) { ble_forget_(address.a_); }
  void erase(const NimBLEAdvertisedDevice* device) { ble_forget_(device->a_.a_); }
};

class NimBLERemoteDescriptor {
 public:
  void* n_;
  NimBLERemoteDescriptor(void* n) : n_(n) { ble_own_(n, this); }
  uint16_t getHandle() const { return ble_handle_(n_); }
  NimBLEUUID getUUID() const { return NimBLEUUID(ble_std_(ble_uuid_at_(n_))); }
  NimBLERemoteCharacteristic* c_ = nullptr;
  NimBLERemoteCharacteristic* getRemoteCharacteristic() const { return c_; }
  NimBLEAttValue readValue() const { NimBLEAttValue v; v.s_ = ble_read_(n_); return v; }
  template <typename T> T readValue(time_t* timestamp = nullptr, bool skipSizeCheck = false) const { return readValue().getValue<T>(timestamp, skipSizeCheck); }
  bool writeValue(const uint8_t* data, size_t length, bool response = false) const { return ble_write_(n_, ble_bytes_(data, length), response); }
  bool writeValue(const std::string& s, bool response = false) const { return ble_write_(n_, ble_str_(s), response); }
  template <typename T> bool writeValue(const T& v, bool response = false) const { return ble_write_(n_, ble_bytes_(&v, sizeof(T)), response); }
  std::string toString() const { return "Descriptor: uuid: " + getUUID().toString() + ", handle: " + std::to_string(getHandle()); }
};

typedef std::function<void(NimBLERemoteCharacteristic* pBLERemoteCharacteristic, uint8_t* pData, size_t length, bool isNotify)> ble_notify_callback_;
class NimBLERemoteCharacteristic {
  std::vector<NimBLERemoteDescriptor*> d_;
  NimBLEAttValue v_;
 public:
  void* n_;
  const NimBLERemoteService* s_;
  ble_notify_callback_ call_;
  NimBLERemoteCharacteristic(void* n, const NimBLERemoteService* s) : n_(n), s_(s), call_(nullptr) {
    ble_own_(n, this);
    void* d;
    for (int i = 0; (d = ble_part_(n_, "", i)); i++) { d_.push_back(new NimBLERemoteDescriptor(d)); d_.back()->c_ = this; }
  }
  uint16_t getHandle() const { return ble_handle_(n_); }
  NimBLEUUID getUUID() const { return NimBLEUUID(ble_std_(ble_uuid_at_(n_))); }
  const NimBLERemoteService* getRemoteService() const { return s_; }
  NimBLEClient* getClient() const;
  bool canBroadcast() const { return ble_flags_(n_) & 1; }
  bool canRead() const { return ble_flags_(n_) & 2; }
  bool canWriteNoResponse() const { return ble_flags_(n_) & 4; }
  bool canWrite() const { return ble_flags_(n_) & 8; }
  bool canNotify() const { return ble_flags_(n_) & 16; }
  bool canIndicate() const { return ble_flags_(n_) & 32; }
  bool canWriteSigned() const { return false; }
  bool hasExtendedProps() const { return ble_flags_(n_) & 128; }
  NimBLERemoteDescriptor* getDescriptor(const NimBLEUUID& uuid) const { void* d = ble_part_(n_, uuid.u_, 0); return d ? (NimBLERemoteDescriptor*)ble_owner_(d) : nullptr; }
  const std::vector<NimBLERemoteDescriptor*>& getDescriptors(bool refresh = false) const { return d_; }
  size_t getLength() const { return v_.length(); }
  NimBLEAttValue getValue() const { return v_; }
  template <typename T> T getValue(time_t* timestamp = nullptr, bool skipSizeCheck = false) const { return v_.getValue<T>(timestamp, skipSizeCheck); }
  void put_(uint8_t* data, size_t length) { v_ = NimBLEAttValue(data, length); }
  NimBLEAttValue readValue(time_t* timestamp = nullptr) { v_.s_ = ble_read_(n_); return v_; }
  template <typename T> T readValue(time_t* timestamp = nullptr, bool skipSizeCheck = false) { readValue(); return v_.getValue<T>(timestamp, skipSizeCheck); }
  bool writeValue(const uint8_t* data, size_t length, bool response = false) const { return ble_write_(n_, ble_bytes_(data, length), response); }
  bool writeValue(const char* str, size_t length = 0, bool response = false) const { return ble_write_(n_, ble_bytes_(str, length ? length : strlen(str)), response); }
  bool writeValue(const std::string& s, bool response = false) const { return ble_write_(n_, ble_str_(s), response); }
  bool writeValue(const String& s, bool response = false) const { return ble_write_(n_, s, response); }
  template <typename T> bool writeValue(const T& v, bool response = false) const { return ble_write_(n_, ble_bytes_(&v, sizeof(T)), response); }
  bool ask_(uint16_t val, bool response) const { NimBLERemoteDescriptor* d = getDescriptor(NimBLEUUID((uint16_t)0x2902)); return d ? d->writeValue((uint8_t*)&val, 2, response) : true; }
  bool subscribe(bool notifications = true, const ble_notify_callback_ notifyCallback = nullptr, bool response = true) { call_ = notifyCallback; return ask_(notifications ? 1 : 2, response); }
  bool unsubscribe(bool response = true) { call_ = nullptr; return ask_(0, response); }
  std::string toString() const {
    std::string s = "Characteristic: uuid: " + getUUID().toString() + ", handle: " + std::to_string(getHandle()) + " 0x" + ble_number_(getHandle(), 4).c_str() + ", props:  0x" + ble_number_(ble_flags_(n_), 2).c_str();
    for (auto d : d_) s += "\\n" + d->toString();
    return s;
  }
};

class NimBLERemoteService {
  std::vector<NimBLERemoteCharacteristic*> c_;
 public:
  void* n_;
  NimBLEClient* client_;
  NimBLERemoteService(void* n, NimBLEClient* client) : n_(n), client_(client) {
    ble_own_(n, this);
    void* c;
    for (int i = 0; (c = ble_part_(n_, "", i)); i++) c_.push_back(new NimBLERemoteCharacteristic(c, this));
  }
  NimBLERemoteCharacteristic* getCharacteristic(const NimBLEUUID& uuid) const { void* c = ble_part_(n_, uuid.u_, 0); return c ? (NimBLERemoteCharacteristic*)ble_owner_(c) : nullptr; }
  const std::vector<NimBLERemoteCharacteristic*>& getCharacteristics(bool refresh = false) const { return c_; }
  NimBLEClient* getClient() const { return client_; }
  uint16_t getHandle() const { return ble_start_of_(n_, false); }
  uint16_t getStartHandle() const { return ble_start_of_(n_, false); }
  uint16_t getEndHandle() const { return ble_start_of_(n_, true); }
  NimBLEUUID getUUID() const { return NimBLEUUID(ble_std_(ble_uuid_at_(n_))); }
  NimBLEAttValue getValue(const NimBLEUUID& characteristicUuid) const { NimBLERemoteCharacteristic* c = getCharacteristic(characteristicUuid); return c ? c->readValue() : NimBLEAttValue(); }
  bool setValue(const NimBLEUUID& characteristicUuid, const NimBLEAttValue& value) const { NimBLERemoteCharacteristic* c = getCharacteristic(characteristicUuid); return c ? c->writeValue(value.s_) : false; }
  std::vector<NimBLERemoteCharacteristic*>::iterator begin() { return c_.begin(); }
  std::vector<NimBLERemoteCharacteristic*>::iterator end() { return c_.end(); }
  std::string toString() const {
    int a = getStartHandle(), b = getEndHandle();
    std::string s = "Service: uuid: " + getUUID().toString() + ", start_handle: 0x" + ble_number_(a, 4).c_str() + ", end_handle: 0x" + ble_number_(b, 4).c_str();
    for (auto c : c_) s += "\\n" + c->toString();
    return s;
  }
};

class NimBLEClientCallbacks {
 public:
  virtual ~NimBLEClientCallbacks() {}
  virtual void onConnect(NimBLEClient* pClient) {}
  virtual void onConnectFail(NimBLEClient* pClient, int reason) {}
  virtual void onDisconnect(NimBLEClient* pClient, int reason) {}
  virtual void onMTUChange(NimBLEClient* pClient, uint16_t MTU) {}
  virtual bool onConnParamsUpdateRequest(NimBLEClient* pClient, const ble_gap_upd_params* params) { return true; }
  virtual void onPassKeyEntry(NimBLEConnInfo& connInfo) {}
  virtual uint32_t onPassKeyDisplay(NimBLEConnInfo& connInfo) { return 123456; }
  virtual void onAuthenticationComplete(NimBLEConnInfo& connInfo) {}
  virtual void onConfirmPasskey(NimBLEConnInfo& connInfo, uint32_t pin) {}
  virtual void onIdentity(NimBLEConnInfo& connInfo) {}
  virtual void onPhyUpdate(NimBLEClient* pClient, uint8_t txPhy, uint8_t rxPhy) {}
};
class NimBLEClient {
  std::vector<NimBLERemoteService*> s_;
  int id_ = -1;
  uint32_t patience_ = 30000;
  bool look_(bool refresh) {
    if (!refresh && id_ == ble_client_id_(n_) && s_.size()) return true;
    s_.clear();
    ble_drop_parts_(n_);
    id_ = ble_client_id_(n_);
    if (!ble_explore_(n_)) return false;
    void* s;
    for (int i = 0; (s = ble_part_(n_, "", i)); i++) s_.push_back(new NimBLERemoteService(s, this));
    return true;
  }
 public:
  void* n_;
  NimBLEAddress a_;
  NimBLEClientCallbacks* calls_;
  NimBLEClient() : calls_(nullptr) { n_ = ble_client_(this); }
  ~NimBLEClient() { ble_client_gone_(n_); }
  bool connect(const NimBLEAdvertisedDevice* device, bool deleteAttributes = true, bool asyncConnect = false, bool exchangeMTU = true) { return connect(device->getAddress(), deleteAttributes, asyncConnect, exchangeMTU); }
  bool connect(const NimBLEAddress& address, bool deleteAttributes = true, bool asyncConnect = false, bool exchangeMTU = true) { if (address.isNull() || isConnected()) return isConnected() ? ble_connect_(n_, a_.a_, patience_) : false; a_ = address; if (deleteAttributes) s_.clear(); return ble_connect_(n_, a_.a_, patience_); }
  bool connect(bool deleteAttributes = true, bool asyncConnect = false, bool exchangeMTU = true) { return connect(a_, deleteAttributes, asyncConnect, exchangeMTU); }
  bool disconnect(uint8_t reason = 0x13) { ble_leave_(n_); return true; }
  bool isConnected() const { return ble_joined_(n_); }
  NimBLEAddress getPeerAddress() const { return a_; }
  bool setPeerAddress(const NimBLEAddress& address) { if (isConnected()) return false; a_ = address; return true; }
  int getRssi() const { return isConnected() ? ble_link_(ble_client_id_(n_), 6) : 0; }
  void setClientCallbacks(NimBLEClientCallbacks* pClientCallbacks, bool deleteCallbacks = true) { calls_ = pClientCallbacks; }
  void setConnectTimeout(uint32_t timeout) { patience_ = timeout; }
  void setConnectionParams(uint16_t minInterval, uint16_t maxInterval, uint16_t latency, uint16_t timeout, uint16_t scanInterval = 16, uint16_t scanWindow = 16) {}
  bool updateConnParams(uint16_t minInterval, uint16_t maxInterval, uint16_t latency, uint16_t timeout) { return isConnected() && ble_pace_(minInterval, maxInterval); }
  bool cancelConnect() const { return true; }
  void setConnectRetries(uint8_t numRetries) {}
  bool exchangeMTU() { return isConnected(); }
  bool setDataLen(uint16_t txOctets) { return isConnected(); }
  std::vector<NimBLERemoteService*>::iterator begin() { return s_.begin(); }
  std::vector<NimBLERemoteService*>::iterator end() { return s_.end(); }
  NimBLERemoteCharacteristic* getCharacteristic(uint16_t handle) { for (auto s : s_) for (auto c : s->getCharacteristics()) if (c->getHandle() == handle) return c; return nullptr; }
  bool secureConnection(bool async = false) const { ble_no_pairing_(); return true; }
  bool discoverAttributes() { return look_(false); }
  const std::vector<NimBLERemoteService*>& getServices(bool refresh = false) { if (refresh) look_(true); return s_; }
  NimBLERemoteService* getService(const NimBLEUUID& uuid) { look_(false); void* s = ble_part_(n_, uuid.u_, 0); return s ? (NimBLERemoteService*)ble_owner_(s) : nullptr; }
  void deleteServices() { s_.clear(); }
  NimBLEAttValue getValue(const NimBLEUUID& serviceUUID, const NimBLEUUID& characteristicUUID) { NimBLERemoteService* s = getService(serviceUUID); return s ? s->getValue(characteristicUUID) : NimBLEAttValue(); }
  bool setValue(const NimBLEUUID& serviceUUID, const NimBLEUUID& characteristicUUID, const NimBLEAttValue& value, bool response = false) { NimBLERemoteService* s = getService(serviceUUID); return s ? s->setValue(characteristicUUID, value) : false; }
  uint16_t getConnHandle() const { return ble_client_id_(n_); }
  NimBLEConnInfo getConnInfo() const { return NimBLEConnInfo(getConnHandle()); }
  uint16_t getMTU() const { return isConnected() ? ble_link_(ble_client_id_(n_), 1) : 0; }
  int getLastError() const { return ble_client_error_(n_); }
  std::string toString() const { std::string s = "peer address: " + a_.toString() + "\\nServices:\\n"; for (auto one : s_) s += one->toString() + "\\n"; return s; }
};
class NimBLEUtils {
 public:
  // Without a setting in nimconfig.h these texts are empty.
  static const char* returnCodeToString(int rc) { return ""; }
  static const char* gapEventToString(uint8_t eventType) { return ""; }
  static const char* advTypeToString(uint8_t advType) { return ""; }
  static std::string dataToHexString(const uint8_t* source, uint8_t length) { return ble_std_(ble_hex_(ble_bytes_(source, length))); }
};

NimBLEServer* ble_server_one_ = nullptr;
NimBLEScan ble_scan_one_;
std::vector<NimBLEClient*> ble_clients_;
enum class NimBLETxPowerType { All = 0, Advertise = 1, Scan = 2, Connection = 3 };
#if defined(CONFIG_IDF_TARGET_ESP32)
#define BLE_REACH_ -12, 9
#else
#define BLE_REACH_ -24, 21
#endif
class NimBLEDevice {
 public:
  static bool init(const std::string& deviceName) {
    bool ok = ble_init_(ble_str_(deviceName), true, true);
#if !defined(CONFIG_IDF_TARGET_ESP32)
    ble_step_power_(9, BLE_REACH_);
#endif
    return ok;
  }
  static bool deinit(bool clearAll = false) { ble_deinit_(); if (clearAll) { ble_server_one_ = nullptr; ble_clients_.clear(); } return true; }
  static bool isInitialized() { return ble_on_(); }
  static bool setDeviceName(const std::string& deviceName) { ble_rename_(ble_str_(deviceName)); return true; }
  static NimBLEAddress getAddress() { return NimBLEAddress(ble_std_(ble_address_()), 0); }
  static std::string toString() { return getAddress().toString(); }
  static bool setMTU(uint16_t mtu) { if (mtu < 23 || mtu > 527) return false; ble_set_mtu_(mtu); return true; }
  static uint16_t getMTU() { return ble_mtu_(); }
  static bool setPower(int8_t dbm, NimBLETxPowerType type = NimBLETxPowerType::All) { return ble_step_power_(dbm, BLE_REACH_); }
  static int getPower(NimBLETxPowerType type = NimBLETxPowerType::All) { return ble_power_(); }
  static NimBLEScan* getScan() { ble_check_(); return &ble_scan_one_; }
  static NimBLEServer* createServer() { ble_check_(); if (!ble_server_one_) ble_server_one_ = new NimBLEServer(); return ble_server_one_; }
  static NimBLEServer* getServer() { return ble_server_one_; }
  static NimBLEAdvertising* getAdvertising() { ble_check_(); return &ble_ad_one_; }
  static bool startAdvertising(uint32_t duration = 0) { return ble_ad_one_.start(duration); }
  static bool stopAdvertising() { return ble_ad_stop_(); }
  static NimBLEClient* createClient() { ble_check_(); if (ble_clients_.size() >= 3) return nullptr; NimBLEClient* c = new NimBLEClient(); ble_clients_.push_back(c); return c; }
  static NimBLEClient* createClient(NimBLEAddress peerAddress) { NimBLEClient* c = createClient(); if (c) c->setPeerAddress(peerAddress); return c; }
  static bool deleteClient(NimBLEClient* pClient) {
    for (size_t i = 0; i < ble_clients_.size(); i++) if (ble_clients_[i] == pClient) { if (pClient->isConnected()) pClient->disconnect(); ble_clients_.erase(ble_clients_.begin() + i); delete pClient; return true; }
    return false;
  }
  static size_t getCreatedClientCount() { return ble_clients_.size(); }
  static NimBLEClient* getDisconnectedClient() { for (auto c : ble_clients_) if (!c->isConnected()) return c; return nullptr; }
  static NimBLEClient* getClientByPeerAddress(const NimBLEAddress& peer_addr) { for (auto c : ble_clients_) if (c->a_ == peer_addr) return c; return nullptr; }
  static NimBLEClient* getClientByHandle(uint16_t connHandle) { for (auto c : ble_clients_) if (c->getConnHandle() == connHandle) return c; return nullptr; }
  static std::vector<NimBLEClient*> getConnectedClients() { std::vector<NimBLEClient*> all; for (auto c : ble_clients_) if (c->isConnected()) all.push_back(c); return all; }
  static void setSecurityAuth(bool bonding, bool mitm, bool sc) { ble_no_pairing_(); }
  static void setSecurityAuth(uint8_t auth) { ble_no_pairing_(); }
  static void setSecurityIOCap(uint8_t iocap) { ble_no_pairing_(); }
  static void setSecurityPasskey(uint32_t passKey) { ble_no_pairing_(); }
  static uint32_t getSecurityPasskey() { return 123456; }
  static void setSecurityInitKey(uint8_t initKey) {}
  static void setSecurityRespKey(uint8_t respKey) {}
  static bool startSecurity(uint16_t connHandle, int* rcPtr = nullptr) { ble_no_pairing_(); return true; }
  static bool injectConfirmPasskey(const NimBLEConnInfo& peerInfo, bool accept) { return true; }
  static bool injectPassKey(const NimBLEConnInfo& peerInfo, uint32_t pin) { return true; }
  static int getNumBonds() { return 0; }
  static bool isBonded(const NimBLEAddress& address) { return false; }
  static bool deleteBond(const NimBLEAddress& address) { return false; }
  static bool deleteAllBonds() { return true; }
  static bool setOwnAddrType(uint8_t type) { return true; }
  static void setScanDuplicateCacheSize(uint16_t cacheSize) {}
  static void setScanFilterMode(uint8_t type) {}
  static bool whiteListAdd(const NimBLEAddress& address) { ble_filter_(true); return true; }
  static bool whiteListRemove(const NimBLEAddress& address) { return true; }
  static bool onWhiteList(const NimBLEAddress& address) { return false; }
  static size_t getWhiteListCount() { return 0; }
};
NimBLEScan* NimBLEAdvertisedDevice::getScan() const { return &ble_scan_one_; }
NimBLEClient* NimBLERemoteCharacteristic::getClient() const { return s_->getClient(); }

typedef NimBLEDevice BLEDevice; typedef NimBLEClient BLEClient; typedef NimBLERemoteService BLERemoteService; typedef NimBLERemoteCharacteristic BLERemoteCharacteristic; typedef NimBLERemoteDescriptor BLERemoteDescriptor;
typedef NimBLEAdvertisedDevice BLEAdvertisedDevice; typedef NimBLEScan BLEScan; typedef NimBLEUUID BLEUUID; typedef NimBLEAddress BLEAddress; typedef NimBLEClientCallbacks BLEClientCallbacks; typedef NimBLEScanCallbacks BLEAdvertisedDeviceCallbacks;
typedef NimBLEScanResults BLEScanResults; typedef NimBLEServer BLEServer; typedef NimBLEService BLEService; typedef NimBLECharacteristic BLECharacteristic; typedef NimBLEAdvertising BLEAdvertising; typedef NimBLEServerCallbacks BLEServerCallbacks;
typedef NimBLECharacteristicCallbacks BLECharacteristicCallbacks; typedef NimBLEAdvertisementData BLEAdvertisementData; typedef NimBLEDescriptor BLEDescriptor; typedef NimBLE2904 BLE2904; typedef NimBLEDescriptorCallbacks BLEDescriptorCallbacks; typedef NimBLEConnInfo BLEConnInfo; typedef NimBLEBeacon BLEBeacon; typedef NimBLEUtils BLEUtils;

void ble_on_connect_(int conn) { ble_in_(); if (ble_server_one_ && ble_server_one_->calls_) { NimBLEConnInfo info(conn); ble_server_one_->calls_->onConnect(ble_server_one_, info); } ble_out_(); }
void ble_on_disconnect_(int conn, int reason) { ble_in_(); if (ble_server_one_ && ble_server_one_->calls_) { NimBLEConnInfo info(conn); ble_server_one_->calls_->onDisconnect(ble_server_one_, info, 0x200 + reason); } ble_out_(); }
void ble_on_mtu_(int conn, int mtu) { ble_in_(); if (ble_server_one_ && ble_server_one_->calls_) { NimBLEConnInfo info(conn); ble_server_one_->calls_->onMTUChange(mtu, info); } ble_out_(); }
void ble_on_read_(NimBLECharacteristic* c, int conn) { ble_in_(); if (c->calls_) { NimBLEConnInfo info(conn); c->calls_->onRead(c, info); } ble_out_(); }
void ble_on_write_(NimBLECharacteristic* c, int conn) { ble_in_(); if (c->calls_) { NimBLEConnInfo info(conn); c->calls_->onWrite(c, info); } ble_out_(); }
void ble_on_subscribe_(NimBLECharacteristic* c, int conn, int how) { ble_in_(); if (c->calls_) { NimBLEConnInfo info(conn); c->calls_->onSubscribe(c, info, how); } ble_out_(); }
void ble_on_desc_(NimBLEDescriptor* d, int conn, bool wrote) { ble_in_(); if (ble_uuid_at_(d->n_) != "2902" && d->calls_) { NimBLEConnInfo info(conn); if (wrote) d->calls_->onWrite(d, info); else d->calls_->onRead(d, info); } ble_out_(); }
void ble_on_ad_end_() { ble_in_(); ble_ad_one_.end_(); ble_out_(); }
void ble_on_result_(void* device) { ble_in_(); if (ble_scan_one_.calls_) { NimBLEAdvertisedDevice* d = new NimBLEAdvertisedDevice(device); ble_scan_one_.calls_->onDiscovered(d); ble_scan_one_.calls_->onResult(d); } ble_out_(); }
void ble_on_scan_end_(int reason) { ble_in_(); if (ble_scan_one_.calls_) ble_scan_one_.calls_->onScanEnd(ble_scan_one_.r_, reason); ble_out_(); }
void ble_on_client_(NimBLEClient* c, int what, int reason) {
  ble_in_();
  if (c->calls_ && what == 1) c->calls_->onConnect(c);
  if (c->calls_ && what == 2) c->calls_->onConnectFail(c, reason);
  if (c->calls_ && what == 0) c->calls_->onDisconnect(c, 0x200 + reason);
  ble_out_();
}
void ble_on_notify_(NimBLERemoteCharacteristic* c, uint8_t* data, size_t length, bool isNotify) { ble_in_(); c->put_(data, length); if (c->call_) c->call_(c, data, length, isNotify); ble_out_(); }
`;

export const NIMBLE: Library = { functions: BLE_FUNCTIONS, code: CODE, needs: ['string', 'vector', 'functional'] };
