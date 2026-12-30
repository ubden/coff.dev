#include <memory>
#include <vector>
#include <string>
#include <optional>
#include <limits>
#include <map>
#include <algorithm>
class Lamp {
  String name; int pin;
 public:
  Lamp(String n, int p) : name(n), pin(p) { Serial.print("+"); Serial.println(name); }
  ~Lamp() { Serial.print("-"); Serial.println(name); }
  void on() { Serial.print(name); Serial.println(" on"); }
  int where() const { return pin; }
};
struct Shape { virtual ~Shape() {} virtual float area() const = 0; };
struct Square : Shape { float a; Square(float a) : a(a) {} float area() const override { return a * a; } };
struct Circle : Shape { float r; Circle(float r) : r(r) {} float area() const override { return 3 * r * r; } };
std::optional<int> find(const std::vector<int> &v, int x) { for (size_t i = 0; i < v.size(); i++) if (v[i] == x) return (int)i; return std::nullopt; }
template <typename T> T total(const std::vector<T> &v) { T s{}; for (const T &x : v) s += x; return s; }
struct Counter { static int made; int id; Counter(int i) : id(i) { made++; } Counter(const Counter &o) : id(o.id) { made++; } ~Counter() { made--; } };
int Counter::made = 0;
void setup() {
  Serial.begin(115200);
  { auto a = std::make_unique<Lamp>("red", 5); a->on(); std::unique_ptr<Lamp> b(new Lamp("blue", 6)); b = std::move(a); if (!a) Serial.println("empty"); Serial.println(b->where()); (*b).on(); }
  { std::shared_ptr<Lamp> a = std::make_shared<Lamp>("green", 7); { auto b = a; Serial.println((int)a.use_count()); } Serial.println((int)a.use_count()); }
  std::vector<std::unique_ptr<Shape>> shapes; shapes.push_back(std::make_unique<Square>(2)); shapes.emplace_back(new Circle(1)); float sum = 0; for (auto &s : shapes) sum += s->area(); Serial.println(sum);
  std::vector<Shape *> raw = {new Square(3), new Circle(2)}; for (Shape *s : raw) { Serial.println(s->area()); delete s; } raw.clear();
  std::vector<int> v = {4, 8, 15}; if (auto at = find(v, 15)) Serial.println(*at); Serial.println(find(v, 3).has_value()); Serial.println(find(v, 3).value_or(-1));
  Serial.println(total(v)); Serial.println(total(std::vector<float>{0.5, 0.25}));
  { std::vector<Counter> c; for (int i = 0; i < 5; i++) c.emplace_back(i); Serial.println(Counter::made); c.erase(c.begin() + 1); Serial.println(Counter::made); auto d = c; Serial.println(Counter::made); c.pop_back(); d.clear(); Serial.println(Counter::made); Serial.println(c[1].id); }
  Serial.println(Counter::made);
  Serial.println(std::numeric_limits<int>::max()); Serial.println(std::numeric_limits<uint8_t>::max()); Serial.println(std::numeric_limits<int16_t>::min()); Serial.println(std::numeric_limits<float>::max() > 1e38);
  std::string s = "hello"; s += " world"; s.push_back('!'); Serial.println(s.c_str()); Serial.println((int)s.length()); Serial.println(s.substr(6, 5).c_str()); Serial.println((int)s.find("world")); Serial.println(s.find('z') == std::string::npos);
  s[0] = 'H'; std::string t = s + "?" + std::to_string(42); Serial.println(t.c_str()); s.erase(5); Serial.println(s.c_str()); Serial.println(s == "Hello"); Serial.println(std::stoi("123") + 1); s.insert(0, ">> "); Serial.println(s.c_str()); s.replace(0, 3, "<"); Serial.println(s.c_str());
  std::map<std::string, float> prices; prices["tea"] = 2.5; prices["cake"] = 4; for (auto &p : prices) { Serial.print(p.first.c_str()); Serial.println(p.second); }
  std::vector<std::string> words = {"pear", "fig", "apple"}; std::sort(words.begin(), words.end(), [](const std::string &a, const std::string &b) { return a.size() < b.size(); }); for (auto &w : words) Serial.println(w.c_str());
  std::string up = "abc"; for (char &c : up) c = toupper(c); std::reverse(up.begin(), up.end()); Serial.println(up.c_str()); Serial.println(String(up.c_str()) + "x");
  std::string line = "a,bb,ccc"; size_t from = 0, at; while ((at = line.find(',', from)) != std::string::npos) { Serial.println(line.substr(from, at - from).c_str()); from = at + 1; } Serial.println(line.substr(from).c_str());
  std::pair<int, String> pr(3, "three"); Serial.println(pr.first + pr.second.length()); Serial.println(pr.second); std::swap(v[0], v[2]); Serial.println(v[0]);
}
void loop() {}
