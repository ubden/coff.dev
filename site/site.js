(() => {
  const { words, faults, pins, source, demo, live } = JSON.parse(document.getElementById('data').textContent);

  // The mistake in the first picture.
  const desk = document.getElementById('desk');
  const box = document.getElementById('finding');
  const fix = document.getElementById('fix');
  let fault = Object.keys(faults)[0];
  let right = false;
  const show = () => {
    for (const g of desk.querySelectorAll('.state')) g.classList.toggle('on', g.dataset.on === `${fault}-${right ? 'right' : 'wrong'}`);
    box.classList.toggle('ok', right);
    box.querySelector('strong').textContent = right ? words.fine : faults[fault].title;
    box.querySelector('p').textContent = right ? words.fineText : faults[fault].text;
    fix.textContent = right ? words.again : words.fix;
  };
  for (const r of document.querySelectorAll('input[name=fault]')) {
    // A browser that comes back to the page remembers which one was picked.
    if (r.checked) fault = r.value;
    r.addEventListener('change', () => ((fault = r.value), (right = false), show()));
  }
  fix.addEventListener('click', () => ((right = !right), show()));
  show();

  // The example that runs. It is loaded only when somebody starts it.
  const stage = document.getElementById('stage');
  const poster = document.getElementById('poster');
  const start = document.getElementById('start');
  const picks = [...document.querySelectorAll('[data-live]')];
  let frame = null;
  let lesson = picks[0].dataset.live;
  const run = () => {
    // The first address says the language. After that only the part behind the "#" changes, and nothing is loaded again.
    const address = new URL(frame ? demo.split('?')[0] : demo, location.href);
    frame ??= stage.appendChild(Object.assign(document.createElement('iframe'), { allow: 'autoplay' }));
    frame.title = picks.find((b) => b.dataset.live === lesson).textContent;
    address.hash = `/live/${lesson}`;
    frame.contentWindow.location.replace(address);
    start.hidden = true;
  };
  for (const b of picks)
    b.addEventListener('click', () => {
      lesson = b.dataset.live;
      for (const other of picks) other.setAttribute('aria-pressed', other === b);
      document.getElementById('hint').textContent = live[lesson];
      start.href = `${demo}#/live/${lesson}`;
      if (frame) run();
      else poster.src = `${poster.dataset.from}live-${lesson}.webp`;
    });
  start.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    run();
  });

  // The board that explains itself.
  const card = document.getElementById('pin');
  const ring = document.getElementById('ring');
  const say = (name, text, into, kind) => {
    const e = document.createElement(name);
    e.textContent = text;
    if (kind) e.className = kind;
    return into.appendChild(e);
  };
  const tell = (id) => {
    const p = pins[id];
    ring.setAttribute('cx', p.x);
    ring.setAttribute('cy', p.y);
    card.replaceChildren();
    say('strong', id, card);
    say('p', p.kind, card);
    if (p.can) say('p', p.can, card, 'soft');
    if (p.note) say('p', p.note, card, 'note');
    if (!p.limits.length) return;
    const list = say('dl', '', card);
    for (const [name, value, where] of p.limits) {
      say('dt', name, list);
      say('span', where, say('dd', value, list));
    }
    say('p', source, card, 'soft small');
  };
  const over = (e) => {
    const spot = e.target.closest?.('[data-pin]');
    if (spot) tell(spot.dataset.pin);
  };
  for (const kind of ['pointerover', 'click']) document.getElementById('board').addEventListener(kind, over);
  tell('GPIO25');
})();
