import type { Item } from '@coff/catalog';
import { CIRCUIT_FILE, plain, toFolder } from './folder.ts';
import type { Check } from './lesson.ts';
import type { Project } from './project.ts';

export const WORKFLOW = `# Checks the circuit and runs its program after every change, without a board.
name: circuit
on: [push, pull_request]
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: ubden/coff.dev@main
`;

/** A test of the circuit: what somebody writes into a *.check.json file. */
export interface NamedChecks {
  name: string;
  checks: readonly Check[];
}

/**
 * The files of a folder for git: the folder of the project, which opens again as it is, tests and the workflow that runs them.
 * `itemOf` finds the items.
 */
export function testFolder(project: Project, itemOf: (id: string) => Item | undefined, tests: readonly NamedChecks[] = []): Map<string, string> {
  const files = toFolder(project, itemOf);
  const all = tests.length ? tests : [{ name: '', checks: [{ run: 1 }] }];
  const taken = new Set<string>();
  all.forEach(({ name, checks }, i) => {
    let file = 'circuit';
    if (i || taken.has(file)) file = plain(name).toLowerCase() || 'test';
    for (let n = 2; taken.has(file); n++) file = `${file.replace(/-\d+$/, '')}-${n}`;
    taken.add(file);
    files.set(`${file}.check.json`, `${JSON.stringify({ circuit: CIRCUIT_FILE, check: checks }, null, 2)}\n`);
  });
  files.set('.github/workflows/circuit.yml', WORKFLOW);
  return files;
}
