import type { Text } from '@coff/catalog';
import { build } from '@coff/sketch';
import type { Place } from '../code/types.ts';
import { moreOf, withFile } from '../program.ts';

/** Says what keeps a program from being built, with the other files of its board and its libraries. Undefined: nothing does, or nobody can tell. `source`: the text of the file that is open. */
export function troubleOn({ board, file, item, language, project }: Place): (source: string) => Text | undefined {
  return (source) => {
    const { code, more } = withFile({ code: board.code ?? source, more: moreOf(project, board) }, file, source);
    try {
      return build(code, item, language, more).problem?.text;
    } catch {
      return undefined;
    }
  };
}
