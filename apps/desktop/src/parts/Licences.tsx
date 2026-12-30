import { licences, texts } from 'virtual:licences';

/** The packages of others in this program. Their texts are long, so they only come when somebody opens the page. */
export default function Licences() {
  return (
    <div className="licences">
      {licences.map((l) => (
        <details key={`${l.name} ${l.version}`}>
          <summary>
            <strong>{l.name}</strong> <span>{l.version}</span> <code>{l.licence}</code>
          </summary>
          <a href={l.url} target="_blank" rel="noreferrer">
            {l.url}
          </a>
          {l.texts.map((t) => (
            <pre key={t}>{texts[t]}</pre>
          ))}
        </details>
      ))}
    </div>
  );
}
