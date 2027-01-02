import type { Functions } from './library.ts';
import type { Machine } from './machine.ts';
import { Ref } from './machine.ts';
import { memory, resized } from './memory.ts';

// Memory with a wish, as ESP-IDF gives it: docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/system/mem_alloc.html

/** What the program may wish for. Numbers from esp_heap_caps.h. */
export const HEAP_NAMES: Record<string, number> = { MALLOC_CAP_EXEC: 1, MALLOC_CAP_32BIT: 2, MALLOC_CAP_8BIT: 4, MALLOC_CAP_DMA: 8, MALLOC_CAP_SPIRAM: 1024, MALLOC_CAP_INTERNAL: 2048, MALLOC_CAP_DEFAULT: 4096, MALLOC_CAP_IRAM_8BIT: 8192, MALLOC_CAP_RTCRAM: 32_768 };
/** Bytes that are free: the large memory outside of the chip, when the board has one, or the one inside. */
const room = ({ world: { chip } }: Machine, caps: number): number => (!(caps & HEAP_NAMES['MALLOC_CAP_SPIRAM']!) ? 290_000 : 'psram' in chip ? Number(chip.psram ?? 0) : 0);

export const HEAP: Functions = {
  'void* heap_caps_malloc(size_t bytes, uint32_t caps)': (m: Machine, n: number, caps: number) => (n > room(m, caps) ? 0 : memory(n)),
  'void* heap_caps_calloc(size_t count, size_t bytes, uint32_t caps)': (m: Machine, count: number, n: number, caps: number) => (count * n > room(m, caps) ? 0 : memory(count * n)),
  'void* heap_caps_realloc(void* place, size_t bytes, uint32_t caps)': (m: Machine, place: unknown, n: number, caps: number) => (n > room(m, caps) || !n ? 0 : place instanceof Ref ? resized(place, n) : memory(n)),
  'void heap_caps_free(void* place)': () => undefined,
  'size_t heap_caps_get_free_size(uint32_t caps)': room,
  'size_t heap_caps_get_largest_free_block(uint32_t caps)': (m: Machine, caps: number) => Math.min(room(m, caps), caps & HEAP_NAMES['MALLOC_CAP_SPIRAM']! ? Infinity : 110_000),
  'size_t heap_caps_get_total_size(uint32_t caps)': (m: Machine, caps: number) => room(m, caps) + (caps & HEAP_NAMES['MALLOC_CAP_SPIRAM']! ? 0 : 30_000),
};
