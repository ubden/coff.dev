// The two things that every page can do with a script: change its look, and find a part, a board or an error.
(() => {
  const look = document.getElementById('look');
  look.addEventListener('click', () => {
    const root = document.documentElement;
    const light = root.dataset.look !== 'light';
    if (light) root.dataset.look = 'light';
    else delete root.dataset.look;
    try {
      localStorage.setItem('coff.look', JSON.stringify(light ? 'light' : 'dark'));
    } catch {
      // Without storage the choice holds for this page only.
    }
  });

  const form = document.querySelector('form.search');
  if (!form) return;
  // The page for wrong addresses is one file for both languages. A Turkish address gets the Turkish half first, and Turkish answers.
  const turkish = document.querySelector('main.lost > [lang="tr"]');
  if (turkish && /\/tr\//.test(location.pathname)) {
    document.documentElement.lang = 'tr';
    turkish.parentElement.prepend(turkish);
    turkish.querySelector('.lead').after(form);
    form.dataset.list = form.dataset.list.replace(/parts\/list\.json$/, 'tr/$&');
    form.dataset.root += 'tr/';
    form.querySelector('label').textContent = 'Parça, kart ya da hata ara';
    Object.assign(form.querySelector('#count').dataset, { none: 'Bulunamadı. Daha kısa yaz ya da aşağıdaki listeye bak.', one: 'sonuç', some: 'sonuç' });
  }
  form.hidden = false;
  const field = document.getElementById('q');
  const found = document.getElementById('found');
  const count = document.getElementById('count');
  const rest = document.getElementById('rest');
  const fold = (s) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ı', 'i');
  // "BME 280", "bme-280" and "BME280" are the same thing to somebody who looks for it.
  const tight = (s) => s.replace(/[^\p{L}\p{N}]+/gu, '');

  let list;
  const load = () =>
    (list ??= fetch(form.dataset.list)
      .then((r) => r.json())
      .then((rows) => rows.map(([path, name, shelf, more]) => ({ path, name, shelf, label: fold(name), words: fold(name).split(/[^\p{L}\p{N}.]+/u), all: `${fold(name)} ${more} ${fold(shelf)}`, tight: tight(fold(name)), model: path.split('/').slice(-3, -1).map(tight), more })))
      .catch(() => ((list = undefined), [])));

  /** How well an entry answers. 0: not at all, 100 and more: this is the thing itself. */
  const rate = (e, q, parts) => {
    const close = tight(q);
    // The folder of a part is its model: "irlz44n" and "infineon irlz44n" leave no doubt.
    if (e.tight === close || e.model[1] === close || e.model.join('') === close) return 200;
    if (q.length > 8 && e.more.split('\n').some((m) => m.length > 7 && q.includes(m))) return 150;
    const hits = parts.filter((p) => e.all.includes(p)).length;
    // Somebody who pastes a whole message has numbers in it that no list knows.
    if (hits < parts.length && !(parts.length > 3 && hits / parts.length >= 0.6) && !(close.length > 3 && e.tight.includes(close))) return 0;
    let points = 10 * (hits / parts.length);
    for (const p of parts) points += e.words.includes(p) ? 30 : e.words.some((w) => w.startsWith(p)) ? 18 : e.label.includes(p) ? 9 : ` ${e.more}`.includes(` ${p}`) ? 6 : 0;
    if (e.words[0] === parts[0]) points += 8;
    if (e.tight.startsWith(close)) points += 12;
    // Of two that fit alike the plainer name comes first.
    return points / parts.length - e.label.length / 50;
  };
  const search = async (text) => {
    const q = fold(text).trim();
    const parts = q.split(/\s+/).filter(Boolean);
    if (!parts.length) return [];
    const rows = await load();
    return rows.map((e) => ({ e, points: rate(e, q, parts) })).filter((r) => r.points > 0).sort((a, b) => b.points - a.points);
  };
  const address = (e) => form.dataset.root + e.path;

  let best = [];
  const show = async () => {
    const text = field.value;
    const hits = await search(text);
    // An answer that comes late must not replace a newer one.
    if (field.value !== text) return hits;
    best = hits;
    const asked = !!text.trim();
    if (rest) rest.hidden = asked;
    count.textContent = !asked ? '' : hits.length ? `${hits.length} ${hits.length > 1 ? count.dataset.some : count.dataset.one}` : count.dataset.none;
    if (rest && !hits.length) rest.hidden = false;
    found.replaceChildren(
      ...hits.slice(0, 30).map(({ e }) => {
        const row = document.createElement('li');
        const link = row.appendChild(Object.assign(document.createElement('a'), { href: address(e), textContent: e.name }));
        link.after(' ', Object.assign(document.createElement('span'), { className: 'soft', textContent: e.shelf }));
        return row;
      }),
    );
    return hits;
  };

  field.addEventListener('focus', load, { once: true });
  field.addEventListener('input', show);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    await show();
    if (best.length) location.href = address(best[0].e);
  });
  field.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && found.firstChild) (e.preventDefault(), found.querySelector('a').focus());
    if (e.key === 'Escape') ((field.value = ''), show());
  });
  found.addEventListener('keydown', (e) => {
    const row = document.activeElement.closest('li');
    if (e.key === 'ArrowDown' && row?.nextSibling) (e.preventDefault(), row.nextSibling.querySelector('a').focus());
    if (e.key === 'ArrowUp') (e.preventDefault(), (row?.previousSibling?.querySelector('a') ?? field).focus());
  });

  // "parts/?q=irlz44n" from a search engine or a bookmark: straight to the page when there is no doubt which one is meant.
  const asked = new URLSearchParams(location.search).get('q');
  // A wrong address often still says what was wanted. One with a broken "%" in it cannot be read and stays as it is.
  let path = location.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {}
  const wrong = !asked && document.querySelector('main.lost') && path.split('/').filter((s) => s && !/^(tr|parts|kind|brand|examples|faults|coff\.dev|index\.html)$/.test(s)).at(-1);
  if (!asked && !wrong) return;
  field.value = asked || wrong.replace(/[-_]+/g, ' ').replace(/\.html?$/, '');
  show().then((hits) => {
    if (asked && hits.length && (hits.length === 1 || (hits[0].points >= 100 && !(hits[1].points >= 100)))) location.replace(address(hits[0].e));
  });
})();
