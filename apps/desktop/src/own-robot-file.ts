import type { Text } from '@coff/catalog';
import { isZip, unzip, ZIP_ROOM, type Loose, type OwnRobot } from '@coff/project';
import { readUrdf } from '@coff/robot';
import { looseIn } from './folder.ts';
import { M } from './texts-motion.ts';
import { filled } from './worlds/answer.ts';

/** What a robot is made of. Nothing else in the folder is looked at. */
const ROBOT = /\.(urdf|xacro|xml|stl|obj|mtl|glb|gltf|dae)$/i;

export interface OwnArrival {
  robot?: OwnRobot;
  /** What is left out of it, or why there is none. */
  notes: Text[];
}

/** The robot in one file, in an archive or in a folder that a person picked. Never throws. */
export async function robotIn(files: readonly File[]): Promise<OwnArrival> {
  try {
    const one = files.length === 1 && !files[0]!.webkitRelativePath ? files[0]! : undefined;
    let loose: Loose[];
    const heavy: { name: string }[] = [];
    if (one) {
      if (one.size > ZIP_ROOM.all) throw new Error('too big');
      const data = new Uint8Array(await one.arrayBuffer());
      loose = isZip(data) ? await unzip(data, (name) => ROBOT.test(name)) : [{ name: one.name, data }];
    } else {
      loose = await looseIn(files, (name) => ROBOT.test(name));
      // These were left out because of their size, and that is said only when the robot needs them.
      heavy.push(...files.filter((f) => ROBOT.test(f.name) && f.size > ZIP_ROOM.file));
    }
    const { robot, notes } = readUrdf(loose, heavy);
    return { ...(robot && { robot }), notes: notes.map((n) => n.text) };
  } catch (e) {
    const room = [ZIP_ROOM.all / 1e6, ZIP_ROOM.entries, ZIP_ROOM.file / 1e6];
    return { notes: [(e as Error).message === 'too big' ? filled(M.ownTooBig, room.map(String)) : M.ownBroken] };
  }
}
