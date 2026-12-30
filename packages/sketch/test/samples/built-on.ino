// Classes built on others, virtual functions, what runs when objects go.
int alive = 0;
class Animal {
protected:
  const char *name;
  int legs = 4;
public:
  Animal(const char *n) : name(n) {
    alive++;
    Serial.print("+");
    Serial.print(name);
    say();
  }
  virtual ~Animal() { alive--; Serial.print("-"); Serial.println(name); }
  virtual const char *sound() const { return "..."; }
  void say() const { Serial.print(" says "); Serial.println(sound()); }
  virtual int feet() const { return legs; }
  int twice() { return feet() * 2; }
};
class Dog : public Animal {
  int tricks;
public:
  Dog(const char *n, int t = 1) : Animal(n), tricks(t) {}
  ~Dog() override { Serial.print("bye dog "); Serial.println(tricks); }
  const char *sound() const override { return "woof"; }
  int count() const { return tricks; }
};
class Puppy final : public Dog {
public:
  Puppy() : Dog("puppy", 0) {}
  const char *sound() const override { return Dog::sound()[0] == 'w' ? "wif" : "?"; }
};
class Bird : public Animal {
public:
  using Animal::Animal;
  const char *sound() const { return "tweet"; }
  int feet() const { return 2; }
};
// An interface
struct Switchable { virtual void on() = 0; virtual void off() = 0; virtual ~Switchable() {} };
class Lamp : public Switchable {
  byte pin;
public:
  Lamp(byte p) : pin(p) {}
  void on() { Serial.print("on "); Serial.println(pin); }
  void off() override { Serial.print("off "); Serial.println(pin); }
};
class Fan : public Switchable {
  int speed = 0;
public:
  void on() override { speed += 10; Serial.print("fan "); Serial.println(speed); }
  void off() override { speed = 0; Serial.println("fan stops"); }
};
void all(Switchable **list, int n, bool on) { for (int i = 0; i < n; i++) on ? list[i]->on() : list[i]->off(); }
struct Point {
  int x, y;
  Point(int a = 0, int b = 0) : x(a), y(b) {}
  int sum() const { return x + y; }
};
struct Point3 : Point {
  int z = 7;
  Point3() {}
  Point3(int a, int b, int c) : Point(a, b), z(c) {}
  int sum() const { return Point::sum() + z; }
};
struct Plain { int a; float b; };
struct More : Plain { int c; };
int total(const Point &p) { return p.sum(); }
int copyOf(Point p) { p.x += 100; return p.sum(); }
void talk(Animal &a) { a.say(); }
struct Guard {
  const char *n;
  Guard(const char *t) : n(t) { Serial.print("("); Serial.print(n); }
  ~Guard() { Serial.print(n); Serial.print(")"); }
  bool ok() { return n[0] != 'x'; }
  int len() const { return strlen(n); }
};
int early(int v) {
  Guard g("g");
  if (v > 2) return v * 2;
  Guard h("h");
  return v;
}
Guard makeOne() { Guard local("m"); return local; }
int size(const Guard &g) { return g.len(); }
int take(Guard g) { return g.len() * 10; }
struct Box {
  Guard first{"f"};
  Guard second;
  Box() : second("s") { Serial.print("box"); }
  ~Box() { Serial.print("xob"); }
};
Dog rex("rex", 3);
Animal *zoo[3];
void setup() {
  Serial.begin(115200);
  talk(rex); Serial.println(rex.twice());
  zoo[0] = new Dog("fido", 5);
  zoo[1] = new Bird("tit");
  zoo[2] = new Puppy;
  for (Animal *a : zoo) { a->say(); Serial.println(a->twice()); }
  Dog *d = static_cast<Dog *>(zoo[0]); Serial.println(d->count());
  Animal *asked = zoo[1]; Serial.println(dynamic_cast<Dog *>(asked) == nullptr);
  Serial.println(dynamic_cast<Dog *>(zoo[2]) != nullptr);
  for (int i = 0; i < 3; i++) { delete zoo[i]; zoo[i] = nullptr; }
  delete zoo[0]; Serial.println(alive);
  {
    Puppy p;
    Animal &r = p;
    r.say();
    Animal *q = &p;
    Serial.println(q->sound());
    p.Animal::say();
  }
  Lamp l(5), m(6);
  Fan f;
  Switchable *things[] = {&l, &f, &m};
  all(things, 3, true);
  all(things, 3, true);
  all(things, 3, false);
  Point3 p(1, 2, 3), o; Serial.println(p.sum()); Serial.println(total(p)); Serial.println(copyOf(p)); Serial.println(p.x);
  Serial.println(o.sum());
  Point flat = p;
  flat.x = 9; Serial.println(flat.sum());
  Point *up = &p;
  up->y = 50; Serial.println(p.sum());
  flat = p; Serial.println(flat.y);
  More mo = {{1, 2.5}, 3}; Serial.println(mo.a + mo.c); Serial.println(mo.b);
  Plain &pl = mo;
  pl.a = 40; Serial.println(mo.a); Serial.println(early(1)); Serial.println(early(3));
  for (int i = 0; i < 4; i++) {
    Guard g("i");
    if (i == 1) continue;
    Guard k("k");
    if (i == 2) break;
    Serial.print(i);
  }
  Serial.println();
  { Guard a = makeOne(); Serial.print("|"); }
  Serial.println(); Serial.print(size(Guard("tmp"))); Serial.println(); Serial.print(take("abc")); Serial.println();
  if (Guard("x").ok() || Guard("y").ok()) Serial.print("yes"); Serial.println();
  if (Guard("a").ok() || Guard("b").ok()) Serial.print("yes"); Serial.println();
  int c = 3 > 2 ? Guard("one").len() : Guard("two").len(); Serial.println(c);
  { const Guard &held = Guard("held"); Serial.print("*"); Serial.print(held.len()); }
  Serial.println();
  { Box b; Serial.print("..."); }
  Serial.println();
  Guard *many = new Guard[2]{"p", "q"};
  delete[] many; Serial.println();
  { Guard row[2] = {"r", "t"}; Serial.print(row[1].n); }
  Serial.println();
  int w = 0;
  while (Guard("w").ok() && w < 2) w++; Serial.println(w);
  switch (Guard("sw").len()) { case 2: { Guard in("in"); Serial.print("two"); break; } default: Serial.print("no"); }
  Serial.println();
  Guard("gone"); Serial.println();
  makeOne(); Serial.println();
  makeOne().len(); Serial.println(alive);
}
void loop() {
  static Bird b("static");
  Guard g("l");
  if (b.feet() == 2) return; Serial.println("never");
}
