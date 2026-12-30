import { takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import type { Type } from '../types.ts';

/**
 * The part of the C++ library that programs for the larger boards use: vector, map, sort and the like.
 * It is written in C++ here, so copies, destructors and own operators behave as they should.
 * A container keeps its things in a list that is exactly as long as they are many. So a wrong place is noticed.
 */

/** The functions below that C++ cannot say. Each one works on the list behind an address. */
const HANDS: Functions = {
  'void* __room()': () => new Ref([], 0),
  /** Takes some out, or makes room for some. */
  'void __cut(void* list, size_t from, size_t count)': (m: Machine, r: Ref, from: number, count: number) => {
    takes(m, 0, 0.004 * (r.at.length - from));
    r.at.splice(r.i + from, count);
  },
  'void __gap(void* list, size_t from, size_t count)': (m: Machine, r: Ref, from: number, count: number) => {
    takes(m, 0, 0.004 * (r.at.length - from));
    if (from === r.at.length) return;
    r.at.splice(from, 0, ...new Array<unknown>(count).fill(0));
  },
  /** Takes the one at `from` out and puts it in at `to`, before it. */
  'void __lift(void* list, size_t from, size_t to)': (m: Machine, r: Ref, from: number, to: number) => {
    takes(m, 0, 0.004 * (from - to));
    if (from !== to) r.at.splice(r.i + to, 0, ...r.at.splice(r.i + from, 1));
  },
  'void __turn(void* list, size_t count)': (m: Machine, r: Ref, count: number) => {
    takes(m, 0, 0.004 * count);
    r.at.splice(r.i, count, ...r.at.slice(r.i, r.i + count).reverse());
  },
  /** Does something have to run when one of these goes? */
  'bool __dies(any list)': (_m: Machine, _r: unknown, t: Type) => Number(t.k === 'ptr' && ends(t.to)),
  'void __lost()': (m: Machine) => m.stop('Bu anahtarla kaydedilmiş bir şey yok. Önce .count(anahtar) ya da .find(anahtar) ile var mı diye bak.', 'Nothing is stored under this key. Ask .count(key) or .find(key) before.'),
  'void __none()': (m: Machine) => m.stop('Bu std::optional boş. Önce .has_value() ile dolu mu diye bak ya da .value_or(...) kullan.', 'This std::optional is empty. Ask .has_value() before, or use .value_or(...).'),
  'double __most(any kind, int which)': (_m: Machine, _v: unknown, t: Type, which: number) => most(t, which),
  /** Letters of a std::string. */
  'void __add(void* letters, const char* text, size_t count)': (m: Machine, r: Ref, text: Ref, count: number) => {
    takes(m, 0, 0.01 * count);
    r.at.pop();
    for (let i = 0; i < count; i++) r.at.push(text.at[text.i + i]);
    r.at.push(0);
  },
  'int __seek(const char* text, size_t length, const char* part, size_t count, int from, int step)': (m: Machine, r: Ref, length: number, part: Ref, count: number, from: number, step: number) => {
    for (let i = Math.min(from, length - count); i >= 0 && i + count <= length; i += step) {
      takes(m, 0, 0.004);
      let k = 0;
      while (k < count && r.at[r.i + i + k] === part.at[part.i + k]) k++;
      if (k === count) return i;
    }
    return -1;
  },
};
const ends = (t: Type): boolean => (t.k === 'array' ? ends(t.of) : t.k === 'struct' && (!!t.ender || !!t.base && ends(t.base) || t.fields.some((f) => ends(f.type))));
/** The largest (0), the smallest (1) and the lowest (2) number of a type, and the smallest step at 1 (3). */
function most(t: Type, which: number): number {
  if (t.k !== 'num') return 0;
  if (t.float) return t.size === 4 ? [3.4028234663852886e38, 1.1754943508222875e-38, -3.4028234663852886e38, 1.1920928955078125e-7][which]! : [Number.MAX_VALUE, 2.2250738585072014e-308, -Number.MAX_VALUE, Number.EPSILON][which]!;
  if (which === 3) return 0;
  if (t.name === 'bool') return which ? 0 : 1;
  const bits = t.size * 8 - Number(t.signed);
  // The largest numbers of 64 bits are a little beyond what fits here.
  return which ? (t.signed ? -(2 ** bits) : 0) : t.size === 8 ? 2 ** bits - 2 ** (bits - 53) : 2 ** bits - 1;
}

const PAIR = `
namespace std {
template <typename A, typename B> struct pair {
  typedef A first_type; typedef B second_type;
  A first; B second;
  pair() : first(), second() {}
  pair(const A& a, const B& b) : first(a), second(b) {}
  bool operator==(const pair& o) const { return first == o.first && second == o.second; }
  bool operator!=(const pair& o) const { return !(*this == o); }
  bool operator<(const pair& o) const { return first < o.first || (!(o.first < first) && second < o.second); }
  bool operator>(const pair& o) const { return o < *this; }
};
template <typename A, typename B> pair<A, B> make_pair(A a, B b) { return pair<A, B>(a, b); }
template <typename T> void swap(T& a, T& b) { T c = std::move(a); a = std::move(b); b = std::move(c); }
template <typename T, typename U> T exchange(T& a, U b) { T c = std::move(a); a = b; return c; }
}`;

const ROW = `
namespace std {
template <typename T> class initializer_list {
 public:
  typedef T value_type; typedef const T* iterator; typedef const T* const_iterator;
  const T* p_; size_t n_;
  initializer_list() : p_((T*)__room()), n_(0) {}
  size_t size() const { return n_; }
  const T* begin() const { return p_; }
  const T* end() const { return p_ + n_; }
};
template <typename T> struct less { bool operator()(const T& a, const T& b) const { return a < b; } };
template <typename T> struct greater { bool operator()(const T& a, const T& b) const { return b < a; } };
template <typename T> struct plus { T operator()(const T& a, const T& b) const { return a + b; } };
template <typename T> struct multiplies { T operator()(const T& a, const T& b) const { return a * b; } };
template <typename T> class reverse_iterator {
  T* p_;
 public:
  typedef T value_type;
  reverse_iterator() : p_(nullptr) {}
  explicit reverse_iterator(T* p) : p_(p) {}
  T* base() const { return p_; }
  T& operator*() const { return *(p_ - 1); }
  T* operator->() const { return p_ - 1; }
  T& operator[](int n) const { return *(p_ - 1 - n); }
  reverse_iterator& operator++() { p_ = p_ - 1; return *this; }
  reverse_iterator operator++(int) { reverse_iterator old = *this; p_ = p_ - 1; return old; }
  reverse_iterator& operator--() { p_ = p_ + 1; return *this; }
  reverse_iterator operator--(int) { reverse_iterator old = *this; p_ = p_ + 1; return old; }
  reverse_iterator operator+(int n) const { return reverse_iterator(p_ - n); }
  reverse_iterator operator-(int n) const { return reverse_iterator(p_ + n); }
  int operator-(const reverse_iterator& o) const { return o.p_ - p_; }
  bool operator==(const reverse_iterator& o) const { return p_ == o.p_; }
  bool operator!=(const reverse_iterator& o) const { return p_ != o.p_; }
};
template <typename T, size_t N> T* begin(T (&list)[N]) { return list; }
template <typename T, size_t N> T* end(T (&list)[N]) { return list + N; }
template <typename T, size_t N> size_t size(T (&list)[N]) { return N; }
template <typename C> auto begin(C& c) { return c.begin(); }
template <typename C> auto end(C& c) { return c.end(); }
template <typename C> size_t size(const C& c) { return c.size(); }
template <typename I> I next(I i, int n = 1) { return i + n; }
template <typename I> I prev(I i, int n = 1) { return i - n; }
template <typename I> void advance(I& i, int n) { i = i + n; }
template <typename I> int distance(I a, I b) { return b - a; }
}`;

const VECTOR = `
namespace std {
template <typename T> class vector {
 protected:
  T* p_; size_t n_; size_t room_;
  void more_(size_t n) { if (n > room_) room_ = room_ * 2 > n ? room_ * 2 : n; }
 public:
  typedef T value_type; typedef T* iterator; typedef const T* const_iterator; typedef size_t size_type; typedef T& reference; typedef const T& const_reference;
  typedef std::reverse_iterator<T> reverse_iterator;
  vector() : p_((T*)__room()), n_(0), room_(0) {}
  explicit vector(size_t n) : vector() { resize(n); }
  vector(std::initializer_list<T> list) : vector() { insert(p_, list.begin(), list.end()); }
  vector(size_t n, const T& x) : vector() { insert(p_, n, x); }
  vector(const T* from, const T* to) : vector() { insert(p_, from, to); }
  vector(const vector& o) : vector() { insert(p_, o.p_, o.p_ + o.n_); }
  vector(vector&& o) : vector() { swap(o); }
  ~vector() { clear(); }
  vector& operator=(std::initializer_list<T> list) { clear(); insert(p_, list.begin(), list.end()); return *this; }
  vector& operator=(const vector& o) { if (this != &o) { clear(); insert(p_, o.p_, o.p_ + o.n_); } return *this; }
  vector& operator=(vector&& o) { swap(o); o.clear(); return *this; }
  size_t size() const { return n_; }
  size_t max_size() const { return 100000000 / sizeof(T); }
  size_t capacity() const { return room_; }
  bool empty() const { return n_ == 0; }
  void reserve(size_t n) { if (n > room_) room_ = n; }
  void shrink_to_fit() { room_ = n_; }
  T& operator[](size_t i) { return p_[i]; }
  const T& operator[](size_t i) const { return p_[i]; }
  T& at(size_t i) { return p_[i]; }
  const T& at(size_t i) const { return p_[i]; }
  T& front() { return p_[0]; }
  const T& front() const { return p_[0]; }
  T& back() { return n_ ? p_[n_ - 1] : p_[0]; }
  const T& back() const { return n_ ? p_[n_ - 1] : p_[0]; }
  T* data() { return p_; }
  const T* data() const { return p_; }
  T* begin() const { return p_; }
  T* end() const { return p_ + n_; }
  const T* cbegin() const { return p_; }
  const T* cend() const { return p_ + n_; }
  reverse_iterator rbegin() const { return reverse_iterator(p_ + n_); }
  reverse_iterator rend() const { return reverse_iterator(p_); }
  void push_back(const T& x) { new (p_ + n_) T(x); more_(++n_); }
  void push_back(T&& x) { new (p_ + n_) T(std::move(x)); more_(++n_); }
  template <typename... X> T& emplace_back(X&&... x) { new (p_ + n_) T(std::forward<X>(x)...); more_(++n_); return p_[n_ - 1]; }
  void pop_back() { if (!n_) p_[0]; cut_(n_ - 1, 1); }
  void clear() { cut_(0, n_); }
  void resize(size_t n) { if (n < n_) cut_(n, n_ - n); while (n_ < n) { new (p_ + n_) T(); ++n_; } more_(n_); }
  void resize(size_t n, const T& x) { if (n < n_) cut_(n, n_ - n); else insert(p_ + n_, n - n_, x); }
  void assign(size_t n, const T& x) { T one = x; clear(); insert(p_, n, one); }
  void assign(const T* from, const T* to) { vector fresh(from, to); swap(fresh); }
  void assign(std::initializer_list<T> list) { *this = list; }
  T* insert(const T* at, const T& x) { return insert(at, (size_t)1, x); }
  T* insert(const T* at, size_t n, const T& x) { size_t i = at - p_; T one = x; __gap(p_, i, n); for (size_t k = 0; k < n; k++) new (p_ + i + k) T(one); more_(n_ += n); return p_ + i; }
  T* insert(const T* at, const T* from, const T* to) { size_t i = at - p_; size_t n = to - from; __gap(p_, i, n); for (size_t k = 0; k < n; k++) new (p_ + i + k) T(from[k]); more_(n_ += n); return p_ + i; }
  T* insert(const T* at, std::initializer_list<T> list) { return insert(at, list.begin(), list.end()); }
  template <typename... X> T* emplace(const T* at, X&&... x) { size_t i = at - p_; __gap(p_, i, 1); new (p_ + i) T(std::forward<X>(x)...); more_(++n_); return p_ + i; }
  T* erase(const T* at) { size_t i = at - p_; if (i >= n_) p_[i]; cut_(i, 1); return p_ + i; }
  T* erase(const T* from, const T* to) { size_t i = from - p_; cut_(i, to - from); return p_ + i; }
  void swap(vector& o) { T* p = p_; size_t n = n_, room = room_; p_ = o.p_; n_ = o.n_; room_ = o.room_; o.p_ = p; o.n_ = n; o.room_ = room; }
  bool operator==(const vector& o) const { if (n_ != o.n_) return false; for (size_t i = 0; i < n_; i++) if (!(p_[i] == o.p_[i])) return false; return true; }
  bool operator!=(const vector& o) const { return !(*this == o); }
  bool operator<(const vector& o) const { for (size_t i = 0; i < n_ && i < o.n_; i++) { if (p_[i] < o.p_[i]) return true; if (o.p_[i] < p_[i]) return false; } return n_ < o.n_; }
 protected:
  void cut_(size_t from, size_t count) { if (__dies(p_)) for (size_t i = 0; i < count; i++) p_[from + i].~T(); __cut(p_, from, count); n_ -= count; }
};
}`;

const DEQUE = `
namespace std {
template <typename T> class deque : public vector<T> {
 public:
  using vector<T>::vector;
  deque() {}
  void push_front(const T& x) { this->insert(this->p_, x); }
  template <typename... X> T& emplace_front(X&&... x) { return *this->emplace(this->p_, std::forward<X>(x)...); }
  void pop_front() { this->erase(this->p_); }
};
template <typename T> class list : public deque<T> {
 public:
  using deque<T>::deque;
  list() {}
  void remove(const T& x) { T one = x; for (size_t i = 0; i < this->n_;) if (this->p_[i] == one) this->cut_(i, 1); else i++; }
  template <typename F> void remove_if(F f) { for (size_t i = 0; i < this->n_;) if (f(this->p_[i])) this->cut_(i, 1); else i++; }
  void reverse() { __turn(this->p_, this->n_); }
  void unique() { for (size_t i = 1; i < this->n_;) if (this->p_[i] == this->p_[i - 1]) this->cut_(i, 1); else i++; }
  void sort() { std::sort(this->begin(), this->end()); }
  template <typename F> void sort(F f) { std::sort(this->begin(), this->end(), f); }
};
template <typename T> using forward_list = list<T>;
template <typename T, typename C = deque<T>> class queue {
  C c_;
 public:
  typedef T value_type;
  queue() {}
  bool empty() const { return c_.empty(); }
  size_t size() const { return c_.size(); }
  T& front() { return c_.front(); }
  T& back() { return c_.back(); }
  void push(const T& x) { c_.push_back(x); }
  template <typename... X> T& emplace(X&&... x) { return c_.emplace_back(std::forward<X>(x)...); }
  void pop() { c_.pop_front(); }
};
template <typename T, typename C = deque<T>> class stack {
  C c_;
 public:
  typedef T value_type;
  stack() {}
  bool empty() const { return c_.empty(); }
  size_t size() const { return c_.size(); }
  T& top() { return c_.back(); }
  void push(const T& x) { c_.push_back(x); }
  template <typename... X> T& emplace(X&&... x) { return c_.emplace_back(std::forward<X>(x)...); }
  void pop() { c_.pop_back(); }
};
template <typename T, typename C = vector<T>, typename L = less<T>> class priority_queue {
  C c_; L less_;
 public:
  typedef T value_type;
  priority_queue() {}
  priority_queue(const L& f) : less_(f) {}
  bool empty() const { return c_.empty(); }
  size_t size() const { return c_.size(); }
  const T& top() const { return c_.back(); }
  void push(const T& x) { c_.insert(std::lower_bound(c_.begin(), c_.end(), x, less_), x); }
  void pop() { c_.pop_back(); }
};
}`;

const MAP = `
namespace std {
template <typename T, typename L = less<T>> class set {
 protected:
  vector<T> v_; L less_;
 public:
  typedef T value_type; typedef T key_type; typedef T* iterator; typedef const T* const_iterator;
  set() {}
  set(std::initializer_list<T> list) { for (const T& x : list) insert(x); }
  set(const T* from, const T* to) { for (; from != to; ++from) insert(*from); }
  size_t size() const { return v_.size(); }
  bool empty() const { return v_.empty(); }
  void clear() { v_.clear(); }
  T* begin() const { return v_.begin(); }
  T* end() const { return v_.end(); }
  reverse_iterator<T> rbegin() const { return v_.rbegin(); }
  reverse_iterator<T> rend() const { return v_.rend(); }
  T* lower_bound(const T& x) const { return std::lower_bound(v_.begin(), v_.end(), x, less_); }
  T* upper_bound(const T& x) const { return std::upper_bound(v_.begin(), v_.end(), x, less_); }
  T* find(const T& x) const { T* i = lower_bound(x); return i != v_.end() && !less_(x, *i) ? i : v_.end(); }
  size_t count(const T& x) const { return find(x) != v_.end(); }
  bool contains(const T& x) const { return find(x) != v_.end(); }
  pair<T*, bool> insert(const T& x) { T* i = lower_bound(x); if (i != v_.end() && !less_(x, *i)) return pair<T*, bool>(i, false); return pair<T*, bool>(v_.insert(i, x), true); }
  pair<T*, bool> emplace(const T& x) { return insert(x); }
  size_t erase(const T& x) { T* i = find(x); if (i == v_.end()) return 0; v_.erase(i); return 1; }
  T* erase(T* at) { return v_.erase(at); }
  bool operator==(const set& o) const { return v_ == o.v_; }
  bool operator!=(const set& o) const { return v_ != o.v_; }
};
template <typename T> using unordered_set = set<T>;
template <typename K, typename V, typename L = less<K>> class map {
 public:
  typedef K key_type; typedef V mapped_type; typedef pair<const K, V> value_type; typedef pair<const K, V>* iterator; typedef const pair<const K, V>* const_iterator;
 private:
  vector<pair<const K, V>> v_; L less_;
  size_t place_(const K& k) const { size_t a = 0, b = v_.size(); while (a < b) { size_t m = (a + b) / 2; if (less_(v_[m].first, k)) a = m + 1; else b = m; } return a; }
  bool there_(size_t i, const K& k) const { return i < v_.size() && !less_(k, v_[i].first); }
 public:
  map() {}
  map(std::initializer_list<pair<const K, V>> list) { for (const pair<const K, V>& x : list) insert(x); }
  size_t size() const { return v_.size(); }
  bool empty() const { return v_.empty(); }
  void clear() { v_.clear(); }
  pair<const K, V>* begin() const { return v_.begin(); }
  pair<const K, V>* end() const { return v_.end(); }
  const pair<const K, V>* cbegin() const { return v_.begin(); }
  const pair<const K, V>* cend() const { return v_.end(); }
  reverse_iterator<pair<const K, V>> rbegin() const { return v_.rbegin(); }
  reverse_iterator<pair<const K, V>> rend() const { return v_.rend(); }
  pair<const K, V>* find(const K& k) const { size_t i = place_(k); return there_(i, k) ? v_.begin() + i : v_.end(); }
  size_t count(const K& k) const { return there_(place_(k), k); }
  bool contains(const K& k) const { return there_(place_(k), k); }
  pair<const K, V>* lower_bound(const K& k) const { return v_.begin() + place_(k); }
  pair<const K, V>* upper_bound(const K& k) const { size_t i = place_(k); return v_.begin() + i + (there_(i, k) ? 1 : 0); }
  V& operator[](const K& k) { size_t i = place_(k); if (!there_(i, k)) v_.insert(v_.begin() + i, pair<const K, V>(k, V())); return v_[i].second; }
  V& at(const K& k) { size_t i = place_(k); if (!there_(i, k)) __lost(); return v_[i].second; }
  const V& at(const K& k) const { size_t i = place_(k); if (!there_(i, k)) __lost(); return v_[i].second; }
  pair<pair<const K, V>*, bool> insert(const pair<const K, V>& x) { return emplace(x.first, x.second); }
  template <typename A, typename B> pair<pair<const K, V>*, bool> insert(const pair<A, B>& x) { return emplace(x.first, x.second); }
  pair<pair<const K, V>*, bool> emplace(const K& k, const V& v) { size_t i = place_(k); bool fresh = !there_(i, k); if (fresh) v_.insert(v_.begin() + i, pair<const K, V>(k, v)); return pair<pair<const K, V>*, bool>(v_.begin() + i, fresh); }
  pair<pair<const K, V>*, bool> try_emplace(const K& k, const V& v) { return emplace(k, v); }
  pair<pair<const K, V>*, bool> insert_or_assign(const K& k, const V& v) { size_t i = place_(k); if (there_(i, k)) { v_[i].second = v; return pair<pair<const K, V>*, bool>(v_.begin() + i, false); } return emplace(k, v); }
  size_t erase(const K& k) { size_t i = place_(k); if (!there_(i, k)) return 0; v_.erase(v_.begin() + i); return 1; }
  pair<const K, V>* erase(pair<const K, V>* at) { return v_.erase(at); }
  bool operator==(const map& o) const { return v_ == o.v_; }
  bool operator!=(const map& o) const { return v_ != o.v_; }
};
template <typename K, typename V> using unordered_map = map<K, V>;
}`;

const ARRAY = `
namespace std {
template <typename T, size_t N> struct array {
  T d_[N];
  typedef T value_type; typedef T* iterator; typedef const T* const_iterator;
  size_t size() const { return N; }
  size_t max_size() const { return N; }
  bool empty() const { return N == 0; }
  T& operator[](size_t i) { return d_[i]; }
  const T& operator[](size_t i) const { return d_[i]; }
  T& at(size_t i) { return d_[i]; }
  const T& at(size_t i) const { return d_[i]; }
  T& front() { return d_[0]; }
  T& back() { return d_[N - 1]; }
  T* data() { return d_; }
  T* begin() const { return d_; }
  T* end() const { return d_ + N; }
  const T* cbegin() const { return d_; }
  const T* cend() const { return d_ + N; }
  reverse_iterator<T> rbegin() const { return reverse_iterator<T>(d_ + N); }
  reverse_iterator<T> rend() const { return reverse_iterator<T>(d_); }
  void fill(const T& x) { for (size_t i = 0; i < N; i++) d_[i] = x; }
  bool operator==(const array& o) const { for (size_t i = 0; i < N; i++) if (!(d_[i] == o.d_[i])) return false; return true; }
  bool operator!=(const array& o) const { return !(*this == o); }
};
}`;

const ALGORITHM = `
namespace std {
template <typename I, typename T, typename F> I lower_bound(I a, I b, const T& x, F f) { size_t n = b - a; while (n) { size_t h = n / 2; if (f(*(a + h), x)) { a = a + h + 1; n -= h + 1; } else n = h; } return a; }
template <typename I, typename T> I lower_bound(I a, I b, const T& x) { size_t n = b - a; while (n) { size_t h = n / 2; if (*(a + h) < x) { a = a + h + 1; n -= h + 1; } else n = h; } return a; }
template <typename I, typename T, typename F> I upper_bound(I a, I b, const T& x, F f) { size_t n = b - a; while (n) { size_t h = n / 2; if (!f(x, *(a + h))) { a = a + h + 1; n -= h + 1; } else n = h; } return a; }
template <typename I, typename T> I upper_bound(I a, I b, const T& x) { size_t n = b - a; while (n) { size_t h = n / 2; if (!(x < *(a + h))) { a = a + h + 1; n -= h + 1; } else n = h; } return a; }
template <typename I, typename T> bool binary_search(I a, I b, const T& x) { I i = std::lower_bound(a, b, x); return i != b && !(x < *i); }
template <typename T, typename F> void sort(T* a, T* b, F f) { size_t n = b - a; for (size_t i = 1; i < n; i++) { size_t lo = 0, hi = i; if (!f(a[i], a[i - 1])) continue; while (lo < hi) { size_t m = (lo + hi) / 2; if (f(a[i], a[m])) hi = m; else lo = m + 1; } __lift(a, i, lo); } }
template <typename T> void sort(T* a, T* b) { size_t n = b - a; for (size_t i = 1; i < n; i++) { size_t lo = 0, hi = i; if (!(a[i] < a[i - 1])) continue; while (lo < hi) { size_t m = (lo + hi) / 2; if (a[i] < a[m]) hi = m; else lo = m + 1; } __lift(a, i, lo); } }
template <typename T> void sort(reverse_iterator<T> a, reverse_iterator<T> b) { std::sort(b.base(), a.base(), [](const T& x, const T& y) { return y < x; }); }
template <typename I> void stable_sort(I a, I b) { std::sort(a, b); }
template <typename I, typename F> void stable_sort(I a, I b, F f) { std::sort(a, b, f); }
template <typename I> void partial_sort(I a, I, I b) { std::sort(a, b); }
template <typename I, typename F> void partial_sort(I a, I, I b, F f) { std::sort(a, b, f); }
template <typename I> void nth_element(I a, I, I b) { std::sort(a, b); }
template <typename I> bool is_sorted(I a, I b) { if (a == b) return true; for (I i = a + 1; i != b; ++i) if (*i < *(i - 1)) return false; return true; }
template <typename T> void reverse(T* a, T* b) { __turn(a, b - a); }
template <typename I, typename F> F for_each(I a, I b, F f) { for (; a != b; ++a) f(*a); return f; }
template <typename I, typename T> I find(I a, I b, const T& x) { for (; a != b; ++a) if (*a == x) return a; return b; }
template <typename I, typename F> I find_if(I a, I b, F f) { for (; a != b; ++a) if (f(*a)) return a; return b; }
template <typename I, typename F> I find_if_not(I a, I b, F f) { for (; a != b; ++a) if (!f(*a)) return a; return b; }
template <typename I, typename T> int count(I a, I b, const T& x) { int n = 0; for (; a != b; ++a) if (*a == x) n++; return n; }
template <typename I, typename F> int count_if(I a, I b, F f) { int n = 0; for (; a != b; ++a) if (f(*a)) n++; return n; }
template <typename I, typename F> bool any_of(I a, I b, F f) { for (; a != b; ++a) if (f(*a)) return true; return false; }
template <typename I, typename F> bool all_of(I a, I b, F f) { for (; a != b; ++a) if (!f(*a)) return false; return true; }
template <typename I, typename F> bool none_of(I a, I b, F f) { for (; a != b; ++a) if (f(*a)) return false; return true; }
template <typename I, typename T> void fill(I a, I b, const T& x) { for (; a != b; ++a) *a = x; }
template <typename I, typename T> I fill_n(I a, size_t n, const T& x) { for (; n; n--) { *a = x; ++a; } return a; }
template <typename I, typename F> void generate(I a, I b, F f) { for (; a != b; ++a) *a = f(); }
template <typename I, typename O> O copy(I a, I b, O to) { for (; a != b; ++a) { *to = *a; ++to; } return to; }
template <typename I, typename O> O copy_n(I a, size_t n, O to) { for (; n; n--) { *to = *a; ++to; ++a; } return to; }
template <typename I, typename O, typename F> O copy_if(I a, I b, O to, F f) { for (; a != b; ++a) if (f(*a)) { *to = *a; ++to; } return to; }
template <typename I, typename O, typename F> O transform(I a, I b, O to, F f) { for (; a != b; ++a) { *to = f(*a); ++to; } return to; }
template <typename I, typename J, typename O, typename F> O transform(I a, I b, J c, O to, F f) { for (; a != b; ++a) { *to = f(*a, *c); ++to; ++c; } return to; }
template <typename I, typename T> void replace(I a, I b, const T& x, const T& y) { for (; a != b; ++a) if (*a == x) *a = y; }
template <typename I, typename F, typename T> void replace_if(I a, I b, F f, const T& y) { for (; a != b; ++a) if (f(*a)) *a = y; }
template <typename I, typename T> I remove(I a, I b, const T& x) { I to = a; for (; a != b; ++a) if (!(*a == x)) { if (to != a) *to = std::move(*a); ++to; } return to; }
template <typename I, typename F> I remove_if(I a, I b, F f) { I to = a; for (; a != b; ++a) if (!f(*a)) { if (to != a) *to = std::move(*a); ++to; } return to; }
template <typename I> I unique(I a, I b) { if (a == b) return b; I to = a; for (++a; a != b; ++a) if (!(*to == *a)) { ++to; if (to != a) *to = std::move(*a); } return ++to; }
template <typename I> I rotate(I a, I m, I b) { int n = m - a, all = b - a; for (int i = 0; i < n; i++) { for (int k = 1; k < all; k++) std::swap(*(a + k - 1), *(a + k)); } return a + (all - n); }
template <typename I, typename G> void shuffle(I a, I b, G&& g) { for (int i = b - a - 1; i > 0; i--) std::swap(*(a + i), *(a + random(i + 1))); }
template <typename I> void random_shuffle(I a, I b) { for (int i = b - a - 1; i > 0; i--) std::swap(*(a + i), *(a + random(i + 1))); }
template <typename I> void iter_swap(I a, I b) { std::swap(*a, *b); }
template <typename I, typename J> bool equal(I a, I b, J c) { for (; a != b; ++a) { if (!(*a == *c)) return false; ++c; } return true; }
template <typename I> I min_element(I a, I b) { I m = a; for (; a != b; ++a) if (*a < *m) m = a; return m; }
template <typename I, typename F> I min_element(I a, I b, F f) { I m = a; for (; a != b; ++a) if (f(*a, *m)) m = a; return m; }
template <typename I> I max_element(I a, I b) { I m = a; for (; a != b; ++a) if (*m < *a) m = a; return m; }
template <typename I, typename F> I max_element(I a, I b, F f) { I m = a; for (; a != b; ++a) if (f(*m, *a)) m = a; return m; }
template <typename I> pair<I, I> minmax_element(I a, I b) { return pair<I, I>(std::min_element(a, b), std::max_element(a, b)); }
template <typename T> T min(std::initializer_list<T> list) { return *std::min_element(list.begin(), list.end()); }
template <typename T> T max(std::initializer_list<T> list) { return *std::max_element(list.begin(), list.end()); }
template <typename T> const T& clamp(const T& x, const T& a, const T& b) { return x < a ? a : b < x ? b : x; }
template <typename C> class back_insert_iterator {
  C* c_;
 public:
  explicit back_insert_iterator(C& c) : c_(&c) {}
  back_insert_iterator& operator*() { return *this; }
  back_insert_iterator& operator++() { return *this; }
  template <typename T> back_insert_iterator& operator=(const T& x) { c_->push_back(x); return *this; }
};
template <typename C> back_insert_iterator<C> back_inserter(C& c) { return back_insert_iterator<C>(c); }
}`;

const NUMERIC = `
namespace std {
template <typename I, typename T> T accumulate(I a, I b, T sum) { for (; a != b; ++a) sum = sum + *a; return sum; }
template <typename I, typename T, typename F> T accumulate(I a, I b, T sum, F f) { for (; a != b; ++a) sum = f(sum, *a); return sum; }
template <typename I, typename T> void iota(I a, I b, T x) { for (; a != b; ++a) { *a = x; ++x; } }
template <typename I, typename J, typename T> T inner_product(I a, I b, J c, T sum) { for (; a != b; ++a) { sum = sum + *a * *c; ++c; } return sum; }
template <typename I, typename O> O partial_sum(I a, I b, O to) { if (a == b) return to; auto sum = *a; *to = sum; ++to; for (++a; a != b; ++a) { sum = sum + *a; *to = sum; ++to; } return to; }
}`;

const MEMORY = `
namespace std {
template <typename T> class unique_ptr {
  T* p_;
 public:
  typedef T element_type;
  unique_ptr() : p_(nullptr) {}
  explicit unique_ptr(T* p) : p_(p) {}
  unique_ptr(const unique_ptr& o) = delete;
  unique_ptr(unique_ptr&& o) : p_(o.release()) {}
  template <typename U> unique_ptr(unique_ptr<U>&& o) : p_(o.release()) {}
  ~unique_ptr() { if (p_) delete p_; }
  unique_ptr& operator=(const unique_ptr& o) = delete;
  unique_ptr& operator=(unique_ptr&& o) { reset(o.release()); return *this; }
  T& operator*() const { return *p_; }
  T* operator->() const { return p_; }
  T* get() const { return p_; }
  T* release() { T* p = p_; p_ = nullptr; return p; }
  void reset(T* p = nullptr) { T* old = p_; p_ = p; if (old && old != p) delete old; }
  void swap(unique_ptr& o) { T* p = p_; p_ = o.p_; o.p_ = p; }
  explicit operator bool() const { return p_ != nullptr; }
  bool operator==(const unique_ptr& o) const { return p_ == o.p_; }
  bool operator!=(const unique_ptr& o) const { return p_ != o.p_; }
  bool operator==(T* p) const { return p_ == p; }
  bool operator!=(T* p) const { return p_ != p; }
};
template <typename T, typename... X> unique_ptr<T> make_unique(X&&... x) { return unique_ptr<T>(new T(std::forward<X>(x)...)); }
template <typename T> class shared_ptr {
  template <typename U> friend class shared_ptr;
  T* p_; int* n_;
  void leave_() { if (n_ && --*n_ == 0) { delete p_; delete n_; } p_ = nullptr; n_ = nullptr; }
 public:
  typedef T element_type;
  shared_ptr() : p_(nullptr), n_(nullptr) {}
  explicit shared_ptr(T* p) : p_(p), n_(p ? new int(1) : nullptr) {}
  shared_ptr(const shared_ptr& o) : p_(o.p_), n_(o.n_) { if (n_) ++*n_; }
  shared_ptr(shared_ptr&& o) : p_(o.p_), n_(o.n_) { o.p_ = nullptr; o.n_ = nullptr; }
  template <typename U> shared_ptr(const shared_ptr<U>& o) : p_(o.p_), n_(o.n_) { if (n_) ++*n_; }
  ~shared_ptr() { leave_(); }
  shared_ptr& operator=(const shared_ptr& o) { if (o.n_) ++*o.n_; leave_(); p_ = o.p_; n_ = o.n_; return *this; }
  T& operator*() const { return *p_; }
  T* operator->() const { return p_; }
  T* get() const { return p_; }
  void reset() { leave_(); }
  void reset(T* p) { leave_(); p_ = p; n_ = new int(1); }
  int use_count() const { return n_ ? *n_ : 0; }
  explicit operator bool() const { return p_ != nullptr; }
  bool operator==(const shared_ptr& o) const { return p_ == o.p_; }
  bool operator!=(const shared_ptr& o) const { return p_ != o.p_; }
  bool operator==(T* p) const { return p_ == p; }
  bool operator!=(T* p) const { return p_ != p; }
};
template <typename T, typename... X> shared_ptr<T> make_shared(X&&... x) { return shared_ptr<T>(new T(std::forward<X>(x)...)); }
}`;

const OPTIONAL = `
namespace std {
struct nullopt_t { int none_; };
const nullopt_t nullopt = {0};
template <typename T> class optional {
  T x_; bool has_;
 public:
  typedef T value_type;
  optional() : x_(), has_(false) {}
  optional(const nullopt_t& none) : x_(), has_(false) {}
  optional(const T& x) : x_(x), has_(true) {}
  bool has_value() const { return has_; }
  explicit operator bool() const { return has_; }
  T& value() { if (!has_) __none(); return x_; }
  const T& value() const { if (!has_) __none(); return x_; }
  T value_or(const T& other) const { return has_ ? x_ : other; }
  T& operator*() { return value(); }
  const T& operator*() const { return value(); }
  T* operator->() { return &value(); }
  void reset() { x_ = T(); has_ = false; }
};
}`;

const LIMITS = `
namespace std {
template <typename T> struct numeric_limits {
  static const bool is_signed = (T)-1 < (T)0;
  static T max() { return (T)__most((T)0, 0); }
  static T min() { return (T)__most((T)0, 1); }
  static T lowest() { return (T)__most((T)0, 2); }
  static T epsilon() { return (T)__most((T)0, 3); }
};
}`;

const TEXT = `
namespace std {
class string {
  char* p_; size_t n_;
  void start_() { p_ = (char*)__room(); new (p_) char(0); n_ = 0; }
 public:
  typedef char value_type; typedef char* iterator; typedef const char* const_iterator;
  static const size_t npos = (size_t)-1;
  string() { start_(); }
  string(const char* text) { start_(); append(text, strlen(text)); }
  string(const char* text, size_t n) { start_(); append(text, n); }
  string(size_t n, char c) { start_(); append(n, c); }
  string(const string& o) { start_(); append(o.p_, o.n_); }
  string& operator=(const string& o) { if (this != &o) { clear(); append(o.p_, o.n_); } return *this; }
  string& operator=(const char* text) { clear(); return append(text, strlen(text)); }
  const char* c_str() const { return p_; }
  const char* data() const { return p_; }
  size_t length() const { return n_; }
  size_t size() const { return n_; }
  bool empty() const { return n_ == 0; }
  void reserve(size_t) {}
  void clear() { __cut(p_, 0, n_); n_ = 0; }
  char& operator[](size_t i) { return p_[i]; }
  const char& operator[](size_t i) const { return p_[i]; }
  char& at(size_t i) { return p_[i]; }
  char& front() { return p_[0]; }
  char& back() { return p_[n_ ? n_ - 1 : 0]; }
  char* begin() const { return p_; }
  char* end() const { return p_ + n_; }
  string& append(const char* text, size_t n) { __add(p_, text, n); n_ += n; return *this; }
  string& append(const string& o) { return append(o.p_, o.n_); }
  string& append(size_t n, char c) { for (; n; n--) push_back(c); return *this; }
  void push_back(char c) { append(&c, 1); }
  void pop_back() { if (n_) { __cut(p_, n_ - 1, 1); n_--; } }
  string& operator+=(const string& o) { return append(o.p_, o.n_); }
  string& operator+=(const char* text) { return append(text, strlen(text)); }
  string& operator+=(char c) { return append(&c, 1); }
  string substr(size_t from = 0, size_t n = npos) const { if (from > n_) from = n_; if (n > n_ - from) n = n_ - from; return string(p_ + from, n); }
  size_t find(const string& o, size_t from = 0) const { return (size_t)__seek(p_, n_, o.p_, o.n_, from > n_ ? n_ + 1 : from, from > n_ ? -9999999 : 1); }
  size_t find(char c, size_t from = 0) const { for (size_t i = from; i < n_; i++) if (p_[i] == c) return i; return npos; }
  size_t rfind(const string& o) const { return o.n_ > n_ ? npos : (size_t)__seek(p_, n_, o.p_, o.n_, n_, -1); }
  size_t rfind(char c) const { for (size_t i = n_; i > 0; i--) if (p_[i - 1] == c) return i - 1; return npos; }
  size_t find_first_of(const char* set, size_t from = 0) const { for (size_t i = from; i < n_; i++) if (strchr(set, p_[i])) return i; return npos; }
  size_t find_first_not_of(const char* set, size_t from = 0) const { for (size_t i = from; i < n_; i++) if (!strchr(set, p_[i])) return i; return npos; }
  size_t find_last_not_of(const char* set) const { for (size_t i = n_; i > 0; i--) if (!strchr(set, p_[i - 1])) return i - 1; return npos; }
  bool starts_with(const string& o) const { return n_ >= o.n_ && strncmp(p_, o.p_, o.n_) == 0; }
  bool ends_with(const string& o) const { return n_ >= o.n_ && strcmp(p_ + n_ - o.n_, o.p_) == 0; }
  string& insert(size_t at, const string& o) { string rest = substr(at); __cut(p_, at, n_ - at); n_ = at; append(o); return append(rest); }
  string& erase(size_t from = 0, size_t n = npos) { if (from > n_) from = n_; if (n > n_ - from) n = n_ - from; __cut(p_, from, n); n_ -= n; return *this; }
  char* erase(char* at) { size_t i = at - p_; erase(i, 1); return p_ + i; }
  char* erase(char* from, char* to) { size_t i = from - p_; erase(i, to - from); return p_ + i; }
  string& replace(size_t from, size_t n, const string& o) { erase(from, n); return insert(from, o); }
  void resize(size_t n, char c = 0) { if (n < n_) erase(n); else append(n - n_, c); }
  int compare(const string& o) const { return strcmp(p_, o.p_); }
  bool operator==(const string& o) const { return strcmp(p_, o.p_) == 0; }
  bool operator!=(const string& o) const { return strcmp(p_, o.p_) != 0; }
  bool operator==(const char* o) const { return strcmp(p_, o) == 0; }
  bool operator!=(const char* o) const { return strcmp(p_, o) != 0; }
  bool operator<(const string& o) const { return strcmp(p_, o.p_) < 0; }
  bool operator>(const string& o) const { return strcmp(p_, o.p_) > 0; }
  bool operator<=(const string& o) const { return strcmp(p_, o.p_) <= 0; }
  bool operator>=(const string& o) const { return strcmp(p_, o.p_) >= 0; }
};
string operator+(const string& a, const string& b) { string c = a; c += b; return c; }
string operator+(const string& a, const char* b) { string c = a; c += b; return c; }
string operator+(const string& a, char b) { string c = a; c += b; return c; }
string operator+(const char* a, const string& b) { string c = a; c += b; return c; }
string operator+(char a, const string& b) { string c(1, a); c += b; return c; }
string to_string(int x) { char t[16]; sprintf(t, "%d", x); return string(t); }
string to_string(unsigned int x) { char t[16]; sprintf(t, "%u", x); return string(t); }
string to_string(long x) { char t[16]; sprintf(t, "%ld", x); return string(t); }
string to_string(unsigned long x) { char t[16]; sprintf(t, "%lu", x); return string(t); }
string to_string(float x) { char t[48]; sprintf(t, "%f", x); return string(t); }
string to_string(double x) { char t[330]; sprintf(t, "%f", x); return string(t); }
int stoi(const string& s) { return atoi(s.c_str()); }
long stol(const string& s) { return atol(s.c_str()); }
float stof(const string& s) { return atof(s.c_str()); }
double stod(const string& s) { return atof(s.c_str()); }
}`;

const ATOMIC = `
namespace std {
template <typename T> class atomic {
  T v_;
 public:
  atomic() : v_() {}
  atomic(T v) : v_(v) {}
  operator T() const { return v_; }
  T load() const { return v_; }
  void store(T v) { v_ = v; }
  T exchange(T v) { T old = v_; v_ = v; return old; }
  bool compare_exchange_strong(T& wanted, T v) { if (v_ == wanted) { v_ = v; return true; } wanted = v_; return false; }
  T fetch_add(T n) { T old = v_; v_ = v_ + n; return old; }
  T fetch_sub(T n) { T old = v_; v_ = v_ - n; return old; }
  T operator=(T v) { v_ = v; return v; }
  T operator++() { v_ = v_ + 1; return v_; }
  T operator++(int) { T old = v_; v_ = v_ + 1; return old; }
  T operator--() { v_ = v_ - 1; return v_; }
  T operator--(int) { T old = v_; v_ = v_ - 1; return old; }
  T operator+=(T n) { v_ = v_ + n; return v_; }
  T operator-=(T n) { v_ = v_ - n; return v_; }
};
}`;

/** No header is there on the small boards: their compiler comes without this part of C++. */
const std = (code: string, ...needs: string[]): Library => ({ needs, code, instead: { avr: '' } });

export const STD: Record<string, Library> = {
  'utility': std(PAIR),
  'initializer_list': { ...std(ROW, 'utility'), functions: HANDS },
  'iterator': std('', 'initializer_list'),
  'functional': std('', 'initializer_list'),
  'algorithm': std(ALGORITHM, 'initializer_list'),
  'numeric': std(NUMERIC, 'initializer_list'),
  'vector': std(VECTOR, 'initializer_list'),
  'array': std(ARRAY, 'initializer_list'),
  'deque': std(DEQUE, 'vector', 'algorithm'),
  'list': std('', 'deque'),
  'forward_list': std('', 'deque'),
  'queue': std('', 'deque'),
  'stack': std('', 'deque'),
  'map': std(MAP, 'vector', 'algorithm'),
  'set': std('', 'map'),
  'unordered_map': std('', 'map'),
  'unordered_set': std('', 'map'),
  'memory': std(MEMORY, 'utility'),
  'optional': std(OPTIONAL, 'initializer_list'),
  'limits': std(LIMITS, 'initializer_list'),
  'string': std(TEXT, 'initializer_list'),
  'atomic': std(ATOMIC),
  // Names of C: they are there anyway. The small boards have them under their older names only.
  ...Object.fromEntries(['math', 'stdint', 'string', 'stdio', 'stdlib', 'ctype', 'limits', 'stddef', 'float', 'inttypes'].map((name) => [`c${name}`, { instead: { avr: `${name}.h` } }])),
};

/** Where the names of `std::` come from. */
export const HOMES: Record<string, string> = {
  vector: 'vector', map: 'map', set: 'set', unordered_map: 'unordered_map', unordered_set: 'unordered_set', deque: 'deque', list: 'list', queue: 'queue', stack: 'stack', priority_queue: 'queue', array: 'array', string: 'string', to_string: 'string', stoi: 'string', stof: 'string',
  pair: 'utility', make_pair: 'utility', swap: 'utility', initializer_list: 'initializer_list', greater: 'functional', less: 'functional', unique_ptr: 'memory', shared_ptr: 'memory', make_unique: 'memory', make_shared: 'memory', atomic: 'atomic', optional: 'optional', nullopt: 'optional', numeric_limits: 'limits', accumulate: 'numeric', iota: 'numeric',
  ...Object.fromEntries([...ALGORITHM.matchAll(/^template <[^{]*?> \S+(?: \S+?>)? (\w+)\(/gm)].map((m) => [m[1]!, 'algorithm'])),
};
