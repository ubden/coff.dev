import type { Run } from '../run.ts';
import { PhoneBle } from './PhoneBle.tsx';
import { PhoneTalk } from './PhoneTalk.tsx';
import { PhoneWeb } from './PhoneWeb.tsx';

/** A phone for the desk. `uid`: only what belongs to this board or part. */
export function Phone(props: { run: Run; uid?: string }) {
  return (
    <>
      <PhoneWeb {...props} />
      <PhoneTalk {...props} />
      <PhoneBle {...props} />
    </>
  );
}
