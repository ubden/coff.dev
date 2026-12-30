/** Numbers out of what a program prints, line by line. */
export interface Plot {
  /** Name of each curve; a number where the program gives none. */
  names: string[];
  /** A value for each curve, one row for each printed line with numbers. */
  rows: (number | undefined)[][];
}

/** More curves than this nobody can tell apart. */
export const CURVES = 6;

const NUMBER = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?`;
/** `name:12`, `name = 12` or `name: 12 cm`. */
const NAMED = new RegExp(String.raw`([\p{L}_][\p{L}\p{N}_ ./%°-]*?)\s*[:=]\s*(${NUMBER})(?![\p{L}\p{N}_]*[:=])(?:\s*[\p{L}°%/]{1,4}(?=[\s,;]|$)(?!\s*[:=]))?`, 'giu');
/** Numbers one after the other, parted by commas, blanks or tabs. A unit may follow. */
const PLAIN = new RegExp(String.raw`^\s*${NUMBER}(?:\s*[,;\t ]\s*${NUMBER})*\s*[\p{L}°%/]{0,6}\s*$`, 'iu');

function readLine(line: string): [string, number][] {
  const named = [...line.matchAll(NAMED)].map(([, name, value]): [string, number] => [name!.trim(), Number(value)]);
  if (named.length) return named;
  return PLAIN.test(line) ? [...line.matchAll(new RegExp(NUMBER, 'gi'))].map(([value], i) => [String(i + 1), Number(value)]) : [];
}

/** The last `most` lines with numbers. The line that is still being printed does not count. */
export function readPlot(text: string, most: number): Plot {
  const plot: Plot = { names: [], rows: [] };
  const found: [string, number][][] = [];
  let end = text.lastIndexOf('\n');
  // From the end, because a long text is mostly older than what fits.
  while (end >= 0 && found.length < most) {
    const start = text.lastIndexOf('\n', end - 1);
    const values = readLine(text.slice(start + 1, end));
    if (values.length) found.push(values);
    end = end > 0 ? start : -1;
  }
  for (const values of found.reverse()) {
    const row: (number | undefined)[] = [];
    for (const [name, value] of values) {
      let i = plot.names.indexOf(name);
      if (i < 0 && plot.names.length < CURVES) i = plot.names.push(name) - 1;
      if (i >= 0 && Number.isFinite(value)) row[i] = value;
    }
    plot.rows.push(row);
  }
  return plot;
}
