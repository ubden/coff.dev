import { writeProject } from '@coff/project';
import manifest from '../../package.json';
import { fileName } from '../files.ts';
import { forReport, reportAddress, systemOf } from '../report.ts';
import { handOver } from '../save.ts';
import type { About } from '../shell.ts';
import { app, useText } from '../store.ts';
import { REPORT } from '../texts-report.ts';
import { Button } from './Button.tsx';

/** How to tell us that something is wrong, with what we need to see it ourselves. */
export function Report({ about }: { about: About | undefined }) {
  const text = useText();
  const project = app().history.now;
  const save = () => {
    const name = fileName(project.name || 'coff');
    handOver(new Blob([writeProject(forReport(project))], { type: 'application/json' }), `${name}.coff`);
  };
  return (
    <section className="report">
      <h2>{text(REPORT.title)}</h2>
      <p>{text(REPORT.text)}</p>
      {project.items.length > 0 && <p>{text(REPORT.circuit)}</p>}
      <div className="actions">
        {project.items.length > 0 && (
          <Button icon="save" label={text(REPORT.save)} onClick={save} />
        )}
        <a className="button soft" href={reportAddress(about?.version ?? manifest.version, systemOf(navigator.userAgent, about?.os))} target="_blank" rel="noreferrer">
          {text(REPORT.open)}
        </a>
        <a className="button soft" href="mailto:support@ubden.com">
          support@ubden.com
        </a>
      </div>
    </section>
  );
}
