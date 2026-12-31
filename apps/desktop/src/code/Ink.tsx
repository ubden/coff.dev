import type { Piece } from '../highlight.ts';

/** A program in its colours. */
export const Ink = ({ pieces }: { pieces: readonly Piece[] }) => pieces.map(([words, ink], i) => (ink ? <span key={i} className={`ink-${ink}`}>{words}</span> : words));
