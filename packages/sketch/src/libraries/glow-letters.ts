/** Which bars of a digit make a sign. a is on top, then clockwise to f, g is in the middle. */
const SEVEN = `0abcdef 1bc 2abdeg 3abcdg 4bcfg 5acdfg 6acdefg 7abc 8abcdefg 9abcdfg
Aabcefg Bcdefg Cadef Dbcdeg Eadefg Faefg Gacdef Hbcefg Ief Jbcde Kacefg Ldef Mace Nabcef Oabcdef Pabefg Qabcfg Rabef Sacdfg Tdefg Ubcdef Vbcdf Wbdf Xbcefg Ybcdfg Zabdeg
aabcdeg bcdefg cdeg dbcdeg eabdefg faefg gabcdfg hcefg ie jcd kacefg lef mce nceg ocdeg pabefg qabcfg reg sacdfg tdefg ucde vcd wce xbcefg ybcdfg zabdeg
-g _d =dg "bf 'f [adef ]abcd (adef )abcd ?abeg /beg \\cfg <deg >cdg ^abf *abfg +bcg |ef ~a \`f ,e :ad ;acd !bc`;

/** The same for fourteen bars: the middle one has two halves G and H, and six more lead to the middle: J up left, K up, L up right, M down left, N down, O down right. */
const FOURTEEN = `0abcdefLM 1bcL 2abdeGH 3abcdH 4bcfGH 5acdfGH 6acdefGH 7aLN 8abcdefGH 9abcdfGH
AabcefGH BabcdHKN Cadef DabcdKN EadefGH FaefG GacdefH HbcefGH IadKN Jbcde KefGLO Ldef MbcefJL NbcefJO Oabcdef PabefGH QabcdefO RabefGHO SacdfGH TaKN Ubcdef VefLM WbcefMO XJLMO YJLN ZadLM
adeGN bdefGO cdeGH dbcdHM edeGM faefG gbcdfGH hefGN iN jcdN kKNLO lKN mceGHN nceGH ocdeGH pefGJ qbcHL reG scdHO tdefG ucde veM wceMO xJLMO ybcdH zdGM
-GH _d =dGH "bf 'K [adef ]abcd (LO )JM ?abHN /LM \\JO <LO >JM *GHJKLMNO +GHKN |KN $acdfGHKN %cfGHJKLMNO &acdeGJLO ,M ~GH ^MO`;

const read = (table: string, order: string): Map<string, number> =>
  new Map(table.split(/\s+/).map((sign) => [sign[0]!, [...sign.slice(1)].reduce((sum, bar) => sum | (1 << order.indexOf(bar)), 0)]));

/** Bits for seven bars: bit 0 is a, bit 6 is g. */
const seven = read(SEVEN, 'abcdefg');
/** Bits for fourteen bars in the order of the usual displays: a to f, then G1, G2, H, J, K, L, M, N. */
const fourteen = read(FOURTEEN, 'abcdefGHJKLMNO');

/** The bars of a sign. A point and what is unknown have none. */
export const bars7 = (code: number): number => seven.get(String.fromCharCode(code)) ?? 0;
export const bars14 = (code: number): number => fourteen.get(String.fromCharCode(code)) ?? 0;
