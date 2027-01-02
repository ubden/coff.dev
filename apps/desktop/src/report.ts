import type { ProgramFile, Project } from '@coff/project';

/** What went wrong inside of the page since it was opened, the last of it. Goes nowhere by itself. */
const troubles: string[] = [];

export function noteTrouble(reason: unknown): void {
  const text = reason instanceof Error ? `${reason.name}: ${reason.message}\n${(reason.stack ?? '').split('\n').filter((l) => /^\s*at |@/.test(l)).slice(0, 4).join('\n')}` : String(reason);
  troubles.push(text.trim().slice(0, 700));
  if (troubles.length > 3) troubles.shift();
}

export const troublesSoFar = (): string => troubles.join('\n\n');

const SECRET = /pass|psk|pwd|secret|token|api_?key|parola|sifre|şifre/i;
const TEXT = String.raw`"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'`;

/** Stars in place of what looks like a password: a text that is given to such a name, the second one a network is joined with, and the name in front of an address. */
export const hideSecrets = (code: string): string =>
  code
    .replace(new RegExp(String.raw`([\p{L}_][\p{L}\d_]*)(["']?\s*(?:\[\s*\d*\s*\])?\s*(?:=|:)\s*)(${TEXT})`, 'gu'), (all, name: string, between: string) => (SECRET.test(name) ? `${name}${between}"***"` : all))
    .replace(new RegExp(String.raw`(#define\s+)(\S+)(\s+)(${TEXT})`, 'gu'), (all, define: string, name: string, between: string) => (SECRET.test(name) ? `${define}${name}${between}"***"` : all))
    .replace(new RegExp(String.raw`(\.(?:begin|connect|softAP|addAP|config)\s*\(\s*(?:[\p{L}\d_.]+|${TEXT})\s*,\s*)(${TEXT})`, 'gu'), '$1"***"')
    // mqtt://name:password@broker
    .replace(/(\b[a-z][a-z\d+.-]*:\/\/)[^\s"'/@]+@/gi, '$1***@');

/** Passwords often stand in a file of their own, such as secrets.h. */
const hidden = <T extends { files?: ProgramFile[] }>(of: T): T => (of.files ? { ...of, files: of.files.map((f) => ({ ...f, text: hideSecrets(f.text) })) } : of);
export const forReport = (project: Project): Project => ({
  ...project,
  items: project.items.map((i) => hidden(i.code === undefined ? i : { ...i, code: hideSecrets(i.code) })),
  ...(project.libraries && { libraries: project.libraries.map(hidden) }),
});

/** A new report on GitHub with the version, the system and the last troubles written in. The person sees all of it before it is sent. */
export function reportAddress(version: string, system: string): string {
  const log = troublesSoFar();
  return `https://github.com/ubden/coff.dev/issues/new?${new URLSearchParams({ template: '1-problem.yml', version: `${version}, ${system}`, ...(log && { log }) }).toString()}`;
}

/** Windows, Edge 130: enough to find a mistake, and nothing that tells one person from another. */
export function systemOf(agent: string, os?: string): string {
  const system = os ?? /Windows|Android|iPhone|iPad|Mac OS X|CrOS|Linux/.exec(agent)?.[0].replace('Mac OS X', 'macOS') ?? '?';
  const browser = /(Edg|OPR|Firefox|Chrome|Version)\/(\d+)/;
  const found = /(Edg|OPR|Firefox)\/(\d+)/.exec(agent) ?? browser.exec(agent);
  const name = found && ({ Edg: 'Edge', OPR: 'Opera', Version: 'Safari' }[found[1]!] ?? found[1]!);
  return os ? system : `${system}, ${name ? `${name} ${found![2]}` : '?'}`;
}
