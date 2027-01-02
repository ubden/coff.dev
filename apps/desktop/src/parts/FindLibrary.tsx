import { headsOf, searchListed, type ListedLibrary, type OwnLibrary } from '@coff/project';
import { useEffect, useMemo, useRef, useState } from 'react';
import { comesWith, fetchLibrary, fetchList, keptList, ShopError, type KeptList, type ListKind } from '../library-shop.ts';
import { useApp, useText } from '../store.ts';
import { SHOP, SHOP_WHY } from '../texts-library.ts';
import { Button } from './Button.tsx';

/** So many fit on the screen. With more words the right one comes up. */
const MOST = 20;

interface Props {
  /** What stands in the search of the window. */
  query: string;
  kind: ListKind;
  here: readonly OwnLibrary[];
  onGot: (libraries: readonly OwnLibrary[], lost: readonly string[]) => void;
}

/** The public list of libraries: nothing is fetched before a person presses. */
export function FindLibrary({ query, kind, here, onGot }: Props) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const [list, setList] = useState<KeptList>();
  const [busy, setBusy] = useState<{ name?: string; share?: number }>();
  const [wrong, setWrong] = useState<ShopError['why']>();
  const [open, setOpen] = useState<string>();
  const [chosen, setChosen] = useState<string>();
  const stop = useRef<AbortController>(undefined);
  useEffect(() => {
    let gone = false;
    setList(undefined);
    void keptList(kind).then((l) => !gone && l && setList(l));
    return () => ((gone = true), stop.current?.abort());
  }, [kind]);

  const found = useMemo(() => (list ? searchListed(list.all, query) : []), [list, query]);
  const work = async (now: NonNullable<typeof busy>, go: (end: AbortSignal) => Promise<void>) => {
    const end = (stop.current = new AbortController());
    setWrong(undefined);
    setBusy(now);
    try {
      await go(end.signal);
    } catch (e) {
      if (!end.signal.aborted) setWrong(e instanceof ShopError ? e.why : 'broken');
    }
    if (stop.current === end) setBusy(undefined);
  };
  const look = () => void work({ share: 0 }, async (end) => {
    const fresh = await fetchList(kind, (share) => stop.current?.signal === end && setBusy({ share }), end);
    if (!end.aborted) setList(fresh);
  });
  const has = (name: string): boolean => here.some((l) => l.name.toLowerCase() === name.toLowerCase() || (kind === 'python' && headsOf(l).includes(name))) || comesWith(list?.all.find((l) => l.name.toLowerCase() === name.toLowerCase()) ?? { name }, kind);
  const get = (library: ListedLibrary) => void work({ name: library.name }, async (end) => {
    const version = library.versions.find((v) => v.version === chosen) ?? library.versions[0]!;
    const got = await fetchLibrary(kind, list!.all, library, version, has, end);
    if (!end.aborted) (setOpen(undefined), onGot(got.libraries, got.lost));
  });

  return (
    <section aria-label={text(SHOP.title)}>
      <div className="sheet-title">
        <h3>{text(SHOP.title)}</h3>
        {list && !busy && <Button label={text(SHOP.again)} onClick={look} />}
      </div>
      {!list && !busy && (
        <div className="library-first">
          <p className="quiet">{text(kind === 'python' ? SHOP.firstPython : SHOP.first)}</p>
          <Button icon="save" label={text(SHOP.fetch)} onClick={look} />
        </div>
      )}
      {busy && (
        <div className="library-coming" role="status">
          <span>{busy.name ? text(SHOP.getting).replace('{}', busy.name) : text(SHOP.coming)}</span>
          <progress max={1} {...(busy.share !== undefined && { value: busy.share })} aria-label={text(SHOP.coming)} />
          <Button label={text(SHOP.stop)} onClick={() => stop.current?.abort()} />
        </div>
      )}
      {wrong && <p className="library-no" role="alert">{text(SHOP_WHY[wrong])}</p>}
      {list && !query.trim() && <p className="quiet">{text(SHOP.type)}</p>}
      {list && query.trim() && !found.length && <p className="quiet">{text(SHOP.nothing)}</p>}
      <ul className="library-list">
        {found.slice(0, MOST).map((l) => {
          const ready = comesWith(l, kind);
          const now = l.versions.find((v) => v.version === chosen) ?? l.versions[0]!;
          const along = (now.needs ?? []).map(([n]) => n).filter((n) => !has(n));
          return (
            <li key={l.name}>
              <button type="button" className="library-row" aria-expanded={open === l.name} onClick={() => (setOpen(open === l.name ? undefined : l.name), setChosen(undefined))}>
                <b>{l.name}</b>
                {ready && <em>{text(SHOP.ready)}</em>}
                <code>{l.heads?.[0] ?? l.versions[0]!.version}</code>
                <span>{l.about}</span>
              </button>
              {open === l.name && (
                <div className="library-more">
                  {ready && <p>{text(SHOP.readyText)}</p>}
                  {l.author && <p>{text(SHOP.by).replace('{}', l.author)}</p>}
                  {l.licence && <p>{text(SHOP.licence).replace('{}', l.licence)}</p>}
                  {l.chips && <p>{text(SHOP.chips).replace('{}', l.chips.join(', '))}</p>}
                  {!ready && along.length > 0 && <p>{text(SHOP.needs).replace('{}', along.join(', '))}</p>}
                  {!ready && (
                    <div className="folder-ways">
                      <label className="library-version">
                        {text(SHOP.version)}
                        <select value={now.version} onChange={(e) => setChosen(e.target.value)}>
                          {l.versions.map((v) => <option key={v.version}>{v.version}</option>)}
                        </select>
                      </label>
                      <Button look="main" icon="plus" label={text(SHOP.add)} disabled={!!busy} onClick={() => get(l)} />
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {found.length > MOST && <p className="quiet">{text(SHOP.more).replace('{}', (found.length - MOST).toLocaleString(lang))}</p>}
      {list && <p className="quiet">{text(SHOP.from).replace('{}', list.all.length.toLocaleString(lang)).replace('{}', new Date(list.at).toLocaleDateString(lang))}</p>}
    </section>
  );
}
