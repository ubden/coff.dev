import type { Item } from '@coff/catalog';
import { CIRCUIT_FILE, toFolder } from './folder.ts';
import type { Check } from './lesson.ts';
import { writeProject, type Placed, type Project } from './project.ts';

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
 * The files of a folder for git: the circuit, each program in a file of its own, tests and the workflow that runs them.
 * `itemOf` finds the items, `runs` says which boards take a program and `speaks` which of them take MicroPython.
 */
export function testFolder(project: Project, itemOf: (id: string) => Item | undefined, { runs, languageOf }: { runs: (item: Item) => boolean; languageOf: (item: Item, language: Placed['language']) => string }, tests: readonly NamedChecks[] = []): Map<string, string> {
  // A program of several files, or with libraries or chips of its own, gets a folder for each.
  const whole = project.libraries?.length || project.chips || project.items.some((p) => p.files?.length);
  const files = whole ? toFolder(project) : new Map<string, string>();
  const programs: Record<string, string> = {};
  const items = project.items.map((p) => {
    const { code, language, ...rest } = p;
    const item = itemOf(p.item);
    if (whole || !code?.trim() || !item || !runs(item)) return p;
    const file = `${p.uid}.${languageOf(item, language) === 'python' ? 'py' : 'ino'}`;
    programs[p.uid] = file;
    files.set(file, code.endsWith('\n') ? code : `${code}\n`);
    return rest;
  });
  if (!whole) files.set(CIRCUIT_FILE, writeProject({ ...project, items }));
  const all = tests.length ? tests : [{ name: '', checks: [{ run: 1 }] }];
  const taken = new Set<string>();
  all.forEach(({ name, checks }, i) => {
    let file = 'circuit';
    if (i || taken.has(file)) file = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'test';
    for (let n = 2; taken.has(file); n++) file = `${file.replace(/-\d+$/, '')}-${n}`;
    taken.add(file);
    files.set(`${file}.check.json`, `${JSON.stringify({ circuit: CIRCUIT_FILE, ...(Object.keys(programs).length && { program: programs }), check: checks }, null, 2)}\n`);
  });
  files.set('.github/workflows/circuit.yml', WORKFLOW);
  return files;
}
