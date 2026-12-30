// Own operators, copies, namespaces, unions, bits.
struct Vec {
  float x, y;
  Vec(float a = 0, float b = 0) : x(a), y(b) {}
  Vec operator+(const Vec &o) const { return Vec(x + o.x, y + o.y); }
  Vec operator-(const Vec &o) const { return {x - o.x, y - o.y}; }
  Vec operator-() const { return Vec(-x, -y); }
  Vec operator*(float k) const { return Vec(x * k, y * k); }
  Vec &operator+=(const Vec &o) { x += o.x; y += o.y; return *this; }
  Vec &operator*=(float k) { x *= k; y *= k; return *this; }
  bool operator==(const Vec &o) const { return x == o.x && y == o.y; }
  bool operator!=(const Vec &o) const { return !(*this == o); }
  float operator[](int i) const { return i ? y : x; }
  explicit operator bool() const { return x || y; }
  friend Vec operator*(float k, const Vec &v);
  friend bool operator<(const Vec &a, const Vec &b) { return a.x < b.x; }
};
Vec operator*(float k, const Vec &v) { return v * k; }
void show(const Vec &v) { Serial.print(v.x); Serial.print(","); Serial.println(v.y); }
class Counter {
  int n = 0;
public:
  Counter &operator++() { n += 1; return *this; }
  Counter operator++(int) { Counter old = *this; n += 1; return old; }
  Counter &operator--() { n--; return *this; }
  operator int() const { return n; }
  int operator()(int by) { n += by; return n; }
  int operator()() const { return n; }
};
class Row {
  int data[5];
public:
  Row() { for (int i = 0; i < 5; i++) data[i] = i * i; }
  int &operator[](int i) { return data[i]; }
  int size() const { return 5; }
  int *begin() { return data; }
  int *end() { return data + 5; }
};
// It counts how it is copied.
struct Copy {
  static int made;
  int id;
  Copy(int i) : id(i) {}
  Copy(const Copy &o) : id(o.id + 100) { made++; }
  Copy &operator=(const Copy &o) { id = o.id + 1000; made += 10; return *this; }
};
int Copy::made = 0;
struct Pair { Copy a; Copy b; int c = 3; };
int read(Copy c) { return c.id; }
int look(const Copy &c) { return c.id; }
Copy give(int i) { Copy c(i); c.id++; return c; }
// A list on the heap
class Buffer {
  int *data;
  int n;
public:
  Buffer(int size) : data(new int[size]), n(size) { for (int i = 0; i < n; i++) data[i] = 0; }
  Buffer(const Buffer &o) : data(new int[o.n]), n(o.n) { for (int i = 0; i < n; i++) data[i] = o.data[i]; }
  Buffer(Buffer &&o) : data(o.data), n(o.n) { o.data = nullptr; o.n = 0; }
  Buffer &operator=(const Buffer &o) {
    if (this != &o) {
      delete[] data;
      n = o.n;
      data = new int[n];
      for (int i = 0; i < n; i++) data[i] = o.data[i];
    }
    return *this;
  }
  ~Buffer() { delete[] data; }
  int &at(int i) { return data[i]; }
  int size() const { return n; }
  int sum() const { int s = 0; for (int i = 0; i < n; i++) s += data[i]; return s; }
};
class Temp {
  float c;
public:
  Temp(float v) : c(v) {}
  operator float() const { return c; }
  Temp operator+(const Temp &o) { return Temp(c + o.c + 0.5f); }
};
namespace motor {
  const int LEFT = 5, RIGHT = 6;
  enum Way { AHEAD, BACK };
  int speed = 100;
  int turns = 0;
  void turn(int by) { turns += by; speed -= by; }
  int state() { return speed * 10 + turns; }
  struct Wheel {
    int pin;
    Way way = BACK;
    int twice() const { return pin * RIGHT; }
  };
  namespace deep {
    int level() { return LEFT + speed; }
    class Gear {
    public:
      static int count;
      int next() { return ++count + LEFT; }
    };
    int Gear::count = 40;
  }
}
namespace sensor {
  int read() { return 42; }
  namespace {
    int hidden = 9;
  }
  int more() { return hidden + read(); }
}
using motor::speed;
namespace color {
  enum class Tone : byte { Red, Green = 5, Blue };
  using Level = uint8_t;
}
using namespace color;
union Word {
  uint16_t all;
  struct { uint8_t low, high; } part;
  uint8_t bytes[2];
};
union Real { float f; uint32_t bits; uint8_t b[4]; };
struct Flags {
  uint8_t ready : 1;
  uint8_t mode : 3;
  uint8_t : 2;
  uint8_t rest : 2;
  int8_t small : 4;
};
struct Packet {
  byte kind;
  union { int32_t number; struct { int16_t a, b; }; };
};
void setup() {
  Serial.begin(115200);
  Vec a(1, 2), b(3, 5);
  show(a + b);
  show(a - b);
  show(-a);
  show(a * 2);
  show(2 * a);
  show(a + b * 2 - a);
  a += b;
  show(a);
  a *= 0.5;
  show(a);
  show((a += b) *= 2); Serial.println(a == b); Serial.println(a != b); Serial.println(a[0]); Serial.println(a[1]);
  Serial.println(b < a);
  if (a) Serial.println("set");
  if (!Vec()) Serial.println("zero"); Serial.println(Vec() ? 1 : 2); Serial.println(a && b);
  Counter c;
  ++c;
  c++; Serial.println(c);
  int old = c++; Serial.println(old); Serial.println(c); Serial.println(c + 5);
  --c; Serial.println(c(10)); Serial.println(c()); Serial.println(c > 11); Serial.println((++c)()); Serial.println((int)c * 2);
  Row r;
  r[2] = 77;
  r[3]++;
  r[4] += 3;
  int sum = 0;
  for (int v : r) sum += v; Serial.println(sum);
  for (int &v : r) v *= 2;
  for (auto v : r) { Serial.print(v); Serial.print(' '); }
  Serial.println(); Serial.println(r[2] - r[1]);
  Copy k(1);
  Copy l = k;
  Copy m(k);
  Copy n = give(5); Serial.println(l.id); Serial.println(m.id); Serial.println(n.id); Serial.println(Copy::made);
  Serial.println(read(k)); Serial.println(look(k)); Serial.println(read(give(7)));
  l = k; Serial.println(l.id); Serial.println(Copy::made);
  Pair p = {Copy(1), k};
  Pair q = p; Serial.println(q.a.id); Serial.println(q.b.id); Serial.println(q.c); Serial.println(Copy::made);
  Copy row[2] = {k, 9}; Serial.println(row[0].id + row[1].id);
  for (Copy x : row) Serial.println(x.id);
  for (const Copy &x : row) Serial.println(x.id); Serial.println(Copy::made);
  Buffer one(4);
  one.at(1) = 5;
  Buffer two = one;
  two.at(2) = 6; Serial.println(one.sum()); Serial.println(two.sum());
  one = two;
  one = one;
  one.at(0) = 1; Serial.println(one.sum()); Serial.println(two.sum());
  Buffer three(std::move(two)); Serial.println(three.sum()); Serial.println(two.size());
  Temp t(20.5);
  float f = t; Serial.println(f); Serial.println(t); Serial.println(t + Temp(1)); Serial.println(t * 2);
  Serial.println(t > 20 ? "warm" : "cold");
  double half = t / 2; Serial.println(half);
  motor::turn(7); Serial.println(motor::state()); Serial.println(speed);
  motor::speed = 50;
  speed++; Serial.println(motor::speed); Serial.println(motor::deep::level());
  motor::Wheel w{3}; Serial.println(w.twice()); Serial.println(w.way == motor::BACK);
  motor::deep::Gear g;
  g.next(); Serial.println(g.next()); Serial.println(motor::deep::Gear::count); Serial.println(sensor::read());
  Serial.println(sensor::more());
  Tone tone = Tone::Blue; Serial.println((int)tone);
  color::Level lv = 300; Serial.println(lv); Serial.println((int)color::Tone::Green);
  Word u;
  u.all = 0x1234; Serial.println(u.part.low, HEX); Serial.println(u.bytes[1], HEX);
  u.part.high = 0xAB; Serial.println(u.all, HEX);
  u.bytes[0]++; Serial.println(u.all, HEX);
  Word u2 = u;
  u2.all = 1; Serial.println(u.all, HEX);
  u2 = u; Serial.println(u2.bytes[1]);
  Real re;
  re.f = 1.5; Serial.println(re.bits, HEX);
  re.b[3] = 0xBF; Serial.println(re.f);
  re.bits = 0x40490FDB; Serial.println(re.f, 4);
  Flags fl = {};
  fl.ready = 1;
  fl.mode = 13;
  fl.rest = 2;
  fl.small = 9; Serial.println(fl.ready); Serial.println(fl.mode); Serial.println(fl.rest); Serial.println(fl.small);
  fl.mode++;
  fl.mode += 5; Serial.println(fl.mode); Serial.println(fl.mode * 100); Serial.println((int)sizeof(Flags));
  Packet pk;
  pk.kind = 1;
  pk.number = -2; Serial.println(pk.a);
  pk.b = 3; Serial.println(pk.number); Serial.println((int)sizeof(Packet));
  Packet cp = pk;
  cp.a = 10; Serial.println(pk.number); Serial.println(cp.number);
  for (int pin : {2, 4, 8}) Serial.print(pin * 2); Serial.println();
  for (const char *s : {"a", "bc"}) Serial.print(s); Serial.println();
  for (auto v : {1.5, 2.5}) Serial.print(v); Serial.println();
}
void loop() {
}
