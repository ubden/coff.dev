/**
 * The two fonts of the ArduinoGraphics library, 4x6 and 5x7 dots. They are the "misc-fixed" fonts of the X Window System
 * (public domain, see THIRD_PARTY_NOTICES.md), so a text has the same dots here as on the board. A sign for each row of a
 * letter: its five bits as in parseInt(sign, 32), the highest one on the left.
 */
const SMALL =
  '000000888080kk0000kukuk08so4s8g48g408k8ka0880000488884g8888gk8s8k088s88000008g00s000000080448gg08ksk808o88s08k48s0s484o0kks440sgo4o0cgok80s48gg0ck8ko08kc4o008008008008g' +
  '48g8400s0s00g848g0o48080ckkgc08kskk0okoko08kgk80okkko0sgogs0sgogg0cgkkc0kkskk0s888s0444k80kkokk0ggggs0ksskk04kskg08kkk80okogg08kkk84okokk0cg84o0s88880kkkks0kkks80kkssk0' +
  'kk8kk0kk8880s48gs0c888c0gg8440o888o08k000000000s8400000ckkc0gokko00cggc04ckkc008koc048s8800ckc4ogokkk080o8s040444ogkokk0o888s00kskk00okkk008kk800okogg0ckkc40kogg00co4o0' +
  '8s88400kkkc00kkk800kksk00k88k00kkc4o0s48s048o884888880g8c88gak00000000008088808sgs8048c8k00icci0k8s880880880cokc4ok00000ciqqicckc0s00aka0000s40000s000cuqc00s000008k8000' +
  '8s80s0o8go00o8g8g04800000kkkogeqqaa00080000004808o88008k80s00kak00gggae2ggm246o8gam2808gc0g8ksk048ksk0o8ksk0coksk0k8ksk088ksk0ekukm08kgk8ggsogs04sogs0csogs0ksogs0gs88s0' +
  '4s88s08s88s0k888s0saqas0akssk0g8kk8048kk8088kk80eskk80k8kk800k8k00cksko0g8kks048kks080kks0k0kks040k880gokog08koksgg8ckc048ckc0c0ckc0akckc0k0ckc080ckc00emke008kgc8g8koc0' +
  '48koc0o8koc0k8koc0g888s04o88s08k88s0k0o8s0k8ck80akokk0g88k80488k80808k80s08k80k08k8080s0800ckko0g8kkc048kkc080kkc0k0kkc048ks4oggokogk0ks4o';
const LARGE =
  '00000004444040aaa00000avava00eke5e0gi48i2008k8ka04440000488884084444800a4e4a0044v4400000648000u0000000cc00248g004aaaa404c444e0ci248u0u2c2ic04cku440ugs2ic0cgsiic0u244880' +
  'ciciic0ciie2c00cc0cc00cc0c8g024842000u0u0008424804a24040cimmgc0ciiuii0sisiis0ciggic0siiiis0ugsggu0ugsggg0cigmie0iiuiii0e4444e02222ic0ikooki0gggggu0iuuiii0iqqmmi0ciiiic0' +
  'siisgg0ciiiqc2siiski0ci84ic0e444440iiiiic0iiiicc0iiiuui0iiccii0aaa4440u248gu0e8888e00g84200e2222e04a0000000000u0840000000eima0ggsiis000cggc022eiie000cmoc04a8s88000eicge' +
  'ggsiii040c44e020222a4ggkoki0c4444e000kuii000siii000ciic000siisg00eiie200sigg000eo6s088s886000iiie000aaa4000iiuu000icci000iia4800u48u024c442044444408464480ak000000000000' +
  '404444004ekke4068s8m00heaeh0aa4e440044044068ca62ca000000ehlplheckc0000009i900000u200000e000ehtppheu0000004a4000044v44v0c48c000cc4c000480000000iiisgeqqaaa000cc0000000048' +
  '4c4e0008k8000000i9i00gggi6e2gggm246oo8q6e24048a40ciiuii0ciiuii0ciiuii0ciiuii0iciuii0cciuii0ekmskm0ciggic8ugsggu0ugsggu0ugsggu0ugsggu0e4444e0e4444e0e4444e0e4444e0saqaas0' +
  'miqmmi0ciiiic0ciiiic0ciiiic0ciiiic0iciiic000icci0emmqqs0iiiiic0iiiiic0iiiiic0i0iiic0aaa4440gsisgg0cikiik084eima048eima04aeima0akeima0a0eima0cceima000emke0006886484cmoc0' +
  '48cmoc08kcmoc0k0cmoc084c44e048c44e04ac44e0a0c44e086ciic0aksiii084ciic048ciic0c0ciic0akciic0a0ciic00c0u0c000emqs084iiie048iiie0c0iiie0a0iiie048iia480gsiisga0iia48';

export class Font {
  readonly width: number;
  readonly height: number;
  private readonly data: string;
  constructor(width: number, height: number, data: string) {
    this.width = width;
    this.height = height;
    this.data = data;
  }
  /** The rows of a letter, 16 is the dot on the left. Codes without one are empty. */
  rows(code: number): number[] {
    // 32 to 126 come first, then 160 to 255.
    const at = code >= 32 && code < 127 ? code - 32 : code >= 160 && code < 255 ? code - 65 : 0;
    return Array.from({ length: this.height }, (_, i) => Number.parseInt(this.data[at * this.height + i]!, 32));
  }
}

export const FONT_4X6 = new Font(4, 6, SMALL);
export const FONT_5X7 = new Font(5, 7, LARGE);
