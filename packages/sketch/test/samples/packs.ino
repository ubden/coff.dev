// Templates that take any number of types and values.
void row() { Serial.println(); }
template <typename T, typename... Rest>
void row(T first, Rest... rest) {
  Serial.print(first);
  if (sizeof...(rest) > 0) Serial.print(", ");
  row(rest...);
}

template <typename... Args>
void say(const Args &...args) {
  (Serial.print(args), ...);
  Serial.println();
}
template <typename... Args>
void spaced(Args &&...args) {
  ((Serial.print(args), Serial.print(' ')), ...);
  Serial.println((int)sizeof...(Args));
}
template <typename... Args>
auto sum(Args... args) { return (0 + ... + args); }
template <typename... Args>
long minus(Args... args) { return (args - ...); }
template <typename... Args>
long less(Args... args) { return (... - args); }
template <typename... Args>
bool all(Args... args) { return (... && args); }
template <typename... Args>
bool any(Args... args) { return (args || ...); }

template <uint8_t... Pins>
class Leds {
 public:
  static const uint8_t count = sizeof...(Pins);
  void begin() {
    const uint8_t list[] = {Pins...};
    for (uint8_t p : list) { Serial.print('['); Serial.print(p); Serial.print(']'); }
    Serial.println();
  }
  int total() { return (Pins + ...); }
  void show(uint8_t bits) {
    int n = 0;
    ((Serial.print(Pins), Serial.print((bits >> n++) & 1 ? "+ " : "- ")), ...);
    Serial.println();
  }
};

struct Point {
  int x, y;
  const char *name;
  Point(int x, int y, const char *name) : x(x), y(y), name(name) {}
};
template <typename T, typename... Args>
T make(Args &&...args) { return T(std::forward<Args>(args)...); }
template <typename T, typename... Args>
T *fresh(Args... args) { return new T{args...}; }

template <typename F, typename... Args>
auto timed(const char *what, F f, Args... args) {
  Serial.print(what);
  Serial.print(": ");
  return f(args...);
}
int area(int a, int b) { return a * b; }
template <typename T>
T twice(T v) { return v * 2; }
template <typename... Args>
int doubled(Args... args) { return sum(twice(args)...); }

template <typename First, typename... Rest>
First largest(First a, Rest... rest) {
  First best = a;
  for (First v : {(First)rest...}) if (v > best) best = v;
  return best;
}

template <typename... Args>
class Event {
  void (*handlers[4])(Args...);
  int n = 0;
 public:
  void on(void (*h)(Args...)) { handlers[n++] = h; }
  void fire(Args... args) { for (int i = 0; i < n; i++) handlers[i](args...); }
};
void moved(int x, float y) { Serial.print(x); Serial.print('/'); Serial.println(y); }
void again(int x, float y) { Serial.println(x + y); }

template <typename... Args>
void format(char *to, size_t size, const char *how, Args... args) { snprintf(to, size, how, args...); }

template <typename T>
void one(T) { Serial.println("one"); }
template <typename... T>
void one(T...) { Serial.println("many"); }

template <int N, typename... Args>
int only(Args... args) {
  int list[] = {args...};
  return list[N];
}

class Log {
 public:
  template <typename... Args>
  Log &add(Args... args) { (put(args), ...); return *this; }
  void put(int v) { Serial.print('i'); Serial.print(v); }
  void put(const char *v) { Serial.print('t'); Serial.print(v); }
  void put(double v) { Serial.print('d'); Serial.print(v); }
};

void setup() {
  Serial.begin(115200);
  row(1, "two", 3.5, 'c');
  row();
  say("x=", 10, " y=", 2.25);
  say();
  spaced(1, "b", 'c');
  Serial.println(sum(1, 2, 3, 4));
  Serial.println(sum(1.5, 2));
  Serial.println(sum());
  Serial.println(minus(10, 3, 2));
  Serial.println(less(10, 3, 2));
  Serial.println(all(true, 1, 5 > 3));
  Serial.println(all());
  Serial.println(any(false, 0));
  Serial.println(any());
  Leds<3, 5, 9> leds;
  leds.begin();
  Serial.println(leds.total());
  Serial.println(Leds<3, 5, 9>::count);
  leds.show(0b101);
  Leds<13>().begin();
  Point p = make<Point>(3, 4, "corner");
  Serial.print(p.x + p.y); Serial.println(p.name);
  Point *q = fresh<Point>(7, 8, "new");
  Serial.print(q->x * q->y); Serial.println(q->name);
  delete q;
  Serial.println(timed("area", area, 6, 7));
  Serial.println(timed("lambda", [](int a) { return a + 1; }, 41));
  Serial.println(doubled(1, 2, 3));
  Serial.println(largest(3, 9, 4));
  Event<int, float> e;
  e.on(moved);
  e.on(again);
  e.fire(3, 1.5);
  Event<> none;
  none.on([]() { Serial.println("fired"); });
  none.fire();
  char text[32];
  format(text, sizeof(text), "%d-%s-%c", 5, "abc", 'z');
  Serial.println(text);
  one(1); one(1, 2); one();
  Serial.println(only<1>(10, 20, 30));
  Log().add(1, "a", 2.5).add().add(7);
  Serial.println();
}
void loop() {}
