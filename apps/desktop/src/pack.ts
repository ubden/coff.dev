import type { OwnLibrary, Project } from '@coff/project';

// The browser has little room for the projects that a person had open. A library that several of them use is written there once.

/** Stands in the place of a library: the one with this number in the project with that number. */
interface Same {
  same: [project: number, library: number];
}
type Kept<T> = Omit<T, 'project'> & { project: Omit<Project, 'libraries'> & { libraries?: (OwnLibrary | Same)[] } };

const alike = (a: OwnLibrary, b: OwnLibrary): boolean => a === b || (a.name === b.name && a.language === b.language && a.files.length === b.files.length && a.files.every((f, i) => f.name === b.files[i]!.name && f.text === b.files[i]!.text));

export function packed<T extends { project: Project }>(list: readonly T[]): Kept<T>[] {
  const seen: { library: OwnLibrary; at: Same['same'] }[] = [];
  return list.map((entry, i) => {
    const { libraries } = entry.project;
    if (!libraries) return entry;
    return { ...entry, project: { ...entry.project, libraries: libraries.map((library, j) => {
      const before = seen.find((s) => alike(s.library, library));
      if (before) return { same: before.at };
      seen.push({ library, at: [i, j] });
      return library;
    }) } };
  });
}

export function unpacked<T extends { project: Project }>(list: T[]): T[] {
  if (!Array.isArray(list)) return [];
  return list.map((entry) => {
    const libraries = entry?.project?.libraries as (OwnLibrary | Same)[] | undefined;
    if (!Array.isArray(libraries) || !libraries.some((l) => 'same' in l)) return entry;
    const found = libraries.flatMap((l): OwnLibrary[] => {
      if (!('same' in l)) return [l];
      const there = list[l.same[0]]?.project.libraries?.[l.same[1]];
      return there && !('same' in there) ? [there] : [];
    });
    return { ...entry, project: { ...entry.project, libraries: found } };
  });
}
