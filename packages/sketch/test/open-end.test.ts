import { expect, it } from 'vitest';
import { Trial } from './show.ts';

/** Structs that end in a list without a length, and bytes behind a `void *` that are seen as a struct. */

const BOARD = { u: 'espressif/esp32-devkitc-v4' };
const START = `#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
`;
const says = (code: string): string => new Trial(BOARD, [], START + code).run(0.2).text.replaceAll('\r', '');

it('the list at the end gets the memory that was asked for beyond the struct', () => {
  expect(says(`typedef struct { uint8_t kind; uint16_t size; char text[]; } note_t;
typedef struct { int n; struct { int a, b; } rows[0]; } table_t;
void app_main(void) {
  const char *words = "good day";
  note_t *n = malloc(sizeof(note_t) + strlen(words) + 1);
  n->size = strlen(words);
  strcpy(n->text, words);
  printf("%d %d %s\\n", sizeof(note_t), n->size, n->text);
  table_t *t = calloc(1, sizeof(table_t) + 3 * sizeof(t->rows[0]));
  t->rows[2].b = 7;
  printf("%d %d\\n", t->rows[2].b, t->rows[0].a);
  t = realloc(t, sizeof(table_t) + 4 * sizeof(t->rows[0]));
  t->rows[3].a = 5;
  printf("%d %d\\n", t->rows[2].b, t->rows[3].a);
}`)).toBe('4 8 good day\n7 0\n7 5');
});
it('a write behind its end is told', () => {
  expect(() => says(`typedef struct { int n; int v[]; } list_t;
void app_main(void) { list_t *l = malloc(sizeof(list_t) + 2 * sizeof(int)); l->v[1] = 1; l->v[2] = 1; }`)).toThrow('it has 2 items and number 2 was asked for');
});
it('goes out as bytes and comes back as a struct', () => {
  expect(says(`typedef struct { uint8_t to; uint16_t count; uint8_t body[]; } __attribute__((packed)) frame_t;
static void got(const uint8_t *data, int len) {
  const frame_t *f = (const frame_t *)data;
  int sum = 0;
  for (int i = 0; i < len - sizeof(frame_t); i++) sum += f->body[i];
  printf("%d %d %d\\n", f->to, f->count, sum);
}
void app_main(void) {
  frame_t *f = malloc(sizeof(frame_t) + 3);
  f->to = 4; f->count = 600;
  for (int i = 0; i < 3; i++) f->body[i] = i + 1;
  got((uint8_t *)f, 6);
  uint8_t air[6];
  memcpy(air, f, 6);
  air[5] = 30;
  got(air, 6);
  frame_t *second = malloc(6);
  memcpy(second, air, 6);
  printf("%d %d\\n", second->count, second->body[2]);
}`)).toBe('4 600 6\n4 600 33\n600 30');
});
it('has no length only as the last field', () => {
  expect(() => says('struct A { int v[]; int n; }; void app_main(void) {}')).toThrow('The length of the list "v" is unknown');
});
it('bytes behind a void pointer are seen as the struct that the program names', () => {
  expect(says(`typedef struct { uint8_t a; uint8_t b; uint16_t c; } four_t;
static void use(void *data) {
  four_t *f = data;
  printf("%d %d %d\\n", f->a, f->b, f->c);
  f->c = 258;
}
void app_main(void) {
  uint8_t raw[4] = { 1, 2, 3, 1 };
  use(raw);
  printf("%d %d\\n", raw[2], raw[3]);
}`)).toBe('1 2 259\n2 1');
});
