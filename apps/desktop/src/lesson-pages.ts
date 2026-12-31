import { CHOICES, FACETS, SORTS, type Facet, type Sort, type Wanted } from './find-lessons.ts';

/** How many examples a page can show. */
export const PER = [12, 24, 48] as const;
const USUAL = 24;

/** What the list shows. All of it stands in the address, so that a link and the way back lead to the same list. */
export interface View extends Wanted {
  sort: Sort;
  per: number;
  /** From 1 on. */
  page: number;
}

export const EMPTY: View = { query: '', sort: 'order', per: USUAL, page: 1 };

/** A choice that is not there, from an old or a mistyped link, is left out. */
export function readView(search: string): View {
  const all = new URLSearchParams(search);
  const view: View = { ...EMPTY, query: all.get('q') ?? '' };
  for (const f of FACETS) {
    const value = all.get(f);
    if (value && ((CHOICES[f] as readonly string[] | null)?.includes(value) ?? /^[a-z0-9-]+\/[a-z0-9.-]+$/.test(value))) view[f] = value;
  }
  const sort = SORTS.find((s) => s === all.get('sort'));
  if (sort) view.sort = sort;
  const [per, page] = [Number(all.get('per')), Number(all.get('page'))];
  if (PER.some((p) => p === per)) view.per = per;
  if (Number.isInteger(page) && page > 1) view.page = page;
  return view;
}

/** What follows the "?" in the address. Only what is not as usual is in it. */
export function writeView(view: View): string {
  const all: [string, string | number][] = FACETS.flatMap((f) => (view[f] === undefined ? [] : [[f, view[f]] as [string, string]]));
  // Half of a letter pair cannot stand in an address.
  const query = view.query.trim().replace(/[\ud800-\udfff]/gu, '');
  if (query) all.push(['q', query]);
  for (const k of ['sort', 'per', 'page'] as const) if (view[k] !== EMPTY[k]) all.push([k, view[k]]);
  return all.map(([k, v]) => `${k}=${encodeURIComponent(v).replaceAll('%2F', '/').replaceAll('%20', '+')}`).join('&');
}

/** The same list with one filter set to something else, or without it. It starts at its first page again. */
export function withPick(view: View, facet: Facet, value: string | undefined): View {
  const { [facet]: _, ...rest } = view;
  return { ...rest, ...(value !== undefined && { [facet]: value }), page: 1 };
}

export const isFiltered = (view: View): boolean => !!view.query.trim() || FACETS.some((f) => view[f] !== undefined);

/** Another number for each page: the first example that was to be seen stays in view. */
export const withPer = (view: View, per: number): View => ({ ...view, per, page: Math.floor(((view.page - 1) * view.per) / per) + 1 });

export const pagesOf = (count: number, per: number): number => Math.max(1, Math.ceil(count / per));

/** The numbers to click on, `null` where some are left out. From eight pages on there are always seven, so that the buttons stay where they are. */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  const from = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
  if (pages <= 7) return from(1, pages);
  if (page <= 4) return [...from(1, 5), null, pages];
  if (page >= pages - 3) return [1, null, ...from(pages - 4, pages)];
  return [1, null, ...from(page - 1, page + 1), null, pages];
}
