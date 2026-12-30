import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { linked, usualText, type Metadata } from '../crates.ts';

const crate = (id: string, kind = 'lib') => ({ id, name: id, version: '1.0.0', license: 'MIT', authors: [], manifest_path: '', targets: [{ kind: [kind] }] });
const needs = (id: string, ...deps: [string, (string | null)[]][]) => ({ id, deps: deps.map(([pkg, kinds]) => ({ pkg, dep_kinds: kinds.map((kind) => ({ kind })) })) });

describe('the Rust packages in the program', () => {
  it('are those that get linked, not those that only help to build', () => {
    const metadata: Metadata = {
      packages: [crate('coff'), crate('window'), crate('port'), crate('both'), crate('macro', 'proc-macro'), crate('syntax'), crate('icons'), crate('test-help'), crate('other-system')],
      resolve: {
        root: 'coff',
        nodes: [needs('coff', ['window', [null]], ['port', [null]], ['icons', ['build']], ['test-help', ['dev']], ['macro', [null]]), needs('window', ['both', ['build', null]], ['port', [null]]), needs('port', ['window', [null]]), needs('macro', ['syntax', [null]]), needs('icons', ['syntax', [null]]), needs('both')],
      },
    };
    expect(linked(metadata).map((c) => c.name)).toEqual(['both', 'port', 'window']);
  });

  it('get the usual text where the package forgot it', () => {
    const [apache, mit] = ['LICENSE-APACHE', 'LICENSE-MIT'].map((f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8')) as [string, string];
    const text = usualText('Apache-2.0 OR MIT', ['Ada <ada@example.com>', 'Grace'], apache, mit)!;
    expect(text).toContain('Copyright (c) Ada, Grace\n');
    expect(text).not.toContain('example.com');
    expect(text).toContain('Permission is hereby granted');
    expect(usualText('Apache-2.0', [], apache, mit)).toBe(apache);
    expect(usualText('MPL-2.0', [], apache, mit)).toBeUndefined();
  });
});
