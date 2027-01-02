import { expect, it } from 'vitest';
import { follow, looseOf, newPiece, readLoose, readMine, remember, setLoose, type Loose } from '../src/tiles/loose.ts';
import { readView } from '../src/tiles/view-choice.ts';

const piece = (text: string): Loose => ({ id: newPiece(), text });

it('reads what was kept, and nothing that makes no sense', () => {
  expect(readLoose('{"a":[{"id":"1","text":"delay(5);"},{"id":"2"},{"id":3,"text":"x"},null,{"id":"4","text":"  "},{"id":"5","text":"a + 1","value":true}],"b":[],"c":7}')).toEqual(new Map([['a', [{ id: '1', text: 'delay(5);' }, { id: '5', text: 'a + 1', value: true }]]]));
  for (const bad of [null, '', '{', '[]', '7', '"x"']) expect(readLoose(bad).size, String(bad)).toBe(0);
  const long = JSON.stringify({ a: [{ id: '1', text: 'x'.repeat(7000) }], ...Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`k${i}`, [{ id: '1', text: 'y' }]])) });
  expect(readLoose(long).size).toBe(40);
  expect(readLoose(JSON.stringify({ a: Array.from({ length: 99 }, (_, i) => ({ id: `${i}`, text: 'y' })) })).get('a')).toHaveLength(24);
  expect(readMine('[{"id":"1","text":"delay(5);","name":"Wait","python":true},{"id":"2","text":"x"},{"id":"3","text":"x","name":"  "}]')).toEqual([{ id: '1', text: 'delay(5);', name: 'Wait', python: true }]);
  expect(readMine('{}')).toEqual([]);
  expect([readView('both'), readView('tiles'), readView('x'), readView(null)]).toEqual(['both', 'tiles', 'code', 'code']);
});

it('has a place for so many and no more', () => {
  expect(setLoose('full', Array.from({ length: 24 }, () => piece('a();')))).toBe(true);
  expect(setLoose('full', [...looseOf('full'), piece('b();')])).toBe(false);
  expect(looseOf('full')).toHaveLength(24);
});

it('a block that was put aside goes back with undo, and comes again with redo', () => {
  const [one, other] = [piece('delay(5);'), piece('noTone(8);')];
  setLoose('p.u', [other]);
  const [before, after] = ['A delay(5); B', 'A B'];
  setLoose('p.u', [other, one]);
  remember('p.u', before, after, [other], [other, one]);
  follow('p.u', after, before);
  expect(looseOf('p.u')).toEqual([other]);
  follow('p.u', before, after);
  expect(looseOf('p.u')).toEqual([other, one]);
  // A change that a person made in the text, and another program, take nothing away.
  follow('p.u', after, 'A C');
  follow('other', after, before);
  expect(looseOf('p.u')).toEqual([other, one]);
  // And the way back into the program.
  setLoose('p.u', [other]);
  remember('p.u', after, 'A B delay(5);', [other, one], [other]);
  follow('p.u', 'A B delay(5);', after);
  expect(looseOf('p.u')).toEqual([other, one]);
});
