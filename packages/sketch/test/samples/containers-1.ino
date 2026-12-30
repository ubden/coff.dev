#include <vector>
#include <algorithm>
#include <map>
#include <numeric>
struct Reading { int id; float value; };
std::vector<int> v = {5, 3, 9, 1};
void show(const std::vector<int> &list) { for (int x : list) { Serial.print(x); Serial.print(' '); } Serial.println((int)list.size()); }
void setup() {
  Serial.begin(115200);
  show(v);
  v.push_back(7); v.insert(v.begin() + 1, 42); show(v);
  std::sort(v.begin(), v.end()); show(v);
  std::sort(v.begin(), v.end(), [](int a, int b) { return a > b; }); show(v);
  std::sort(v.begin(), v.end(), std::greater<int>()); show(v);
  v.erase(v.begin()); v.pop_back(); show(v);
  v.erase(std::remove(v.begin(), v.end(), 5), v.end()); show(v);
  auto it = std::find(v.begin(), v.end(), 9);
  if (it != v.end()) Serial.println((int)(it - v.begin()));
  Serial.println(std::accumulate(v.begin(), v.end(), 0));
  Serial.println(*std::max_element(v.begin(), v.end()));
  std::vector<Reading> r;
  r.push_back({1, 2.5}); r.push_back({2, 1.5}); r.emplace_back(Reading{3, 9.0});
  std::sort(r.begin(), r.end(), [](const Reading &a, const Reading &b) { return a.value < b.value; });
  for (auto &x : r) { x.id *= 10; Serial.print(x.id); Serial.print('='); Serial.println(x.value); }
  std::sort(r.begin(), r.end(), [](const auto &a, const auto &b) { return a.id < b.id; });
  Serial.println(r[0].id);
  std::vector<std::vector<int>> grid(3, std::vector<int>(4, 1));
  grid[1][2] = 5; int sum = 0; for (auto &row : grid) for (int x : row) sum += x; Serial.println(sum);
  std::map<int, int> count; for (int x : {1, 2, 2, 3, 3, 3}) count[x]++;
  for (auto &p : count) { Serial.print(p.first); Serial.print(':'); Serial.println(p.second); }
  for (const auto &[key, n] : count) { Serial.print(key * n); Serial.print(' '); } Serial.println();
  if (count.find(5) == count.end()) Serial.println("no 5");
  auto [lo, hi] = std::make_pair(3, 4.5); Serial.println(lo * hi);
}
void loop() {}
