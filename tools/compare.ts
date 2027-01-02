// Draws the comparison table of the README: node tools/compare.ts
// Kinds of tools, not products: single programs differ, and names of others do not belong into our advertising.
import { writeFileSync } from 'node:fs';

type Mark = 'yes' | 'some' | 'rarely' | 'no' | 'untried';
type Pair = readonly [tr: string, en: string];

export const COLUMNS: readonly [Pair, Pair, Pair, Pair] = [
  ['Tarayıcı simülatörleri', 'Simulators in the browser'],
  ['Çizim programları', 'Drawing programs'],
  ['SPICE programları', 'SPICE programs'],
  ['Coff.dev', 'Coff.dev'],
];
export const ROWS: readonly (readonly [Pair, readonly [Mark, Mark, Mark, Mark]])[] = [
  [['İnternetsiz ve hesapsız çalışır', 'Works without the internet and an account'], ['rarely', 'yes', 'yes', 'yes']],
  [['Program çizimin içinde çalışır', 'Your program runs inside of the drawing'], ['yes', 'rarely', 'rarely', 'yes']],
  [['Gerçek gerilim ve akım hesaplanır', 'Real voltages and currents'], ['some', 'some', 'yes', 'yes']],
  [['Kablo hatasını bulur, nedenini söyler', 'Finds wiring mistakes and says why'], ['some', 'rarely', 'rarely', 'yes']],
  [['Pinler sınırını ve kaynağını gösterir', 'Pins show their limits and the source'], ['rarely', 'rarely', 'rarely', 'yes']],
  [['Ekran, sensör ve motor karşılık verir', 'Displays, sensors and motors answer'], ['yes', 'rarely', 'rarely', 'yes']],
  [['Bloklar ile metin aynı programdır', 'Blocks and text are the same program'], ['some', 'rarely', 'no', 'yes']],
  [["Arduino Uno'nun .hex dosyası çalışır", 'Runs the .hex file of an Arduino Uno'], ['some', 'rarely', 'rarely', 'yes']],
  [['WiFi, MQTT ve Bluetooth evdeki gibi', 'WiFi, MQTT and Bluetooth as at home'], ['some', 'rarely', 'no', 'yes']],
  [['3D robot yürür, tutar, taşır', 'Robots drive, walk and carry in 3D'], ['rarely', 'no', 'no', 'yes']],
  [['Kart değişince kablo ve kod da uyar', 'Another board: wires and code follow'], ['rarely', 'rarely', 'rarely', 'yes']],
  [['Programı gerçek kartına yükler', 'Loads the program onto your real board'], ['some', 'some', 'rarely', 'untried']],
  [['Gerçek kartın pinleri çizimde yanar', 'Pins of your real board light up'], ['rarely', 'rarely', 'rarely', 'untried']],
  [['Frekans ve gürültü analizi', 'Frequency and noise analysis'], ['rarely', 'rarely', 'yes', 'yes']],
  [['Baskı devre tasarımı', 'Printed circuit boards'], ['rarely', 'some', 'some', 'no']],
];
export const WORDS: Record<Mark, Pair> = {
  yes: ['Evet', 'Yes'],
  some: ['Bazıları', 'Some do'],
  rarely: ['Nadiren', 'Rarely'],
  no: ['Yok', 'No'],
  untried: ['Yazıldı, denenmedi', 'Written, untried'],
};
export const NOTE: Pair = [
  'Aralık 2026 itibarıyla o türdeki araçlarda alışılmış olan. Tek tek programlar farklı olabilir.',
  'What is usual for each kind of tool in December 2026. Single programs can differ.',
];

const LOOKS = {
  dark: { page: '#111a1f', line: '#22323a', text: '#e8eef0', soft: '#a3b4bb', ours: '#16382a', oursEdge: '#2fd86f', yes: '#2fd86f', some: '#ffc04d', none: '#5d717b' },
  light: { page: '#ffffff', line: '#d3dee2', text: '#13232a', soft: '#4a606a', ours: '#e3f6ea', oursEdge: '#178a45', yes: '#178a45', some: '#b06f00', none: '#8fa2ab' },
};

