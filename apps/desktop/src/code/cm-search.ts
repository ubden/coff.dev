import { closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext, search, SearchQuery, setSearchQuery } from '@codemirror/search';
import type { Text } from '@coff/catalog';
import type { Extension } from '@codemirror/state';
import { EditorView, runScopeHandlers, type Panel, type ViewUpdate } from '@codemirror/view';
import { CODE } from '../texts-code.ts';
import { T } from '../texts.ts';
import { button, el, icon } from './cm-dom.ts';

/** Counting stops here. Nobody looks at more places than that. */
const MOST = 999;

function field(name: string, label: string): HTMLInputElement {
  const input = el('input');
  Object.assign(input, { name, placeholder: label, autocomplete: 'off', spellcheck: false });
  input.setAttribute('aria-label', label);
  return input;
}

/** One line for searching and one for replacing. */
function panel(view: EditorView, text: (t: Text) => string): Panel {
  const query = getSearchQuery(view.state);
  const find = field('search', text(CODE.find));
  find.setAttribute('main-field', 'true');
  find.value = query.search;
  const by = field('replace', text(CODE.replace));
  by.value = query.replace;
  const count = el('span', 'cm-count');
  count.setAttribute('role', 'status');
  const exact = button('cm-exact', 'Aa', () => {
    exact.setAttribute('aria-pressed', String(exact.getAttribute('aria-pressed') !== 'true'));
    send();
  }, text(CODE.exact));
  exact.setAttribute('aria-pressed', String(query.caseSensitive));
  const send = () => {
    const next = new SearchQuery({ search: find.value, replace: by.value, caseSensitive: exact.getAttribute('aria-pressed') === 'true', literal: true });
    if (!next.eq(getSearchQuery(view.state))) view.dispatch({ effects: setSearchQuery.of(next) });
    tell();
  };
  /** Shows the first place from the cursor on while the word is still being written. */
  const jump = () => {
    send();
    const query = getSearchQuery(view.state);
    if (!query.valid) return;
    const { doc, selection } = view.state;
    let m = query.getCursor(doc, selection.main.from).next();
    if (m.done) m = query.getCursor(doc).next();
    if (!m.done) view.dispatch({ selection: { anchor: m.value.from, head: m.value.to }, effects: EditorView.scrollIntoView(m.value.from, { y: 'nearest', yMargin: 40 }) });
  };
  /** "2 / 7": the marked place among all of them. */
  const tell = () => {
    const query = getSearchQuery(view.state);
    let [all, now] = [0, 0];
    if (query.valid) {
      const { from, to } = view.state.selection.main;
      const cursor = query.getCursor(view.state.doc);
      for (let m = cursor.next(); !m.done && all < MOST; m = cursor.next()) {
        all++;
        if (m.value.from === from && m.value.to === to) now = all;
      }
    }
    count.textContent = !query.valid ? '' : all ? `${now || '–'} / ${all}` : text(CODE.nothing);
    count.classList.toggle('none', query.valid && !all);
  };
  const dom = el(
    'div',
    'cm-find',
    el('div', '', find, count, exact, button('', icon('up'), () => findPrevious(view), `${text(CODE.previous)} (Shift+Enter)`), button('', icon('down'), () => findNext(view), `${text(CODE.next)} (Enter)`), button('', icon('close'), () => closeSearchPanel(view), text(T.close))),
    ...(view.state.readOnly ? [] : [el('div', '', by, button('cm-words', text(CODE.one), () => replaceNext(view)), button('cm-words', text(CODE.all), () => replaceAll(view)))]),
  );
  find.addEventListener('input', jump);
  by.addEventListener('input', send);
  dom.addEventListener('keydown', (e) => {
    if (runScopeHandlers(view, e, 'search-panel')) return e.preventDefault();
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    if (e.target === by) replaceNext(view);
    else (e.shiftKey ? findPrevious : findNext)(view);
  });
  return {
    dom,
    top: true,
    mount: () => (find.select(), tell()),
    update: (u: ViewUpdate) => {
      const q = getSearchQuery(u.state);
      // Opened again with other words marked in the program.
      if (q.search !== find.value && !getSearchQuery(u.startState).eq(q)) find.value = q.search;
      if (u.docChanged || u.selectionSet || !getSearchQuery(u.startState).eq(q)) tell();
    },
  };
}

export const searching = (text: (t: Text) => string): Extension => search({ top: true, literal: true, createPanel: (view) => panel(view, text) });
