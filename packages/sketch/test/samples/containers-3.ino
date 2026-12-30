#include <vector>
#include <map>
#include <set>
#include <deque>
#include <string>
#include <algorithm>
#include <memory>
#include <functional>
#include <optional>
#include <array>
struct Step { String name; int ms; };
class Buffer {
  std::vector<float> list; size_t most;
 public:
  explicit Buffer(size_t n) : list(n), most(n) { list.clear(); list.reserve(n); }
  void add(float x) { if (list.size() == most) list.erase(list.begin()); list.push_back(x); }
  float mean() const { if (list.empty()) return 0; float s = 0; for (float x : list) s += x; return s / list.size(); }
  float median() const { auto copy = list; std::sort(copy.begin(), copy.end()); return copy[copy.size() / 2]; }
  size_t size() const { return list.size(); }
};
class Events {
  std::map<String, std::vector<std::function<void(int)>>> all;
 public:
  void on(const String &name, std::function<void(int)> f) { all[name].push_back(f); }
  void fire(const String &name, int v) { auto it = all.find(name); if (it == all.end()) { Serial.println("nobody"); return; } for (auto &f : it->second) f(v); }
};
struct Node { int value; std::unique_ptr<Node> next; Node(int v) : value(v) {} };
enum class State { Idle, Run, Stop };
std::map<State, const char *> names = {{State::Idle, "idle"}, {State::Run, "run"}, {State::Stop, "stop"}};
std::vector<Step> steps = {{"red", 300}, {"yellow", 100}, {"green", 200}};
std::map<String, std::vector<int>> table = {{"a", {1, 2, 3}}, {"b", {4}}};
static std::vector<std::pair<int, String>> pairs{{2, "two"}, {1, "one"}};
std::vector<int> make(bool yes) { if (yes) return {7, 8, 9}; return {}; }
int longest(const std::vector<String> &v) { size_t n = 0; for (const auto &s : v) n = std::max(n, (size_t)s.length()); return n; }
void grow(std::vector<int> &v, int n) { while (n--) v.push_back(v.size()); }
void setup() {
  Serial.begin(115200);
  Buffer b(3); for (float x : {1.0f, 5.0f, 3.0f, 9.0f}) b.add(x); Serial.println(b.mean()); Serial.println(b.median()); Serial.println((int)b.size());
  Events e; int sum = 0; e.on("hit", [&sum](int v) { sum += v; }); e.on("hit", [](int v) { Serial.print("got "); Serial.println(v); }); e.fire("hit", 4); e.fire("hit", 5); e.fire("miss", 1); Serial.println(sum);
  Serial.println(names[State::Run]); Serial.println((int)names.size());
  std::sort(steps.begin(), steps.end(), [](const Step &a, const Step &b) { return a.name < b.name; }); for (const Step &s : steps) { Serial.print(s.name); Serial.print(' '); } Serial.println();
  auto slow = std::max_element(steps.begin(), steps.end(), [](const Step &a, const Step &b) { return a.ms < b.ms; }); Serial.println(slow->name);
  auto it = std::find_if(steps.begin(), steps.end(), [](const Step &s) { return s.name == "green"; }); Serial.println(it != steps.end() ? it->ms : -1);
  for (std::map<String, std::vector<int>>::iterator i = table.begin(); i != table.end(); ++i) { Serial.print(i->first); Serial.print((int)i->second.size()); Serial.print(' '); } Serial.println();
  table["c"].push_back(5); table["a"][1] = 20; for (const auto &[k, list] : table) { Serial.print(k); for (int x : list) { Serial.print(','); Serial.print(x); } Serial.print(' '); } Serial.println();
  std::sort(pairs.begin(), pairs.end()); Serial.println(pairs[0].second); for (auto &[n, s] : pairs) { n *= 10; Serial.print(n); Serial.print(s); } Serial.println();
  Serial.println((int)make(true).size()); Serial.println((int)make(false).size()); Serial.println(make(true)[1]);
  Serial.println(longest({"a", "four", "to"}));
  std::vector<int> v; grow(v, 4); v = {4, 5, 6}; v.assign(2, 9); v.assign({1, 2, 3, 4}); v.insert(v.begin() + 2, 2, 7); for (int x : v) Serial.print(x); Serial.println(); v.erase(v.begin(), v.begin() + 2); Serial.println(v.front());
  v.erase(std::remove_if(v.begin(), v.end(), [](int x) { return x % 2; }), v.end()); Serial.println((int)v.size()); std::swap(v[0], v.back()); std::vector<int> w; w.swap(v); Serial.println((int)v.size() * 10 + (int)w.size());
  for (std::vector<int>::iterator i = w.begin(); i != w.end(); i++) *i += 1; for (size_t i = 0; i < w.size(); ++i) Serial.print(w.at(i)); Serial.println(); for (std::vector<int>::const_iterator i = w.cbegin(); i != w.cend(); ++i) Serial.print(*i); Serial.println();
  std::unique_ptr<Node> head(new Node(1)); head->next = std::unique_ptr<Node>(new Node(2)); head->next->next.reset(new Node(3)); for (Node *n = head.get(); n; n = n->next.get()) Serial.print(n->value); Serial.println();
  std::vector<std::shared_ptr<Node>> many(2); many[0] = std::make_shared<Node>(5); many[1] = many[0]; many[1]->value = 6; Serial.println(many[0]->value); Serial.println((int)many[0].use_count()); many.pop_back(); Serial.println((int)many[0].use_count());
  std::array<std::array<int, 3>, 2> m = {{{1, 2, 3}, {4, 5, 6}}}; int t = 0; for (auto &row : m) for (int x : row) t += x; Serial.println(t); Serial.println(m[1][0]);
  std::optional<float> o; Serial.println(o.has_value()); o = 2.5; Serial.println(*o); if (o) Serial.println(o.value() * 2); o.reset(); Serial.println(o.value_or(1.5));
  std::set<String> tags; for (const char *x : {"b", "a", "b"}) tags.insert(x); for (auto &x : tags) Serial.print(x); Serial.println((int)tags.size()); if (tags.insert("a").second) Serial.println("new"); else Serial.println("old");
  std::map<char, int> count; for (char c : std::string("banana")) count[c]++; for (auto &p : count) { Serial.print(p.first); Serial.print(p.second); } Serial.println();
  std::map<int, String, std::greater<int>> down = {{1, "x"}, {3, "z"}, {2, "y"}}; for (auto &p : down) Serial.print(p.second); Serial.println(); Serial.println(down.begin()->first); auto low = count.lower_bound('b'); Serial.println(low->first); count.erase(count.begin()); Serial.println((int)count.size());
  std::vector<char> text(5, 'x'); text[1] = 'y'; text.push_back(0); Serial.println(text.data()); std::vector<uint8_t> raw(3); memcpy(raw.data(), "abc", 3); Serial.println(raw[2]); memset(&raw[0], 7, raw.size()); Serial.println(raw[1]);
  std::deque<Step> line; line.push_back({"one", 1}); line.push_front({"zero", 0}); line.emplace_back(Step{"two", 2}); Serial.println(line[1].name + line.back().name); while (line.size() > 1) line.pop_back(); Serial.println(line.front().name);
}
int runs = 0;
void loop() { static std::vector<int> seen; seen.push_back(runs++ * 2); Serial.println((int)seen.size() * 100 + seen.back()); }
