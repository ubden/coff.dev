import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { chars } from '../libraries/net-base.ts';

/** Headers of the C language that programs for ESP-IDF often bring along. Most of what they name is known without them. */

/** assert.h. Programs with app_main() have a macro of this name that writes what a real board writes. */
export const ASSERT: Library = {
  functions: {
    'void assert(bool right)': (m: Machine, right: number) =>
      right ? undefined : m.stop('assert(…) içindeki koşul doğru değil, kart bu yüzden durdu. Koşuldaki değeri Serial.println ile yazdırıp neden böyle olduğunu bul.', 'The condition in assert(…) is not true, so the board stopped. Print the value in it with Serial.println to find out why.'),
  },
  needs: ['esp_err.h'],
};

/** What a function of stdatomic.h needs to give back: the value from before. Nothing can come between the lines of one such function here. */
const before = (name: string, change: string): string => ['', '_explicit'].map((end) => `template <typename T, typename V> T ${name}${end}(T *it, V by${end && ', int order'}) { T was = *it; *it = ${change}; return was; }`).join('\n');
const KINDS: readonly (readonly [name: string, type: string])[] = [['bool', 'bool'], ['char', 'char'], ['uchar', 'uint8_t'], ['short', 'short'], ['ushort', 'uint16_t'], ['int', 'int'], ['uint', 'unsigned int'], ['long', 'long'], ['ulong', 'unsigned long'], ['llong', 'long long'], ['ullong', 'unsigned long long'], ['size_t', 'size_t'], ['uintptr_t', 'uintptr_t'], ['uint_fast32_t', 'uint32_t'], ['int_fast32_t', 'int32_t'], ['uint_least32_t', 'uint32_t']];
export const ATOMIC: Library = {
  constants: { memory_order_relaxed: 0, memory_order_consume: 1, memory_order_acquire: 2, memory_order_release: 3, memory_order_acq_rel: 4, memory_order_seq_cst: 5 },
  code: `${KINDS.map(([name, type]) => `typedef ${type} atomic_${name};`).join(' ')}
typedef int memory_order;
struct atomic_flag { bool set; };
template <typename T, typename V> void atomic_init(T *it, V value) { *it = value; }
template <typename T, typename V> void atomic_store(T *it, V value) { *it = value; }
template <typename T, typename V> void atomic_store_explicit(T *it, V value, int order) { *it = value; }
template <typename T> T atomic_load(T *it) { return *it; }
template <typename T> T atomic_load_explicit(T *it, int order) { return *it; }
template <typename T> bool atomic_is_lock_free(T *it) { return sizeof(T) <= 4; }
template <typename T, typename V> bool atomic_compare_exchange_strong(T *it, T *old, V next) { if (*it == *old) { *it = next; return true; } *old = *it; return false; }
template <typename T, typename V> bool atomic_compare_exchange_weak(T *it, T *old, V next) { return atomic_compare_exchange_strong(it, old, next); }
${before('atomic_exchange', 'by')}
${before('atomic_fetch_add', '*it + by')}
${before('atomic_fetch_sub', '*it - by')}
${before('atomic_fetch_or', '*it | by')}
${before('atomic_fetch_and', '*it & by')}
${before('atomic_fetch_xor', '*it ^ by')}
bool atomic_flag_test_and_set(atomic_flag *it) { bool was = it->set; it->set = true; return was; }
void atomic_flag_clear(atomic_flag *it) { it->set = false; }`,
};

/** strings.h. strcasecmp and bzero are known without it. */
export const STRINGS: Library = {
  functions: { 'int ffs(int value)': (_m: Machine, v: number) => (v ? 32 - Math.clz32(v & -v) : 0) },
  code: 'void bcopy(const void *from, void *to, size_t count) { memmove(to, from, count); }',
};

/** sys/lock.h: the locks of the C library. Each one is made when it is used for the first time. */
const locks = (again: string, make: string): string => `
void _lock_init${again}(_lock_t *it) { if (!*it) *it = ${make}(); }
void _lock_close${again}(_lock_t *it) { if (*it) { vSemaphoreDelete(*it); *it = NULL; } }
void _lock_acquire${again}(_lock_t *it) { _lock_init${again}(it); xSemaphoreTake${again && 'Recursive'}(*it, portMAX_DELAY); }
int _lock_try_acquire${again}(_lock_t *it) { _lock_init${again}(it); return xSemaphoreTake${again && 'Recursive'}(*it, 0) == pdTRUE ? 0 : -1; }
void _lock_release${again}(_lock_t *it) { if (*it) xSemaphoreGive${again && 'Recursive'}(*it); }`;
export const LOCKS: Library = { needs: ['freertos/semphr.h'], code: `typedef SemaphoreHandle_t _lock_t;${locks('', 'xSemaphoreCreateMutex')}${locks('_recursive', 'xSemaphoreCreateRecursiveMutex')}` };

/** locale.h: the boards know one way to write only. */
export const LOCALE: Library = { functions: { 'char* setlocale(int part, const char* name)': () => chars('C') }, constants: { LC_ALL: 0, LC_COLLATE: 1, LC_CTYPE: 2, LC_MONETARY: 3, LC_NUMERIC: 4, LC_TIME: 5 } };

/** ESP-IDF calls these at the next tick, over and over, on one core. */
export const HOOKS: Library = {
  needs: ['esp_err.h'],
  functions: Object.fromEntries(
    ['idle', 'tick'].flatMap((kind) =>
      ['', '_for_cpu'].map((where) => [`esp_err_t esp_register_freertos_${kind}_hook${where}(function run${where && ', int core'})`, (m: Machine) => m.stop('Boşta çalışan ve her tikte çalışan kancalar burada yok. Bunun yerine xTaskCreate(…) ile öncelikli bir görev ya da esp_timer.h ile bir zamanlayıcı kur.', 'Hooks that run when nothing else does, or with each tick, are not here. Create a task with xTaskCreate(…) or a timer with esp_timer.h in their place.')]),
    ),
  ),
};
