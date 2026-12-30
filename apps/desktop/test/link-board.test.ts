import { describe, expect, it } from 'vitest';
import { RealBoard, type PinWord } from '../src/link.ts';

// What firmware/coff-link/src/CoffLink.cpp sends. It was compiled with g++ against a small stand-in for Arduino,
// which plays the registers of the chip and a serial line at its real speed. `pins` is what the pins of that
// stand-in did at the end. No real board has sent any of this yet.

const bytes = (words: string) => Uint8Array.from(words, (c) => c.charCodeAt(0));
/** Numbers of the pins and what they do, sorted. */
const said = (board: RealBoard) => [...board.pins].sort((a, b) => a.n - b.n);
const truth = (words: string): PinWord[] => words.split(' ').map((w) => ({ n: Number.parseInt(w, 10), letter: w.split(':')[1]![0]!, value: Number.parseInt(w.split(':')[1]!.slice(1) || '0', 16) }));

function hear(line: string, piece = 16): RealBoard {
  const board = new RealBoard();
  const all = bytes(line);
  for (let at = 0; at < all.length; at += piece) board.hear(all.subarray(at, at + piece), at / 10);
  return board;
}

/** The same pins with the same letters. Voltages may be off by what the library does not count as a change. */
function same(board: RealBoard, pins: string): void {
  const [now, wanted] = [said(board), truth(pins)];
  expect(now.map((p) => `${p.n}${p.letter}`)).toEqual(wanted.map((p) => `${p.n}${p.letter}`));
  now.forEach((p, i) => expect(Math.abs(p.value - wanted[i]!.value)).toBeLessThanOrEqual(/[AEV]/.test(p.letter) ? 50 : 0));
}

describe('what the compiled library sends', () => {
  const { uno, mega, esp32, other } = recordings();

  it.each([1, 7, 16, 5000])('is read in pieces of %i bytes', (piece) => {
    const board = hear(uno.line, piece);
    expect(board.frames).toMatchObject({ broken: 0, lost: 0, strange: 0, newer: false });
    expect(board.hello).toEqual({ library: '0.1.0', numbers: 'd', board: 'AVR_UNO', chip: 'ATmega328P', volts: 5 });
    same(board, uno.pins);
  });

  it('keeps the text of an Uno program together, although frames stand in the middle of its lines', () => {
    expect(hear(uno.line).text).toBe(Array.from({ length: 10 }, (_, i) => `tur ${i}\n`).join(''));
  });

  it('has all pins of a Mega, 20 pictures a second', () => {
    const board = hear(mega.line);
    expect(board.hello).toMatchObject({ board: 'AVR_MEGA2560', chip: 'ATmega2560' });
    expect(board.frames).toMatchObject({ broken: 0, lost: 0 });
    same(board, mega.pins);
    // 1.2 seconds at 115200 baud have room for 13824 bytes.
    expect(mega.line.length).toBeLessThan(5000);
  });

  it('has the numbers of the chip and the volts of an ESP32', () => {
    const board = hear(esp32.line);
    expect(board.hello).toEqual({ library: '0.1.0', numbers: 'g', board: 'ESP32_DEV', chip: 'esp32', volts: 3.3 });
    same(board, esp32.pins);
  });

  it('works on a board that nobody looked at, with less to say', () => {
    const board = hear(other.line);
    expect(board.hello).toEqual({ library: '0.1.0', numbers: 'd', board: '', chip: '' });
    expect(said(board)).toHaveLength(24);
    // The program told the library about these two.
    expect(said(board).filter((p) => p.letter !== 'x' && p.letter !== 'X')).toEqual([
      { n: 9, letter: 'P', value: 77, at: expect.any(Number) },
      { n: 20, letter: 'A', value: 409 * 4, at: expect.any(Number) },
    ]);
  });

  it('uses frames that fit into the output buffer of an Uno', () => {
    for (const { line } of [uno, mega, esp32, other]) for (const frame of line.match(/\x02[^\n]*\n/g)!) expect(frame.length).toBeLessThanOrEqual(62);
  });

  it('never shows a wrong pin when single bytes are damaged', () => {
    const right = new Map(said(hear(mega.line)).map((p) => [p.n, /[PAEV]/.test(p.letter) ? p.letter : 'O']));
    for (let seed = 1; seed <= 40; seed++) {
      const all = bytes(mega.line);
      let random = seed;
      for (let i = 0; i < 30; i++) {
        random = (random * 48271) % 2147483647;
        all[random % all.length]! ^= 1 << random % 8;
      }
      const board = new RealBoard();
      board.hear(all, 0);
      expect(board.frames.broken).toBeGreaterThan(5);
      for (const p of board.pins) expect(right.get(p.n)).toBe(/[PAEV]/.test(p.letter) ? p.letter : p.letter.toUpperCase());
    }
  });
});

