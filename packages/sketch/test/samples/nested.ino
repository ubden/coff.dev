// What people write in larger sketches.
class Led {
public:
  static constexpr int ON = 1;
  static const int COUNT = 3;
  static constexpr int PINS[] = {4, 5, 6};
  enum Mode { OFF, BLINK, FADE = 7 };
  enum class Kind { Small, Big };
  struct Config { int pin = 13; Mode mode = BLINK; bool low{false}; };
  class Meter {
    int n{0};
  public:
    void tick(int by = COUNT) { n += by; }
    int read() const { return n; }
  };
private:
  Config cfg;
  Meter meter;
  Kind kind = Kind::Big;
public:
  Led() : Led(9) {}
  explicit Led(int p, Mode m = FADE) { cfg.pin = p; cfg.mode = m; }
  Led(const Config &c) : cfg(c) {}
  int pin() const { return cfg.pin; }
  Mode mode() const { return cfg.mode; }
  Led &tick() { meter.tick(); return *this; }
  Led &tick(int n) { meter.tick(n); return *this; }
  int read() const { return meter.read(); }
  bool big() const { return kind == Kind::Big; }
  void state(const char *name) { Serial.print(name); Serial.print(':'); Serial.println(this->read()); }
  static int sum() { int s = 0; for (int p : PINS) s += p; return s; }
};
constexpr int Led::PINS[];
class Blinker {
  Led &led;
  const int &speed;
  int times;
public:
  Blinker(Led &l, const int &s) : led(l), speed(s), times(0) {}
  void go() { led.tick(speed); times++; }
  Led &which() { return led; }
  int done() const { return times; }
};
class Button {
  std::function<void(int)> done = nullptr;
  void (*plain)(Button &) = nullptr;
  int presses = 0;
public:
  void onPress(std::function<void(int)> f) { done = f; }
  void onPlain(void (*f)(Button &)) { plain = f; }
  void press() { presses++; if (done) done(presses); if (plain) plain(*this); }
  int count() { return presses; }
};
class Panel {
  Button b;
  int seen = 0;
public:
  void begin() { b.onPress([this](int n) { seen += n; note(); }); }
  void note() { Serial.print("seen "); Serial.println(seen); }
  Button &button() { return b; }
};
class Settings {
  int value = 5;
  Settings() { Serial.println("made once"); }
public:
  static Settings &get() { static Settings one; return one; }
  void set(int v) { value = v; }
  int read() { return value; }
};
class Machine {
  typedef void (Machine::*State)();
  State now = &Machine::idle;
  int n = 0;
  void idle() { Serial.print("idle "); now = &Machine::run; }
  void run() { Serial.print("run "); if (++n == 2) now = &Machine::idle; }
public:
  void step() { (this->*now)(); }
};
struct Matrix {
  int a[2][3];
  int rows() { return sizeof(a) / sizeof(a[0]); }
  int *row(int r) { return a[r]; }
};
struct Tree {
  int v;
  Tree *left = nullptr, *right = nullptr;
  Tree(int x) : v(x) {}
  void add(int x) { Tree *&side = x < v ? left : right; if (side) side->add(x); else side = new Tree(x); }
  void walk() {
    if (left) left->walk();
    Serial.print(v);
    Serial.print(' ');
    if (right) right->walk();
  }
};
class Outer {
public:
  class Inner;
  Inner *in;
  Outer();
  int ask();
};
class Outer::Inner {
public:
  int v = 8;
  int twice() { return v * 2; }
};
Outer::Outer() : in(new Inner) {}
int Outer::ask() { return in->twice(); }
struct Task {
  const char *name;
  unsigned long every;
  void (*run)();
  unsigned long last;
};
void one() { Serial.print("one "); }
void two() { Serial.print("two "); }
Task tasks[] = {{"a", 100, one}, {"b", 200, two, 7}, {.name = "c", .every = 300, .run = one}};
Led a, b(3), list[] = {Led(1), Led(2, Led::OFF)};
int gap = 2;
Blinker blinker(b, gap);
Panel panel;
Machine machine;
int freeCount = 0;
struct Tracker {
  int id;
  Tracker() : id(++freeCount) {}
  ~Tracker() { freeCount--; }
};
int nested(int n) { Tracker t; return n ? nested(n - 1) : freeCount; }
void setup() {
  Serial.begin(115200); Serial.println(a.pin()); Serial.println(a.mode()); Serial.println(b.pin());
  Serial.println(list[1].mode()); Serial.println(Led::ON + Led::COUNT); Serial.println(Led::sum()); Serial.println(Led::PINS[2]);
  Serial.println(a.big());
  a.tick().tick(4).tick();
  a.state("a");
  Led::Config c;
  c.pin = 20;
  Led d(c); Serial.println(d.pin()); Serial.println(d.mode() == Led::BLINK);
  Led::Meter m;
  m.tick(); Serial.println(m.read());
  Led::Mode mode = Led::FADE; Serial.println(mode);
  blinker.go();
  gap = 10;
  blinker.go(); Serial.println(b.read());
  blinker.which().tick(1); Serial.println(b.read()); Serial.println(blinker.done());
  panel.begin();
  panel.button().press();
  panel.button().press();
  panel.button().onPlain([](Button &x) { Serial.print("plain "); Serial.println(x.count()); });
  panel.button().press();
  Settings::get().set(9); Serial.println(Settings::get().read());
  Settings &st = Settings::get();
  st.set(4); Serial.println(Settings::get().read());
  for (int i = 0; i < 5; i++) machine.step(); Serial.println();
  Matrix mx = {{{1, 2, 3}, {4, 5, 6}}}; Serial.println(mx.rows());
  mx.row(1)[2] = 60; Serial.println(mx.a[1][2]);
  Matrix my = mx;
  my.a[0][0] = 9; Serial.println(mx.a[0][0]);
  Tree root(5);
  for (int v : {3, 8, 1, 4, 9}) root.add(v);
  root.walk(); Serial.println();
  Outer o; Serial.println(o.ask());
  for (const Task &t : tasks) {
    t.run();
    Serial.print(t.name);
    Serial.print(t.every + t.last);
    Serial.print(' ');
  }
  Serial.println(); Serial.println(nested(3)); Serial.println(freeCount);
  int x{7}, y = {8}; Serial.println(x * y);
  struct Local { int q; int sq() { return q * q; } } lo = {6};
  Serial.println(lo.sq());
  Led *p = new Led{11}; Serial.println(p->pin());
  delete p;
  auto q = new Led[2]; Serial.println(q[1].pin());
  delete[] q;
  const Led &r = a; Serial.println(r.read());
  Led copy = a;
  copy.tick(); Serial.println(copy.read() - a.read());
  void (Led::*say)(const char *) = &Led::state;
  (a.*say)("ptr");
  (&b->*say)("ptr2");
  int (Led::*get)() const = &Led::read; Serial.println((a.*get)());
}
void loop() {
  static int n = 0;
  n += gap; Serial.println(n);
}