const WIDTH = 1120;
const FIRST = 368;
const COLUMN = 180;
const HEAD = 72;
const ROW = 46;
const x = (column: number) => FIRST + 24 + column * COLUMN;

function icon(mark: Mark, cx: number, cy: number, look: (typeof LOOKS)['dark']): string {
  if (mark === 'yes') return `<circle cx="${cx}" cy="${cy}" r="9" fill="${look.yes}"/><path d="M${cx - 4} ${cy}l3 3.2 5.2-6" fill="none" stroke="${look.page}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
  if (mark === 'some' || mark === 'untried') return `<circle cx="${cx}" cy="${cy}" r="8" fill="none" stroke="${look.some}" stroke-width="2"/><path d="M${cx} ${cy - 8}a8 8 0 0 0 0 16z" fill="${look.some}"/>`;
  return `<circle cx="${cx}" cy="${cy}" r="8" fill="none" stroke="${look.none}" stroke-width="2"/>`;
}

export function picture(lang: 0 | 1, name: keyof typeof LOOKS): string {
  const look = LOOKS[name];
  const height = HEAD + ROWS.length * ROW + 52;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${height}" width="${WIDTH}" height="${height}" font-family="'Segoe UI', system-ui, -apple-system, 'Noto Sans', sans-serif" font-size="15">`);
  out.push(`<rect x=".5" y=".5" width="${WIDTH - 1}" height="${height - 1}" rx="14" fill="${look.page}" stroke="${look.line}"/>`);
  out.push(`<rect x="${x(3) - 14}" y="12" width="${COLUMN - 4}" height="${HEAD + ROWS.length * ROW - 14}" rx="12" fill="${look.ours}" stroke="${look.oursEdge}"/>`);
  for (const [i, c] of COLUMNS.entries()) out.push(`<text x="${x(i)}" y="45" fill="${i === 3 ? look.text : look.soft}" font-weight="600"${i === 3 ? ' font-size="18"' : ' font-size="14"'}>${c[lang]}</text>`);
  for (const [r, [title, marks]] of ROWS.entries()) {
    const y = HEAD + r * ROW;
    out.push(`<path d="M24 ${y}H${x(3) - 14}" stroke="${look.line}"/>`);
    out.push(`<text x="24" y="${y + 28}" fill="${look.text}">${title[lang]}</text>`);
    for (const [c, mark] of marks.entries()) {
      out.push(icon(mark, x(c) + 9, y + ROW / 2, look));
      const strong = c === 3 && mark === 'yes';
      out.push(`<text x="${x(c) + 26}" y="${y + 28}" fill="${c === 3 || mark === 'yes' ? look.text : look.soft}" font-size="${mark === 'untried' ? 13 : 14}"${strong ? ' font-weight="600"' : ''}>${WORDS[mark][lang]}</text>`);
    }
  }
  out.push(`<text x="24" y="${height - 20}" fill="${look.soft}" font-size="13">${NOTE[lang]}</text></svg>`);
  return `${out.join('\n')}\n`;
}

/** The same table as text, for readers who do not see the picture. */
export function table(lang: 0 | 1): string {
  const head = `| | ${COLUMNS.map((c) => c[lang]).join(' | ')} |\n|---|${COLUMNS.map(() => '---').join('|')}|`;
  return `${head}\n${ROWS.map(([title, marks]) => `| ${title[lang]} | ${marks.map((m) => WORDS[m][lang]).join(' | ')} |`).join('\n')}`;
}

if (import.meta.main) {
  for (const [lang, code] of [[0, 'tr'], [1, 'en']] as const) {
    for (const look of ['dark', 'light'] as const) writeFileSync(`docs/images/compare.${code}.${look}.svg`, picture(lang, look));
    console.log(table(lang), '\n');
  }
}