// ---- Recordings ----

function recordings() {
  return {
    uno: {
      pins: '2:u 3:P01 4:I 5:PC8 6:O 7:O 8:i 9:P80 10:i 11:i 12:i 13:o 14:ACCC 15:A000 16:AFFC 17:AA8C 18:A384 19:A1E8',
      line: `\x021h00l=0.1.0;n=d;v=5000*DFBB
tur \x021h01b=AVR_UNO*A7D2
\x021h02c=ATmega328P;p=2-19;e*0D5D
\x021s032U3P014I5PC86O7o8i9P4010i11i12i13O*BC1B
\x021v0414A80015A00016AFFC*FB3A
\x021v0517AA8C18A38419A1E8*5AF9
0\r
\x021s0613o*A3DA
tur \x021s0713O*F10C
1\r
\x021s0813o*0180
tur \x021s0913O*5356
2\r
\x021s0A13o*B082
tur \x021s0B13O*0F3C
3\r
\x021s0C13o*5DEA
tur \x021s0D13O*28A5
4\r
\x021s0E13o*7A73
tur \x021s0F2u7O9P8013O*301E
\x021v1014ACCC*191F
5\r
\x021s1113o*58A6
tur \x021s1213O*E718
6\r
\x021s1313o*B5CE
\x021v1417AA8C18A38419A1E8*B155
\x021s152u3P014I5PC86O7O8i9P8010i11i12i13o*3C43
\x021v1614ACCC15A00016AFFC*0CEC
\x021h17l=0.1.0;n=d;v=5000*D017
tur \x021h18b=AVR_UNO*5A95
\x021h19c=ATmega328P;p=2-19;e*809D
\x021s1A2u3P014I5PC86O7O8i9P8010i11i12i13O*EE36
\x021v1B14ACCC15A00016AFFC*D560
\x021v1C17AA8C18A38419A1E8*1AD9
7\r
\x021s1D13o*A696
tur \x021s1E13O*F440
8\r
\x021s1F13o*4BFE
tur \x021s2013O*E4A2
9\r
\x021s2113o*B674
`,
    },
    mega: {
      pins: '2:o 3:O 4:o 5:O 6:o 7:O 8:P4D 9:O 10:o 11:O 12:o 13:O 14:o 15:O 16:o 17:O 18:o 19:O 20:o 21:O 22:o 23:O 24:o 25:O 26:o 27:O 28:o 29:O 30:o 31:O 32:o 33:O 34:o 35:O 36:o 37:O 38:o 39:O 40:o 41:O 42:o 43:O 44:P63 45:O 46:o 47:O 48:o 49:O 50:o 51:O 52:o 53:O 54:A664 55:A8A0 56:AAE0 57:AD1C 58:AF5C 59:A198 60:A3D4 61:A614 62:A850 63:AA8C 64:ACCC 65:AF08 66:A144 67:A384 68:A5C0 69:A800',
      line: `\x021h00l=0.1.0;n=d;v=5000*DFBB
\x021h01b=AVR_MEGA2560*A055
\x021h02c=ATmega2560;p=2-69;e*0935
\x021s032o3o4o5o6o7o8P4D9o10o11o12o13o14o15o16o17o18o*2757
\x021s0419o20o21o22o23o24o25o26o27o28o29o30o31o32o33o*A284
\x021s0534o35o36o37o38o39o40o41o42o43o44P6345o46o47o*50C8
\x021s0648o49o50o51o52o53o*4A6C
\x021v0754A00055A0F456A1E8*639B
\x021s082O4O6O10O12O14O16O18O20O22O24O26O28O30O32O34O*7B5B
\x021s0936O38O40O42O46O48O50O52O*F0E8
\x021v0A57A0A058A2E059A51C*7AC4
\x021s0B2o3O4o5O6o7O9O10o11O12o13O14o15O16o17O18o19O*EDD6
\x021s0C20o21O22o23O24o25O26o27O28o29O30o31O32o33O34o*401F
\x021s0D35O36o37O38o39O40o41O42o43O45O46o47O48o49O50o*66E6
\x021s0E51O52o53O*2311
\x021v0F60A94461AB8462ADC0*5695
\x021s102O3o4O5o6O7o9o10O11o12O13o14O15o16O17o18O19o*BF24
\x021s1120O21o22O23o24O25o26O27o28O29o30O31o32O33o34O*48B4
\x021s1235o36O37o38O39o40O41o42O43o45o46O47o48O49o50O*EDEB
\x021s1351o52O53o*2ABC
\x021v1463A00064A23C65A478*8D2B
\x021s152o3O4o5O6o7O9O10o11O12o13O14o15O16o17O18o19O*8334
\x021s1620o21O22o23O24o25O26o27O28o29O30o31O32o33O34o*6EA4
\x021s1735O36o37O38o39O40o41O42o43O45O46o47O48o49O50o*8A28
\x021s1851O52o53O*ACE2
\x021v1966A7AC67A9E868AC28*0578
\x021s1A2O3o4O5o6O7o9o10O11o12O13o14O15o16O17o18O19o*A1B7
\x021s1B20O21o22O23o24O25o26O27o28O29o30O31o32O33o34O*6998
\x021s1C35o36O37o38O39o40O41o42O43o45o46O47o48O49o50O*8D14
\x021s1D51o52O53o*E9C7
\x021v1E69AF5C54ADC055A000*717E
\x021s1F2o3O4o5O6o7O9O10o11O12o13O14o15O16o17O18o19O*25C0
\x021s2020o21O22o23O24o25O26o27O28o29O30o31O32o33O34o*EAD6
\x021s2135O36o37O38o39O40o41O42o43O45O46o47O48o49O50o*0E5A
\x021s2251O52o53O*40D9
\x021v2356A33057A57058A7AC*90F6
\x021s242O3o4O5o6O7o9o10O11o12O13o14O15o16O17o18O19o*36E1
\x021s2520O21o22O23o24O25o26O27o28O29o30O31o32O33o34O*8D15
\x021s2635o36O37o38O39o40O41o42O43o45o46O47o48O49o50O*284A
\x021s2751o52O53o*FF73
\x021v2859AAE060AD1C61AF5C*B513
\x021s292o3O4o5O6o7O9O10o11O12o13O14o15O16o17O18o19O*CB2F
\x021s2A20o21O22o23O24o25O26o27O28o29O30o31O32o33O34o*8A29
\x021s2B35O36o37O38o39O40o41O42o43O45O46o47O48o49O50o*2F76
\x021s2C51O52o53O*F01D
\x021v2D62A28C63A4CC64A708*F33B
\x021s2E2O3o4O5o6O7o9o10O11o12O13o14O15o16O17o18O19o*2872
\x021s2F20O21o22O23o24O25o26O27o28O29o30O31o32O33o34O*AC39
\x021s3035o36O37o38O39o40O41o42O43o45o46O47o48O49o50O*27DD
\x021s3151o52O53o*5485
\x021v3265AB3066AD7067AFAC*C46A
\x021s332o3O4o5O6o7O9O10o11O12o13O14o15O16o17O18o19O*1A6F
\x021s3420o21O22o23O24o25O26o27O28o29O30o31O32o33O34o*A492
\x021s3535O36o37O38o39O40o41O42o43O45O46o47O48o49O50o*401E
\x021s3651O52o53O*35A5
\x021v3768A1E869A42854A28C*81D8
\x021s382O3o4O5o6O7o9o10O11o12O13o14O15o16O17o18O19o*3F29
\x021s3920O21o22O23o24O25o26O27o28O29o30O31o32O33o34O*D43C
\x021s3A35o36O37o38O39o40O41o42O43o45o46O47o48O49o50O*4722
\x021s3B51o52O53o*3ACB
\x021v3C55A5C056A80057AA3C*8314
\x021s3D2o3O4o5O6o7O9O10o11O12o13O14o15O16o17O18o19O*DC74
\x021s3E20o21O22o23O24o25O26o27O28o29O30o31O32o33O34o*C46D
\x021s3F35O36o37O38o39O40o41O42o43O45O46o47O48o49O50o*6132
\x021s4051O52o53O*6FA7
\x021v4158AD7059AFAC60A1E8*DC2E
\x021s422O3o4O5o6O7o9o10O11o12O13o14O15o16O17o18O19o*2C1C
\x021s4320O21o22O23o24O25o26O27o28O29o30O31o32O33o34O*C36E
\x021s4435o36O37o38O39o40O41o42O43o45o46O47o48O49o50O*E597
\x021s4551o52O53o*D00D
\x021v4661A51C62A75C63A998*A921
\x021s472o3O4o5O6o7O9O10o11O12o13O14o15O16o17O18o19O*100C
\x021s4820o21O22o23O24o25O26o27O28o29O30o31O32o33O34o*71B5
\x021s4935O36o37O38o39O40o41O42o43O45O46o47O48o49O50o*9539
\x021s4A51O52o53O*DF63
\x021v4B64ACCC65AF0866A144*59ED
\x021v4C67A38468A5C069A800*C3EB
\x021v4D54A66455A8A056AAE0*F844
\x021v4E57AD1C58AF5C59A198*1952
\x021v4F60A3D461A61462A850*FBE9
\x021v5063AA8C*0324
`,
    },
    esp32: {
      pins: '2:O 4:I 25:P28 33:O 34:V0672 35:V0190',
      line: `\x021h00l=0.1.0;n=g;v=3300*6907
\x021h01b=ESP32_DEV*A47F
\x021h02c=esp32;p=0,2,4-5,12-23,25-27,32-39;e*D8EA
\x021s032o4I25P2833O*B875
\x021v0434V0672*43E6
n=1\r
\x021s052O*4F08
n=2\r
\x021s062o*323A
n=3\r
\x021s072O*2168
n=4\r
\x021s082o*293B
\x021v0935V0190*D6FF
n=5\r
\x021s0A2O*4BC0
n=6\r
\x021s0B2o*36F2
n=7\r
\x021s0C2O*25A0
\x021v0D34V067235V0190*9837
n=8\r
\x021s0E2o4I25P2833O*5612
n=9\r
\x021s0F2O*CE50
n=10\r
`,
    },
    other: {
      pins: '0:x 1:x 2:x 3:x 4:x 5:x 6:X 7:x 8:x 9:x 10:x 11:x 12:x 13:x 14:x 15:x 16:x 17:x 18:x 19:x 20:X 21:x 22:x 23:x',
      line: `\x021h00l=0.1.0;n=d*90F5
\x021h01b=*2B07
\x021h02c=;p=0-23;e*F4E1
\x021s030x1x2x3x4x5x6X7x8x9P4D10x11x12x13x14x15x16x17x*759C
\x021s0418x19x20A66421x22x23x*2794
\x021s055X*B449
\x021s065x*C97B
\x021s075X*DA29
\x021s085x*D27A
`,
    },
  };
}
