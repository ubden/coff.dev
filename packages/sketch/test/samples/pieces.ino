// Smaller things that people run into.
struct P {
  int x;
  int *own;
  P(int a) : x(a), own(new int(a)) {}
  P(const P &o) : x(o.x + 1), own(new int(*o.own)) {}
  ~P() { delete own; }
};
struct Plain { int a; char t[6]; };
class Shape {
public:
  virtual float area() const = 0;
  virtual const char *name() const { return "shape"; }
  virtual ~Shape() = default;
};
class Circle final : public Shape {
  float r;
public:
  explicit Circle(float x) : r(x) {}
  float area() const override { return 3 * r * r; }
  const char *name() const override { return "circle"; }
};
class Box : public Shape {
protected:
  float w, h;
public:
  Box(float a, float b) : w(a), h(b) {}
  float area() const override { return w * h; }
};
class Cube : public Box {
public:
  Cube(float a) : Box(a, a) {}
  const char *name() const override { return "cube"; }
  float area() const override { return Box::area() * 6; }
};
class Eye {
public:
  virtual int look() = 0;
};
class Ear {
public:
  virtual int hear() { return 3; }
};
class Head : public Eye, public Ear {
  int n = 1;
public:
  int look() override { return ++n; }
  int hear() override { return Ear::hear() + n; }
};
struct Settings {
  uint8_t mode;
  uint16_t speed;
  float gain;
  char name[8];
  bool on;
};
class Timer {
  unsigned long last = 0;
  const unsigned long every;
public:
  Timer(unsigned long e) : every{e} {}
  bool due(unsigned long now) { if (now - last < every) return false; last = now; return true; }
};
class Filter {
  static const int N = 4;
  float v[N] = {0};
  int i = 0;
public:
  float add(float x) {
    v[i++ % N] = x;
    float s = 0;
    for (float f : v) s += f;
    return s / N;
  }
};
class Queue {
  struct Item { int v; Item *next; };
  Item *first = nullptr, *last = nullptr;
  int n = 0;
public:
  ~Queue() { while (first) pop(); }
  void push(int v) {
    Item *it = new Item{v, nullptr};
    if (last) last->next = it;
    else first = it;
    last = it;
    n++;
  }
  int pop() {
    Item *it = first;
    int v = it->v;
    first = it->next;
    if (!first) last = nullptr;
    delete it;
    n--;
    return v;
  }
  int size() const { return n; }
};
enum class Step : uint8_t { Wait, Go, Stop };
Step operator++(Step &s, int) { Step old = s; s = static_cast<Step>((static_cast<uint8_t>(s) + 1) % 3); return old; }
const char *nameOf(Step s) {
  switch (s) { case Step::Wait: return "wait"; case Step::Go: return "go"; default: return "stop"; }
}
int plus(int a, int b = 2, int c = 3) { return a + b * c; }
long plus(long a) { return a + 1000; }
float plus(float a, float b) { return a * b; }
void change(int &a, int *b, int c) { a++; (*b)++; c++; }
void fill(int (&list)[3], int v) { for (int &x : list) x = v; }
void fill(Plain &p) { p.a = 9; strcpy(p.t, "new"); }
Plain make(int a) { Plain p = {a, "old"}; return p; }
Plain make2(int a) { return {a, "two"}; }
static int calls() { static int n = 0; return ++n; }
Shape *shapes[] = {new Circle(2), new Box(2, 3), new Cube(1)};
Timer timer(100);
Filter filter;
Queue q;
using Work = void (*)(int);
void w1(int x) { Serial.print(x); Serial.print("a "); }
void w2(int x) { Serial.print(x * 2); Serial.print("b "); }
const Work works[] = {w1, w2, [](int x) { Serial.print(x * 3); Serial.print("c "); }};
constexpr int square(int x) { return x * x; }
int table[square(3)];
template <typename T> struct Node { T v; Node<T> *next = nullptr; };
template <typename T> class List {
  Node<T> *head = nullptr;
  int n = 0;
public:
  void add(T v) { head = new Node<T>{v, head}; n++; }
  T sum() { T s = 0; for (Node<T> *p = head; p; p = p->next) s += p->v; return s; }
  struct It {
    Node<T> *p;
    T &operator*() { return p->v; }
    It &operator++() { p = p->next; return *this; }
    bool operator!=(const It &o) const { return p != o.p; }
  };
  It begin() { return It{head}; }
  It end() { return It{nullptr}; }
};
void setup() {
  Serial.begin(9600);
  P a(5), b(8);
  bool yes = calls() == 1;
  P c = yes ? a : b; Serial.println(c.x); Serial.println(*c.own);
  (yes ? a : b).x = 50; Serial.println(a.x);
  const P &r = yes ? a : b; Serial.println(r.x);
  Plain p = make(4), p2 = make2(6); Serial.println(p.t); Serial.println(p2.a);
  Plain p3 = yes ? p : p2;
  p3.a = 77; Serial.println(p.a);
  fill(p); Serial.println(p.a); Serial.println(p.t);
  Plain ps[2] = {{1, "x"}, make(3)};
  ps[0] = ps[1];
  ps[1].a = 0; Serial.println(ps[0].a);
  for (Shape *s : shapes) { Serial.print(s->name()); Serial.print(' '); Serial.println(s->area()); }
  for (auto &s : shapes) { delete s; s = nullptr; }
  Head h;
  Eye *e = &h;
  Ear &ear = h; Serial.println(e->look()); Serial.println(ear.hear()); Serial.println(h.look());
  Settings s = {};
  s.speed = 70000;
  s.gain = 1.5;
  strncpy(s.name, "motor", sizeof(s.name));
  s.on = !s.on;
  Settings t = s;
  t.name[0] = 'M'; Serial.println(s.speed); Serial.println(s.name); Serial.println(t.name); Serial.println(t.on);
  int due = 0;
  for (unsigned long now = 0; now < 1000; now += 30) if (timer.due(now)) due++; Serial.println(due);
  Serial.println(filter.add(4)); Serial.println(filter.add(8));
  q.push(3);
  q.push(4);
  q.push(5); Serial.println(q.pop() * 10 + q.size());
  Step st = Step::Wait;
  st++; Serial.println(nameOf(st));
  st++;
  st++; Serial.println(nameOf(st++)); Serial.println(nameOf(st)); Serial.println(plus(1)); Serial.println(plus(1, 1));
  Serial.println(plus(1, 1, 1)); Serial.println(plus(1L)); Serial.println(plus(1.5f, 2.0f));
  int x = 1, y = 1, z = 1;
  change(x, &y, z); Serial.println(x * 100 + y * 10 + z);
  int l3[3];
  fill(l3, 7); Serial.println(l3[2]);
  for (Work w : works) w(5); Serial.println();
  for (size_t i = 0; i < sizeof(works) / sizeof(works[0]); i++) works[i](i); Serial.println();
  Serial.println((int)(sizeof(table) / sizeof(table[0])));
  List<int> li;
  li.add(4);
  li.add(6);
  for (int v : li) { Serial.print(v); Serial.print(' '); }
  for (int &v : li) v++; Serial.println(li.sum());
  Node<float> nf{1.5f}; Serial.println(nf.v); Serial.println(nf.next == nullptr);
  int count = 0;
  auto tick = [&count](int by = 1) { count += by; return count; }
  ;
  tick(1);
  tick(5); Serial.println(count);
  auto keep = [count]() mutable { return ++count; }
  ;
  keep(); Serial.println(keep()); Serial.println(count);
  auto make3 = [](int k) { return [k](int v) { return v * k; } ; }
  ; Serial.println(make3(3)(14));
  int m[2][3] = {{1, 2, 3}, {4, 5, 6}};
  int (*row)[3] = m; Serial.println(row[1][2]);
  for (auto &rw : m) { for (int v : rw) Serial.print(v); }
  Serial.println();
  const char *names[] = {"a", "bb"};
  const char *const *np = names; Serial.println(np[1]); Serial.println(*(np + 1)[0]);
  if (int left = 7 % 4; left > 2) Serial.println(left);
  else Serial.println("none");
  switch (int k = 2; k) { case 2: Serial.println("two"); }
}
void loop() {
}
