import type { Blank, Choice, Kind } from './types.ts';

/** Where a program starts, what it does again and again, and what it decides. */

const truth = (first: 'true' | 'false'): Blank => ({ is: 'value', of: 'truth', first: { arduino: first, python: first === 'true' ? 'True' : 'False' } });
const number = (first: string): Blank => ({ is: 'value', of: 'number', first });
/** The type of a counter. It is not shown, so it stays as somebody wrote it. */
const counter: Blank & { is: 'choice' } = { is: 'choice', of: [{ code: 'int', say: { tr: 'tam sayı', en: 'whole number' } }], open: true };
const i: Blank = { is: 'new', first: 'i' };
const ONE = { by: '1' };

export const GIVES: readonly Choice[] = [
  { code: 'int', say: { tr: 'tam sayı', en: 'whole number' } },
  { code: 'float', say: { tr: 'ondalıklı sayı', en: 'number with a point' } },
  { code: 'bool', say: { tr: 'doğru ya da yanlış', en: 'true or false' } },
  { code: 'String', say: { tr: 'yazı', en: 'text' } },
];

export const CONTROL: readonly Kind[] = [
  { id: 'setup', group: 'events', shape: 'event', say: { tr: 'Başlarken bir kez', en: 'Once at the start' }, code: { arduino: 'void setup() { ... }' } },
  { id: 'loop', group: 'events', shape: 'event', say: { tr: 'Sonra hep tekrarla', en: 'Then again and again' }, code: { arduino: 'void loop() { ... }' } },

  // ---- Functions
  {
    id: 'function',
    group: 'functions',
    shape: 'event',
    say: { tr: '{name} fonksiyonu ({takes})', en: 'function {name} ({takes})' },
    blanks: { name: { is: 'new', first: { tr: 'yeniIs', en: 'newJob' } }, takes: { is: 'values' } },
    code: { arduino: 'void $name($$takes) { ... }', python: 'def $name($$takes):\n  ...' },
  },
  {
    id: 'function-gives',
    group: 'functions',
    shape: 'event',
    say: { tr: '{name} fonksiyonu ({takes}), sonucu {type}', en: 'function {name} ({takes}) that gives a {type}' },
    blanks: { name: { is: 'new', first: { tr: 'hesapla', en: 'workOut' } }, takes: { is: 'values' }, type: { is: 'choice', of: GIVES, open: true } },
    code: { arduino: '$type $name($$takes) { ... }' },
    starts: { arduino: 'return 0;' },
    offer: 'more',
  },
  { id: 'return-value', group: 'functions', shape: 'line', say: { tr: '{value} değerini ver ve fonksiyonu bitir', en: 'give back {value} and end the function' }, blanks: { value: { is: 'value', of: 'any', first: '0' } }, code: { arduino: 'return $value;', python: 'return $value' }, offer: 'more' },
  { id: 'return', group: 'functions', shape: 'line', say: { tr: 'fonksiyonu burada bitir', en: 'end the function here' }, code: { arduino: 'return;', python: 'return' }, offer: 'more' },

  // ---- Decide
  { id: 'if', group: 'control', shape: 'mouth', say: { tr: 'eğer {test} ise', en: 'if {test}' }, blanks: { test: truth('true') }, code: { arduino: 'if ($test) { ... }', python: 'if $test:\n  ...' } },
  { id: 'else-if', group: 'control', shape: 'arm', say: { tr: 'değilse ve {test} ise', en: 'else if {test}' }, blanks: { test: truth('true') }, code: { arduino: 'else if ($test) { ... }', python: 'elif $test:\n  ...' } },
  { id: 'else', group: 'control', shape: 'arm', say: { tr: 'değilse', en: 'else' }, code: { arduino: 'else { ... }', python: 'else:\n  ...' } },

  // ---- Again and again
  {
    id: 'repeat',
    group: 'control',
    shape: 'mouth',
    say: { tr: '{times} kez tekrarla ({i} sayar)', en: 'repeat {times} times ({i} counts)' },
    blanks: { times: number('10'), i, type: counter },
    code: { arduino: ['for ($type $i = 0; $i < $times; $i++) { ... }', 'for ($type $i = 0; $i < $times; ++$i) { ... }'], python: 'for $i in range($times):\n  ...' },
  },
  {
    id: 'count-up',
    group: 'control',
    shape: 'mouth',
    say: { tr: '{i} ile {from} sayısından {to} sayısına kadar {last} say, her adımda {by} artır', en: 'count {i} from {from} up to {to} {last}, in steps of {by}' },
    blanks: {
      i,
      type: counter,
      from: number('1'),
      to: number('10'),
      last: {
        is: 'choice',
        of: [
          { code: '<=', say: { tr: '(o da dahil)', en: '(with it)' } },
          { code: '<', say: { tr: '(o hariç)', en: '(without it)' } },
        ],
      },
      by: number('1'),
    },
    code: { arduino: ['for ($type $i = $from; $i $last $to; $i += $by) { ... }', { code: 'for ($type $i = $from; $i $last $to; $i++) { ... }', with: ONE }, { code: 'for ($type $i = $from; $i $last $to; ++$i) { ... }', with: ONE }] },
  },
  {
    id: 'count-down',
    group: 'control',
    shape: 'mouth',
    say: { tr: '{i} ile {from} sayısından {to} sayısına kadar {last} geri say, her adımda {by} azalt', en: 'count {i} down from {from} to {to} {last}, in steps of {by}' },
    blanks: {
      i,
      type: counter,
      from: number('10'),
      to: number('0'),
      last: {
        is: 'choice',
        of: [
          { code: '>=', say: { tr: '(o da dahil)', en: '(with it)' } },
          { code: '>', say: { tr: '(o hariç)', en: '(without it)' } },
        ],
      },
      by: number('1'),
    },
    code: { arduino: ['for ($type $i = $from; $i $last $to; $i -= $by) { ... }', { code: 'for ($type $i = $from; $i $last $to; $i--) { ... }', with: ONE }, { code: 'for ($type $i = $from; $i $last $to; --$i) { ... }', with: ONE }] },
  },
  {
    id: 'for-each',
    group: 'control',
    shape: 'mouth',
    say: { tr: '{list} içindeki her {item} için', en: 'for each {item} in {list}' },
    blanks: { item: { is: 'new', first: { tr: 'oge', en: 'item' } }, type: { ...counter, of: [{ code: 'auto', say: { tr: 'kendiliğinden', en: 'by itself' } }] }, list: { is: 'name', of: ['list', 'object', 'variable', 'constant'], first: { tr: 'liste', en: 'list' }, make: { arduino: 'int $name[] = {1, 2, 3};', python: '$name = [1, 2, 3]' } } },
    code: { arduino: 'for ($type $item : $list) { ... }', python: 'for $item in $list:\n  ...' },
    offer: 'more',
  },
  { id: 'for-each-of', group: 'control', shape: 'mouth', say: { tr: 'şunların her biri için ({item}): {items}', en: 'for each of these ({item}): {items}' }, blanks: { item: { is: 'new', first: { tr: 'oge', en: 'item' } }, type: counter, items: { is: 'values' } }, code: { arduino: 'for ($type $item : {$$items}) { ... }', python: ['for $item in ($$items):\n  ...', 'for $item in [$$items]:\n  ...', 'for $item in $$items:\n  ...'] }, offer: 'never' },
  {
    id: 'count-while',
    group: 'control',
    shape: 'mouth',
    say: { tr: '{i} {from} olsun, {test} olduğu sürece tekrarla, her turda 1 artır', en: 'begin with {i} at {from}, repeat while {test}, add 1 each round' },
    blanks: { i, type: counter, from: number('0'), test: truth('true') },
    code: { arduino: ['for ($type $i = $from; $test; $i++) { ... }', 'for ($type $i = $from; $test; ++$i) { ... }', 'for ($i = $from; $test; $i++) { ... }'] },
    offer: 'never',
  },
  { id: 'forever', group: 'control', shape: 'mouth', say: { tr: 'sonsuza dek tekrarla', en: 'repeat forever' }, code: { arduino: ['while (true) { ... }', 'while (1) { ... }', 'for (;;) { ... }'] }, offer: 'more' },
  { id: 'while', group: 'control', shape: 'mouth', say: { tr: '{test} olduğu sürece tekrarla', en: 'repeat while {test}' }, blanks: { test: truth('false') }, code: { arduino: 'while ($test) { ... }', python: 'while $test:\n  ...' } },
  { id: 'do-while', group: 'control', shape: 'mouth', say: { tr: 'bir kez yap, {test} olduğu sürece tekrarla', en: 'do once, and again while {test}' }, blanks: { test: truth('false') }, code: { arduino: 'do { ... } while ($test);' }, offer: 'more' },
  { id: 'break', group: 'control', shape: 'line', say: { tr: 'buradan çık', en: 'leave this block' }, code: { arduino: 'break;', python: 'break' } },
  { id: 'continue', group: 'control', shape: 'line', say: { tr: 'sonraki tura geç', en: 'go on with the next round' }, code: { arduino: 'continue;', python: 'continue' }, offer: 'more' },

  // ---- One of many
  {
    id: 'switch',
    group: 'control',
    shape: 'mouth',
    say: { tr: '{value} hangisi?', en: 'which one is {value}?' },
    blanks: { value: number('0') },
    code: { arduino: 'switch ($value) {\n  case 1:\n    break;\n  default:\n    break;\n}' },
    offer: 'more',
  },
  { id: 'case', group: 'control', shape: 'arm', say: { tr: '{value} ise', en: 'when it is {value}' }, blanks: { value: number('2') }, code: { arduino: 'case $value:\n  ...' }, starts: { arduino: 'break;' }, offer: 'more' },
  { id: 'default', group: 'control', shape: 'arm', say: { tr: 'hiçbiri değilse', en: 'when it is none of them' }, code: { arduino: 'default:\n  ...' }, starts: { arduino: 'break;' }, offer: 'more' },

  // ---- Logic
  {
    id: 'compare',
    group: 'logic',
    shape: 'value',
    gives: 'truth',
    say: { tr: '{a} {is} {b}', en: '{a} {is} {b}' },
    blanks: {
      a: { is: 'value', of: 'any', first: '0' },
      is: {
        is: 'choice',
        of: [
          { code: '==', say: { tr: '= (eşit)', en: '= (the same as)' } },
          { code: '!=', say: { tr: '≠ (farklı)', en: '≠ (not the same as)' } },
          { code: '<', say: { tr: '< (küçük)', en: '< (less than)' } },
          { code: '>', say: { tr: '> (büyük)', en: '> (more than)' } },
          { code: '<=', say: { tr: '≤ (en çok)', en: '≤ (at most)' } },
          { code: '>=', say: { tr: '≥ (en az)', en: '≥ (at least)' } },
        ],
      },
      b: { is: 'value', of: 'any', first: '0' },
    },
    code: { arduino: '$a $is $b', python: '$a $is $b' },
  },
  {
    id: 'both',
    group: 'logic',
    shape: 'value',
    gives: 'truth',
    say: { tr: '{a} {and} {b}', en: '{a} {and} {b}' },
    blanks: {
      a: truth('true'),
      and: {
        is: 'choice',
        of: [
          { code: { arduino: '&&', python: 'and' }, say: { tr: 've', en: 'and' } },
          { code: { arduino: '||', python: 'or' }, say: { tr: 'ya da', en: 'or' } },
        ],
      },
      b: truth('true'),
    },
    code: { arduino: '$a $and $b', python: '$a $and $b' },
  },
  { id: 'not', group: 'logic', shape: 'value', gives: 'truth', say: { tr: '{a} değil', en: 'not {a}' }, blanks: { a: truth('true') }, code: { arduino: '!$a', python: 'not $a' } },
  {
    id: 'truth',
    group: 'logic',
    shape: 'value',
    gives: 'truth',
    say: { tr: '{truth}', en: '{truth}' },
    blanks: {
      truth: {
        is: 'choice',
        of: [
          { code: { arduino: 'true', python: 'True' }, say: { tr: 'doğru', en: 'true' } },
          { code: { arduino: 'false', python: 'False' }, say: { tr: 'yanlış', en: 'false' } },
        ],
      },
    },
    code: { arduino: '$truth', python: '$truth' },
  },
  {
    id: 'choose',
    group: 'logic',
    shape: 'value',
    gives: 'any',
    say: { tr: '{test} ise {yes}, değilse {no}', en: '{yes} if {test}, else {no}' },
    blanks: { test: truth('true'), yes: { is: 'value', of: 'any', first: '1' }, no: { is: 'value', of: 'any', first: '0' } },
    code: { arduino: '$test ? $yes : $no', python: '$yes if $test else $no' },
    offer: 'more',
  },
];
