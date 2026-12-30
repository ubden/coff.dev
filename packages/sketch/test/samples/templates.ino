// Templates, functions that take anything, objects that lead to others.
template <typename T> T larger(T a, T b) { return a > b ? a : b; }
template <class T, class U> auto add(T a, U b) -> decltype(a + b) { return a + b; }
template <typename T> void swapAll(T &a, T &b) { T c = a; a = b; b = c; }
template <typename T, size_t N> size_t count(const T (&)[N]) { return N; }
template <typename T, int N> T total(T (&list)[N]) { T s = 0; for (T &v : list) s += v; return s; }
template <typename T> void line(const T &v) { Serial.print("<"); Serial.print(v); Serial.println(">"); }
template <> void line<bool>(const bool &v) { Serial.println(v ? "yes" : "no"); }
template <typename T, int SIZE = 4> class Ring {
  T data[SIZE];
  int head = 0, used = 0;
public:
  static const int ROOM = SIZE;
  static int all;
  bool push(const T &v) {
    if (used == SIZE) return false;
    data[(head + used++) % SIZE] = v;
    all++;
    return true;
  }
  T pop() {
    T v = data[head];
    head = (head + 1) % SIZE;
    used--;
    return v;
  }
  int size() const { return used; }
  T &operator[](int i) { return data[(head + i) % SIZE]; }
  template <typename F> void each(F f) { for (int i = 0; i < used; i++) f((*this)[i]); }
  void clear();
};
template <typename T, int SIZE> int Ring<T, SIZE>::all = 0;
template <typename T, int SIZE> void Ring<T, SIZE>::clear() { used = 0; head = SIZE - 1; }
template <byte PIN, bool HIGH_ON = true> struct Led {
  bool on = false;
  void set(bool v) { on = v; Serial.print(PIN); Serial.println(on == HIGH_ON ? " high" : " low"); }
  static byte pin() { return PIN; }
};
template <typename T> struct Pair {
  T a, b;
  Pair(T x, T y) : a(x), b(y) {}
  T sum() const { return a + b; }
  Pair<T> flip() const { return Pair<T>(b, a); }
};
template <typename T> Pair<T> both(T a, T b) { return Pair<T>(a, b); }
template <typename T> T first(const Pair<T> &p) { return p.a; }
template <typename T> class Base {
protected:
  T value;
public:
  Base(T v) : value(v) {}
  virtual T get() const { return value; }
  virtual ~Base() {}
};
class Twice : public Base<int> {
public:
  Twice(int v) : Base<int>(v) {}
  int get() const override { return value * 2; }
};
template <typename D> struct Shape { int area() { return static_cast<D *>(this)->w() * 10; } };
struct Square : Shape<Square> { int w() { return 3; } };
template <typename T> struct Own {
  T *p;
  explicit Own(T *q = nullptr) : p(q) {}
  ~Own() { if (p) Serial.println("freed"); delete p; }
  Own(const Own &) = delete;
  Own &operator=(const Own &) = delete;
  Own(Own &&o) : p(o.p) { o.p = nullptr; }
  T *operator->() const { return p; }
  T &operator*() const { return *p; }
  explicit operator bool() const { return p != nullptr; }
};
struct Node {
  int v;
  Node *next = nullptr;
  Node(int x) : v(x) {}
  int more() const { return v + 1; }
};
template <typename T> T average(const T *list, int n) {
  T s = 0;
  for (int i = 0; i < n; i++) s += list[i];
  return s / n;
}
template <int N> int power(int x) { int r = 1; for (int i = 0; i < N; i++) r *= x; return r; }
template <typename F> void times(int n, F f) { for (int i = 0; i < n; i++) f(i); }
template <class T> inline Print &operator<<(Print &obj, T arg) { obj.print(arg); return obj; }
enum End { endl };
inline Print &operator<<(Print &obj, End) { obj.println(); return obj; }
template <typename T> constexpr T limit(T v, T lo, T hi) { return v < lo ? lo : v > hi ? hi : v; }
template <typename T> using Four = Ring<T, 4>;
int plus1(int x) { return x + 1; }
Ring<int> ring;
Ring<float, 2> small;
Led<13> led;
Led<7, false> dark;
struct Handler { const char *name; std::function<int(int)> work; };
void setup() {
  Serial.begin(115200); Serial.println(larger(3, 9)); Serial.println(larger(2.5, 1.5)); Serial.println(larger<long>(3, 70000L));
  Serial.println(larger('a', 'c'));
  int a = 1, b = 2;
  swapAll(a, b); Serial.println(a * 10 + b);
  String s = "x", t = "y";
  swapAll(s, t); Serial.println(s + t);
  int nums[] = {4, 8, 15};
  float parts[4] = {0.5, 0.25}; Serial.println((int)count(nums)); Serial.println((int)count(parts)); Serial.println(total(nums));
  Serial.println(total(parts));
  line(5);
  line("text");
  line(2.5f);
  line(true);
  line(String("s"));
  for (int i = 0; i < 6; i++) Serial.print(ring.push(i * i)); Serial.println(); Serial.println(ring.pop());
  Serial.println(ring.size());
  ring[0] = 50; Serial.println(ring[0] + ring[1]);
  int sum = 0;
  ring.each([&sum](int v) { sum += v; }); Serial.println(sum); Serial.println(Ring<int>::ROOM + Ring<float, 2>::ROOM);
  small.push(1.5); Serial.println(small[0]); Serial.println(Ring<int, 4>::all); Serial.println(Ring<float, 2>::all);
  ring.clear();
  ring.push(3); Serial.println(ring.pop());
  led.set(true);
  dark.set(true); Serial.println(Led<13>::pin() + dark.pin());
  Pair<int> p(3, 4); Serial.println(p.sum()); Serial.println(p.flip().a); Serial.println(both(1.5, 2.0).sum());
  Serial.println(first(p));
  Pair<Pair<int>> *none = nullptr; Serial.println(none == nullptr);
  Twice tw(21);
  Base<int> &bs = tw; Serial.println(bs.get());
  Square sq; Serial.println(sq.area());
  {
    Own<Node> o(new Node(5));
    Serial.println(o->v);
    Serial.println((*o).more());
    o->v = 9;
    if (o) Serial.println(o->more());
    Own<Node> q(std::move(o));
    Serial.println(o ? "still" : "moved");
    Serial.println(q->v);
  }
  Serial.println(average(nums, 3)); Serial.println(average(parts, 2), 3); Serial.println(power<3>(5));
  times(3, [](int i) { Serial.print(i); }); Serial.println();
  Serial << "x=" << 5 << ' ' << 2.5 << endl; Serial.println(limit(500, 0, 255));
  Four<char> letters;
  letters.push('q'); Serial.println(letters.pop());
  int (*f)(int) = plus1; Serial.println(f(1));
  std::function<int(int)> g = [a](int x) { return x * a; }
  ; Serial.println(g(21));
  Handler hs[] = {{"one", plus1}, {"two", g}};
  for (auto &h : hs) { Serial.print(h.name); Serial.println(h.work(10)); }
  Serial.println(add(2, 0.5)); Serial.println(add(1, 2));
  auto cmp = larger<int>; Serial.println(cmp(4, 2));
}
void loop() {
}
