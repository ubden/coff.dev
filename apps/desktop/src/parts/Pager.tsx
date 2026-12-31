import { pageNumbers } from '../lesson-pages.ts';
import { useApp, useText } from '../store.ts';
import { EX } from '../texts-examples.ts';

const PATH = { first: 'M12.5 6l-6 6 6 6M18.5 6l-6 6 6 6', previous: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', last: 'M5.5 6l6 6-6 6M11.5 6l6 6-6 6' } as const;

/** Real links, so that a page can also be opened in a tab of its own. */
export function Pager({ page, pages, to }: { page: number; pages: number; to: (page: number) => string }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  if (pages < 2) return null;
  const count = new Intl.NumberFormat(lang);
  const step = (name: keyof typeof PATH, target: number) => {
    const there = target >= 1 && target <= pages && target !== page;
    return (
      <a className={name} {...(there ? { href: to(target) } : { role: 'link', 'aria-disabled': true })} aria-label={text(EX[name])} title={text(EX[name])}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={PATH[name]} />
        </svg>
      </a>
    );
  };
  return (
    <nav className="pager" aria-label={text(EX.pages)}>
      {step('first', 1)}
      {step('previous', page - 1)}
      <ol>
        {pageNumbers(page, pages).map((n, i) => (
          <li key={n ?? `gap${i}`}>
            {n === null ? (
              <span aria-hidden="true">…</span>
            ) : (
              <a href={to(n)} aria-current={n === page ? 'page' : undefined} aria-label={text(EX.page).replace('{0}', count.format(n))}>
                {count.format(n)}
              </a>
            )}
          </li>
        ))}
      </ol>
      {step('next', page + 1)}
      {step('last', pages)}
    </nav>
  );
}
