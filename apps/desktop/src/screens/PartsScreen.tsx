import { brandOf, titleOf } from '@coff/catalog';
import { entries } from 'virtual:catalogue';
import { Icon } from '../parts/Icon.tsx';
import { CategoryRow, Instead, SearchField, useSearch } from '../parts/Shelf.tsx';
import { Thumb } from '../parts/Thumb.tsx';
import { Button } from '../parts/Button.tsx';
import { go, routeHash, useText } from '../store.ts';
import { COMPARE, T } from '../texts.ts';

export function PartsScreen() {
  const text = useText();
  const { query, setQuery, category, setCategory, found, instead, used } = useSearch();
  return (
    <div className="page wide">
      <header className="page-head">
        <h1>{text(T.parts)}</h1>
        <SearchField value={query} onChange={setQuery} label={text(T.searchParts)} autoFocus />
      </header>
      <Instead word={instead} />
      <CategoryRow used={used} value={category} onChange={setCategory} />
      <div className="list-head">
        <p className="quiet">{`${found.length} / ${entries.length}`}</p>
        {(category === null || category === 'board') && <Button label={text(COMPARE.all)} onClick={() => go({ screen: 'compare', ids: [] })} />}
      </div>
      <ul className="grid">
        {found.map((e) => (
          <li key={e.id}>
            <a className="tile" href={routeHash({ screen: 'item', id: e.id })}>
              <Thumb id={e.id} width={200} height={190} />
              {brandOf(e) && <span className="tile-brand">{brandOf(e)}</span>}
              <strong>{text(titleOf(e))}</strong>
              <span className="tile-text">{text(e.summary)}</span>
              <span className={`state ${e.state}`}>
                <Icon name={e.state === 'checked' ? 'good' : 'unknown'} size={15} />
                {text(e.state === 'checked' ? T.checked : T.draft)}
              </span>
            </a>
          </li>
        ))}
      </ul>
      {!found.length && <p className="quiet">{text(T.nothingFound)}</p>}
    </div>
  );
}
