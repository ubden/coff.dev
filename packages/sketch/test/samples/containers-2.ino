#include <vector>
#include <map>
#include <set>
#include <deque>
#include <queue>
#include <stack>
#include <list>
#include <array>
#include <algorithm>
#include <numeric>
#include <functional>
#include <unordered_map>
template <typename C> void show(const char *name, const C &list) { Serial.print(name); Serial.print(':'); for (const auto &x : list) { Serial.print(' '); Serial.print(x); } Serial.println(); }
std::map<String, int> stock = {{"led", 5}, {"button", 2}};
std::vector<String> names{"Ada", "Can", "Bora"};
std::queue<int> jobs;
std::array<int, 4> four = {4, 3, 2, 1};
struct Point { int x; int y; };
std::vector<std::function<int(int)>> steps;
Point where() { return {3, 4}; }
std::vector<int> squares(int n) { std::vector<int> out; for (int i = 1; i <= n; i++) out.push_back(i * i); return out; }
void setup() {
  Serial.begin(115200);
  stock["relay"] = 7; stock["led"]++; stock["fan"];
  for (auto &[name, n] : stock) { Serial.print(name); Serial.print('='); Serial.println(n); }
  Serial.println((int)stock.count("led")); Serial.println((int)stock.erase("led")); Serial.println((int)stock.size());
  auto it = stock.find("relay"); if (it != stock.end()) { it->second *= 2; Serial.println(it->first + " " + String(it->second)); }
  auto [spot, fresh] = stock.insert({"led", 1}); Serial.println(fresh); Serial.println(spot->first);
  Serial.println(stock.insert(std::make_pair("led", 9)).second);
  stock.emplace("x", 1); Serial.println(stock.at("x"));
  std::sort(names.begin(), names.end()); show("names", names); names.insert(names.begin(), "Zoe"); names.resize(2); show("names", names);
  Serial.println(names[0] + names.back()); names[1] += "!"; Serial.println(names[1]); Serial.println((int)names[1].length());
  for (int i = 0; i < 5; i++) jobs.push(i * 2); int s = 0; while (!jobs.empty()) { s = s * 10 + jobs.front(); jobs.pop(); } Serial.println(s);
  std::stack<char> st; for (char c : {'a', 'b', 'c'}) st.push(c); while (!st.empty()) { Serial.print(st.top()); st.pop(); } Serial.println();
  std::priority_queue<int> pq; for (int x : {3, 9, 1, 7}) pq.push(x); while (pq.size()) { Serial.print(pq.top()); pq.pop(); } Serial.println();
  std::priority_queue<int, std::vector<int>, std::greater<int>> small; for (int x : {3, 9, 1, 7}) small.push(x); while (small.size()) { Serial.print(small.top()); small.pop(); } Serial.println();
  std::sort(four.begin(), four.end()); show("four", four); Serial.println((int)four.size()); four.fill(7); Serial.println(four[2] + four.back());
  std::set<int> seen{5, 1, 5, 3}; show("set", seen); Serial.println((int)seen.count(5)); seen.erase(5); seen.insert(2); show("set", seen); Serial.println(*seen.begin()); Serial.println(*seen.rbegin());
  std::deque<int> d; d.push_back(1); d.push_front(0); d.push_back(2); show("deque", d); d.pop_front(); Serial.println(d.front());
  std::list<int> l = {3, 1, 2, 3}; l.sort(); l.remove(3); l.push_front(9); show("list", l); for (auto i = l.begin(); i != l.end();) if (*i == 1) i = l.erase(i); else ++i; show("list", l);
  Point p = where(); auto [x, y] = where(); Serial.println(x * 10 + y); auto &[px, py] = p; px = 8; Serial.println(p.x);
  int raw[3] = {1, 2, 3}; auto [a, b, c] = raw; Serial.println(a + b + c); std::sort(raw, raw + 3, std::greater<int>()); Serial.println(raw[0]); std::sort(std::begin(raw), std::end(raw)); Serial.println(raw[0]);
  steps.push_back([](int v) { return v + 1; }); int by = 3; steps.push_back([by](int v) { return v * by; }); int v = 1; for (auto &f : steps) v = f(v); Serial.println(v);
  show("squares", squares(5)); auto sq = squares(4); std::reverse(sq.begin(), sq.end()); show("back", sq); Serial.println(sq == squares(4));
  int limit = 5; Serial.println((int)std::count_if(sq.begin(), sq.end(), [&](auto q) { return q > limit; }));
  std::vector<int> out; std::transform(sq.begin(), sq.end(), std::back_inserter(out), [](int q) { return q / 2; }); show("half", out);
  std::copy_if(sq.begin(), sq.end(), std::back_inserter(out), [](int q) { return q % 2 == 0; }); show("more", out);
  Serial.println(std::any_of(out.begin(), out.end(), [](int q) { return q == 8; })); Serial.println(std::all_of(out.begin(), out.end(), [](int q) { return q > 1; }));
  std::sort(out.rbegin(), out.rend()); show("down", out); out.erase(std::unique(out.begin(), out.end()), out.end()); show("unique", out);
  for (auto r = out.rbegin(); r != out.rend(); ++r) { Serial.print(*r); Serial.print(','); } Serial.println();
  std::iota(out.begin(), out.end(), 10); show("iota", out); std::rotate(out.begin(), out.begin() + 1, out.end()); show("rotate", out);
  Serial.println(std::max({3, 8, 5})); Serial.println(std::min({3, 8, 5})); Serial.println(std::clamp(15, 0, 10));
  auto [mn, mx] = std::minmax_element(out.begin(), out.end()); Serial.println(*mn + *mx);
  std::unordered_map<int, const char *> words; words[1] = "one"; words[2] = "two"; Serial.println(words[2]); Serial.println(words.count(3) ? "yes" : "no");
  float avg = std::accumulate(sq.begin(), sq.end(), 0.0) / sq.size(); Serial.println(avg);
  auto add = [](auto m, auto n) { return m + n; }; Serial.println(add(2, 3));
  std::vector<bool> flags(5, false); flags[2] = true; int on = 0; for (bool f : flags) on += f; Serial.println(on);
  std::vector<uint8_t> bytes = {1, 2, 3}; bytes.insert(bytes.end(), {4, 5}); Serial.println((int)bytes.size()); uint8_t *data = bytes.data(); data[0] = 200; Serial.println(bytes[0]);
  Serial.println((int)std::distance(bytes.begin(), std::lower_bound(bytes.begin() + 1, bytes.end(), 4)));
  struct Line { int from[2]; int to[2]; }; Line line = {1, 2, 3, 4}; Serial.println(line.to[0]);
}
void loop() {}
