#define LEN(a) (sizeof(a) / sizeof((a)[0]))
#define SQUARE(x) ((x) * (x))
#define DEBUG 1
typedef void (*Task)(); typedef unsigned long Time; using Num = float;
struct Item { const char *name; int price; float ratio; }; Item items[] = {{"elma", 5, 0.5}, {"armut", 7, 0.25}, {"kiraz", 12}};
struct Node { int value; Node *next; }; Node n3 = {3, nullptr}, n2 = {2, &n3}, n1 = {1, &n2};
struct Vec { float x, y; Vec(float a = 0, float b = 0) : x(a), y(b) {} Vec add(const Vec &o) const { return Vec(x + o.x, y + o.y); } Vec &scale(float k) { x *= k; y *= k; return *this; } float dot(Vec o) { return x * o.x + y * o.y; } };
class Button { private: byte pin; bool last = false; unsigned int presses; public: Button(byte p); bool update(bool now); unsigned int count() { return presses; } static int zero() { return 0; } byte getPin() const { return pin; } };
Button::Button(byte p) { pin = p; presses = 0; } bool Button::update(bool now) { bool hit = now && !last; last = now; if (hit) presses++; return hit; }
class Queue { int data[8]; int head = 0, tail = 0; public: void push(int v) { data[tail] = v; tail = (tail + 1) % 8; } int pop() { int v = data[head]; head = (head + 1) % 8; return v; } bool empty() { return head == tail; } int size() { return (tail - head + 8) % 8; } };
enum Mode { OFF, SLOW, FAST, MODES }; const char *modeNames[MODES] = {"off", "slow", "fast"}; enum class Light : byte { Red = 1, Green = 2, Blue = 4 };
Button b1(4), b2(5); Button all[] = {Button(8), Button(9)}; Queue q; Mode mode = OFF; int hits = 0; void a_() { hits++; } void b_() { hits += 10; } Task tasks[] = {a_, b_, a_}; int matrix[3][3]; volatile int ticks = 0; const int PRIMES[] = {2, 3, 5, 7, 11};
int sum(const int *list, int n) { int s = 0; while (n--) s += *list++; return s; } int depth(Node *n) { return n ? 1 + depth(n->next) : 0; } void bump(int *p) { (*p)++; } void change(Item &it) { it.price *= 2; it.name = "yeni"; } Item cheaper(Item a, Item b) { return a.price < b.price ? a : b; } int &ref(int i) { static int box[3]; return box[i]; } void sort_(int a[], int n) { for (int i = 0; i < n - 1; i++) for (int j = 0; j < n - 1 - i; j++) if (a[j] > a[j + 1]) { int t = a[j]; a[j] = a[j + 1]; a[j + 1] = t; } } float average(int a, int b) { return (a + b) / 2; } float average(float a, float b) { return (a + b) / 2; } int gcd(int a, int b) { while (b) { int t = a % b; a = b; b = t; } return a; } bool prime(int n) { if (n < 2) return false; for (int i = 2; i * i <= n; i++) if (n % i == 0) return false; return true; }
void setup() {
  Serial.begin(115200); Serial.println(LEN(items)); for (Item &i : items) { Serial.print(i.name); Serial.print(' '); Serial.print(i.price); Serial.print(' '); Serial.println(i.ratio); } change(items[0]); Serial.println(items[0].name); Serial.println(items[0].price); Item c = cheaper(items[1], items[2]); c.price = 99; Serial.println(items[1].price); Serial.println(c.price);
  for (Node *n = &n1; n; n = n->next) Serial.print(n->value); Serial.println(); Serial.println(depth(&n1)); n1.next->value = 9; Serial.println(n2.value); Serial.println(n1.next->next->value);
  Vec v(1, 2), w = {3, 4}, z; Serial.println(v.add(w).x); Serial.println(v.dot(w)); v.scale(2).scale(3); Serial.println(v.y); Serial.println(z.x); z = v; z.x = -1; Serial.println(v.x); Vec *pv = &z; pv->scale(10); Serial.println(z.x); Vec arr[2] = {Vec(1, 1), {2, 2}}; Serial.println(arr[1].add(arr[0]).y);
  bool seq[] = {0, 1, 1, 0, 1, 0, 1, 1}; for (bool s : seq) if (b1.update(s)) Serial.print('!'); Serial.println(b1.count()); Serial.println(b2.count()); Serial.println(all[1].getPin()); all[1].update(true); Serial.println(all[1].count()); Serial.println(all[0].count());
  for (int i = 0; i < 5; i++) q.push(i * i); Serial.println(q.size()); while (!q.empty()) { Serial.print(q.pop()); Serial.print(' '); } Serial.println(); for (Task t : tasks) t(); Serial.println(hits); tasks[1](); Serial.println(hits); Task cur = tasks[0]; cur(); if (cur) (*cur)(); Serial.println(hits); cur = nullptr; Serial.println(cur == nullptr);
  for (int m = OFF; m < MODES; m++) Serial.print(modeNames[m]); Serial.println(); mode = FAST; mode = (Mode)((mode + 2) % MODES); Serial.println(mode); switch (mode) { case OFF: Serial.println("k"); break; case SLOW: { int x = 5; Serial.println(x); break; } case FAST: case MODES: Serial.println("h"); } Light l = Light::Green; Serial.println((int)l); Serial.println(l == Light::Green); byte mask = (byte)Light::Red | (byte)Light::Blue; Serial.println(mask);
  for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) matrix[i][j] = i * 3 + j; int tr = 0; for (int i = 0; i < 3; i++) tr += matrix[i][i]; Serial.println(tr); Serial.println(sum(matrix[1], 3)); Serial.println(sum(PRIMES, 5)); Serial.println(sum(PRIMES + 2, 2)); Serial.println(sum(&PRIMES[3], 1)); int k = 5; bump(&k); Serial.println(k); ref(1) = 7; ref(1)++; Serial.println(ref(1)); Serial.println(ref(0)); int un[] = {5, 2, 9, 1, 7}; sort_(un, 5); for (int x : un) Serial.print(x); Serial.println();
  Serial.println(average(3, 4)); Serial.println(average(3.0f, 4.0f)); Serial.println(gcd(84, 36)); for (int i = 0; i < 30; i++) if (prime(i)) { Serial.print(i); Serial.print(','); } Serial.println(); Serial.println(SQUARE(3 + 1)); static int once = 3; once++; Serial.println(once); int x = 3, *px = &x; *px += 4; Serial.println(x); int **pp = &px; **pp = 1; Serial.println(x); int y = (x == 1) ? 10 : 20, u; u = y = 4; Serial.println(u + y); Serial.println(!x); Serial.println(!!x); Serial.println(x || (y = 100)); Serial.println(y); Serial.println(x && (y = 50)); Serial.println(y); y = 1, x = 2; Serial.println(x + y);
#if DEBUG
  Serial.println("debug");
#else
  Serial.println("yok");
#endif
#ifdef NOPE
  bozuk satir
#elif defined(DEBUG) && DEBUG > 0
  Serial.println("elif");
#endif
  for (int i = 0; i < 3; i++) { for (int j = 0; j < 3; j++) { if (j == 1) continue; if (i == 2) break; Serial.print(i * 10 + j); Serial.print(' '); } } Serial.println(); int shadow = 1; { int shadow = 2; Serial.println(shadow); } Serial.println(shadow); auto lambda = [](int a, int b) { return a * b; }; Serial.println(lambda(6, 7)); const int big = 1000; long prod = (long)big * big; Serial.println(prod); Serial.println(Button::zero()); unsigned long now = 4294967290UL, then = 4294967000UL; Serial.println(now - then); now += 20; Serial.println(now - then); uint8_t wrap = 5; wrap -= 10; Serial.println(wrap); Serial.println(5 - (uint8_t)10); Serial.println(sizeof(Item) > 0); Serial.println(static_cast<int>(3.9)); Num r = 7; Serial.println(r / 2); Time tt = 5; Serial.println(tt);
}
void loop() { static byte n = 254; n++; Serial.println(n); }
