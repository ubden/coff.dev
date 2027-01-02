import { highlight, kindOf, languageOf, mainOf, namesOf, type Items, type Piece, type Project } from '@coff/project';

type Say = (tr: string, en: string) => string;

/** The programs of the boards in their colours. Only the button that copies them needs a script. */
export function pagePrograms(project: Project, items: Items, lang: 'tr' | 'en', esc: (s: string) => string): string {
  const t: Say = (tr, en) => (lang === 'tr' ? tr : en);
  const names = namesOf(project, items, lang);
  const boards = project.items.filter((p) => p.code?.trim() && items.get(p.item)?.kind === 'board');
  if (!boards.length) return '';
  type Written = boolean | 'assembly' | 'compiled';
  // A compiled program is a long row of numbers, so it gets no colors.
  const inks = (code: string, written: Written) => (written === 'compiled' ? [[code] as Piece] : highlight(code, written)).map(([words, ink]) => (ink ? `<i class="${ink}">${esc(words)}</i>` : esc(words))).join('');
  const one = (name: string, code: string, written: Written) =>
    `<div class="file"><h3>${esc(name)}</h3><button type="button" data-copy hidden aria-label="${esc(t(`${name} dosyasını kopyala`, `Copy ${name}`))}">${t('Kopyala', 'Copy')}</button><pre tabindex="0" aria-label="${esc(name)}"><code>${inks(code.replace(/\r\n?/g, '\n'), written)}</code></pre></div>`;
  const list = boards.map((p, i) => {
    const language = languageOf(items.get(p.item), p.language);
    const written = language === 'python' || (language !== 'arduino' && language);
    const files = [one(mainOf(language), p.code!, written), ...(p.files ?? []).map((f) => one(f.name, f.text, /\.py$/i.test(f.name) || (kindOf(f.name) === 'assembly' && 'assembly')))];
    return `<details${i ? '' : ' open'}><summary>${esc(names.get(p.uid) ?? p.item)}</summary>${files.join('')}</details>`;
  });
  return `<section class="programs" aria-label="${t('Programlar', 'Programs')}"><h2>${boards.length > 1 ? t('Programlar', 'Programs') : t('Program', 'Program')}</h2>${list.join('')}</section>`;
}

export const CODE_STYLE = `
:root{--ink-note:#63777f;--ink-text:#2f6b1f;--ink-number:#8a4b00;--ink-word:#00539c;--ink-type:#00665b;--ink-command:#6a4c00;--ink-fixed:#6b35ad;--ink-head:#7a5808}
:root[data-look=dark]{--ink-note:#8397a0;--ink-text:#a8d08d;--ink-number:#e6b673;--ink-word:#7cc4ff;--ink-type:#6fd3c5;--ink-command:#e8d38a;--ink-fixed:#c9a9f2;--ink-head:#d9ae49}
.programs{min-height:0;max-height:44vh;overflow:auto;padding:14px 20px 18px;background:var(--panel);border-top:1px solid var(--edge)}
.programs h2{margin:0 0 6px}
.programs summary{margin-top:8px}
.file{position:relative;margin-top:8px}
.file h3{margin:0 0 4px;font:500 13px/1.4 "JetBrains Mono",ui-monospace,Consolas,monospace;color:var(--soft)}
.file button{position:absolute;right:0;top:-6px;padding:4px 12px;border:1px solid var(--edge);border-radius:8px;font-size:13.5px}
pre{margin:0;padding:12px 14px;border-radius:10px;background:var(--card);overflow:auto;tab-size:2;font:400 13px/1.6 "JetBrains Mono",ui-monospace,Consolas,monospace}
pre i{font-style:normal}
${['note', 'text', 'number', 'word', 'type', 'command', 'fixed', 'head'].map((ink) => `.${ink}{color:var(--ink-${ink})}`).join('')}
.own{font-weight:600}
@media (max-width:760px){.programs{max-height:none}}
@media print{.programs{order:1;max-height:none;padding:26px 0 0;border:0;background:none}.programs details::details-content{content-visibility:visible;block-size:auto}.programs pre{white-space:pre-wrap;background:none;padding:0}.file button{display:none}:root[data-look]{--ink-note:#63777f;--ink-text:#2f6b1f;--ink-number:#8a4b00;--ink-word:#00539c;--ink-type:#00665b;--ink-command:#6a4c00;--ink-fixed:#6b35ad;--ink-head:#7a5808}}
`;

/** Part of the program of a saved page. */
export const CODE_SCRIPT = `
  for (const b of document.querySelectorAll('[data-copy]')) {
    b.hidden = false;
    b.addEventListener('click', async () => {
      const code = b.parentElement.querySelector('pre'), before = b.textContent;
      let done = true;
      try { await navigator.clipboard.writeText(code.textContent); } catch {
        // A page on a disk may not write there in every browser. The older way is asked then, and the words stay marked.
        getSelection().selectAllChildren(code);
        done = document.execCommand('copy');
      }
      if (!done) return;
      b.textContent = words.copied;
      setTimeout(() => (b.textContent = before), 1600);
    });
  }
`;
