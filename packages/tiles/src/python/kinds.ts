import type { Kind } from '../types.ts';
import { FIRST, LAST, PRINTS } from './kinds-language.ts';
import { MACHINE_KINDS, THINGS } from './kinds-machine.ts';
import { MICROBIT_KINDS } from './kinds-microbit.ts';
import { PI_KINDS, PI_SAYS } from './kinds-pi.ts';

/** The blocks that only Python has. They stand around the shared ones: what is special in front, what fits nearly everything behind. */
export const PYTHON_FIRST: readonly Kind[] = [...MICROBIT_KINDS, ...MACHINE_KINDS, ...PI_KINDS, ...FIRST];
export const PYTHON_PRINTS = PRINTS;
export const PYTHON_LAST: readonly Kind[] = [...THINGS, ...LAST];
/** The same block with the words of this computer. */
export const onPi = (kind: Kind): Kind => (Object.hasOwn(PI_SAYS, kind.id) ? { ...kind, say: PI_SAYS[kind.id]! } : kind);
