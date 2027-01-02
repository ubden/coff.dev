import '../style-machine.css';
import { aboutBit, aboutRegister, ChipEngine, isChipProgram, Listing, writeHex, type ChipProgram, type Controller, type Program, type RealChip } from '@coff/sketch';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { sentence } from '../code/asm-words.ts';
import { addressOf, hex, indexAt, linesFor, nearName, onStack, pair } from '../machine.ts';
import { handOver } from '../save.ts';
import { useText } from '../store.ts';
import { FLAGS, MACHINE } from '../texts-machine.ts';
import { Button } from './Button.tsx';
import { ListingView } from './ListingView.tsx';
import { useNumber } from './numbers.ts';

type View = 'core' | 'inOut' | 'memory' | 'stack' | 'code';
const fill = (words: string, ...values: (string | number)[]): string => values.reduce<string>((w, v) => w.replace('{}', String(v)), words);

interface Props {
  controller: Controller | undefined;
  program: Program | undefined;
  still: boolean;
  letters: number;
}

/** The inside of the chip while it runs: registers, memory, stack, and for a program in assembly what became of it. */
export function ChipPanel({ controller, program, still, letters }: Props) {
  const text = useText();
  const [view, setView] = useState<View>('core');
  const engine = controller?.machine instanceof ChipEngine ? controller.machine : undefined;
  const chip = engine?.chip;
  const own = isChipProgram(program) ? program : undefined;
  const changed = useChanged(chip, still);
  const views: View[] = ['core', 'inOut', 'memory', 'stack', ...(own?.language === 'assembly' ? (['code'] as const) : [])];
  const shown = views.includes(view) ? view : 'core';
  return (
    <div className="chip-panel">
      <div className="switch" role="group" aria-label={text(MACHINE.views)}>
        {views.map((v) => (
          <button key={v} type="button" aria-pressed={v === shown} onClick={() => setView(v)}>
            {text(MACHINE[v])}
          </button>
        ))}
      </div>
      {shown === 'code' && own ? (
        <Made program={own} at={engine ? 2 * engineWord(engine) : undefined} letters={letters} />
      ) : !chip || !own ? (
        <p className="chip-none">{text(MACHINE.notYet)}</p>
      ) : shown === 'core' ? (
        <Core chip={chip} program={own} changed={changed} />
      ) : shown === 'inOut' ? (
        <InOut chip={chip} changed={changed} />
      ) : shown === 'memory' ? (
        <Memory key={chip.plan.id} chip={chip} program={own} changed={changed} />
      ) : (
        <Stack chip={chip} program={own} />
      )}
    </div>
  );
}
const engineWord = (engine: ChipEngine): number => engine.chip?.cpu.pc ?? engine.load.start;

/** Addresses whose bytes the last step has changed. While the time runs, everything changes, so nothing is marked. */
function useChanged(chip: RealChip | undefined, still: boolean): ReadonlySet<number> {
  const last = useRef<{ chip: RealChip; cycles: number; bytes: Uint8Array; changed: ReadonlySet<number> }>(undefined);
  if (!chip) return NONE;
  const { cycles } = chip.cpu;
  const old = last.current?.chip === chip ? last.current : undefined;
  if (old?.cycles === cycles) return still ? old.changed : NONE;
  const { registers, ram } = chip.plan;
  const bytes = chip.cpu.data.slice();
  // What these show is worked out when somebody looks.
  for (const r of registers) bytes[r.at] = chip.glance(r.at);
  const changed = new Set<number>();
  if (old && still) for (let i = 0; i <= ram[1]; i++) if (bytes[i] !== old.bytes[i]) changed.add(i);
  last.current = { chip, cycles, bytes, changed };
  return changed;
}
const NONE: ReadonlySet<number> = new Set();

function Core({ chip, program, changed }: { chip: RealChip; program: ChipProgram; changed: ReadonlySet<number> }) {
  const text = useText();
  const number = useNumber();
  const { cpu } = chip;
  const [picked, setPicked] = useState(16);
  const value = cpu.data[picked]!;
  const flags = cpu.sreg;
  const row = (name: string, what: string, says: ReactNode) => (
    <div>
      <dt>{name}</dt>
      <dd>
        <code>{what}</code> {says}
      </dd>
    </div>
  );
  return (
    <div className="chip-core">
      <div className="chip-registers">
        {Array.from({ length: 32 }, (_, n) => (
          <button key={n} type="button" aria-pressed={n === picked} className={changed.has(n) ? 'changed' : ''} title={changed.has(n) ? text(MACHINE.changed) : undefined} onClick={() => setPicked(n)}>
            <span>r{n}</span> <code>{pair(cpu.data[n]!)}</code>
          </button>
        ))}
      </div>
      <p>
        <code>
          r{picked} = {hex(value, 2)}
        </code>{' '}
        {fill(text(MACHINE.value), value, value.toString(2).padStart(8, '0'))}
      </p>
      <ul className="chip-flags" aria-label={text(MACHINE.flags)}>
        {FLAGS.map(([letter, says], i) => (
          <li key={letter} className={flags & (128 >> i) ? 'on' : ''} title={text(says)}>
            <b>{letter}</b> {flags & (128 >> i) ? 1 : 0} <span>{text(says)}</span>
          </li>
        ))}
      </ul>
      <dl>
        {row('PC', hex(2 * cpu.pc), <>{text(MACHINE.pc)}: {nearName(program.names, 2 * cpu.pc)}{chip.nap && `, ${text(MACHINE.asleep)}`}</>)}
        {row('SP', hex(cpu.sp), text(MACHINE.sp))}
        {(['X', 'Y', 'Z'] as const).map((p, i) => (
          <div key={p}>
            <dt>{p}</dt>
            <dd>
              <code>{hex(cpu.data[26 + 2 * i]! + 256 * cpu.data[27 + 2 * i]!)}</code> r{27 + 2 * i}:r{26 + 2 * i}
            </dd>
          </div>
        ))}
        {row(text(MACHINE.ticksName), number(cpu.cycles), text(MACHINE.ticks))}
      </dl>
    </div>
  );
}

function InOut({ chip, changed }: { chip: RealChip; changed: ReadonlySet<number> }) {
  const text = useText();
  const [sought, setSought] = useState('');
  const wanted = sought.trim().toLowerCase();
  const says = (name: string) => aboutRegister(name);
  const found = chip.plan.registers.filter((r) => !wanted || r.name.toLowerCase().includes(wanted) || r.bits.some((b) => b.toLowerCase() === wanted) || (wanted.length > 2 && !!says(r.name) && text(says(r.name)!).toLowerCase().includes(wanted)));
  return (
    <div className="chip-inout">
      <input type="search" value={sought} placeholder={text(MACHINE.findRegister)} aria-label={text(MACHINE.findRegister)} spellCheck={false} onChange={(e) => setSought(e.target.value)} />
      {found.map((r) => {
        const value = chip.glance(r.at);
        const about = says(r.name);
        return (
          <details key={r.name} name="chip-register">
            <summary className={changed.has(r.at) ? 'changed' : ''}>
              <b>{r.name}</b>
              <span>{hex(r.at, 2)}</span>
              <code>{pair(value)}</code>
              <span className="chip-bits" aria-hidden="true">
                {r.bits.map((b, i) => (
                  <i key={i} className={b === '-' ? 'none' : value & (128 >> i) ? 'on' : ''}>
                    {value & (128 >> i) ? 1 : 0}
                  </i>
                ))}
              </span>
            </summary>
            {about && <p>{text(sentence(about))}</p>}
            <ul>
              {r.bits.map((b, i) => {
                const bit = b === '-' ? undefined : aboutBit(b);
                return b === '-' ? null : (
                  <li key={b}>
                    <b>{b}</b> {value & (128 >> i) ? 1 : 0} <span>{bit ? text(bit) : ''}</span>
                  </li>
                );
              })}
            </ul>
          </details>
        );
      })}
      {!found.length && <p className="chip-none">{text(MACHINE.noRegister)}</p>}
    </div>
  );
}

const PAGE = 128;
const PLACES = ['ramName', 'eepromName', 'flashName'] as const;
function Memory({ chip, program, changed }: { chip: RealChip; program: ChipProgram; changed: ReadonlySet<number> }) {
  const text = useText();
  const { plan } = chip;
  const [place, setPlace] = useState<(typeof PLACES)[number]>('ramName');
  const [from, setFrom] = useState(plan.ram[0]);
  const [typed, setTyped] = useState('');
  const [low, end] = place === 'ramName' ? [plan.ram[0], plan.ram[1] + 1] : place === 'eepromName' ? [0, plan.eeprom] : [0, 2 * plan.words];
  const byte = (at: number): number => (place === 'ramName' ? chip.glance(at) : place === 'eepromName' ? chip.eeprom.bytes[at]! : chip.cpu.flash[at]!);
  const wanted = typed.trim() ? (addressOf(typed) ?? program.names.find((n) => n.name === typed.trim() && n.where === (place === 'ramName' ? 'ram' : place === 'eepromName' ? 'eeprom' : 'flash'))?.at) : undefined;
  const wrong = typed.trim() !== '' && (wanted === undefined || wanted < low || wanted >= end);
  const listing = useMemo(() => new Listing(program.load.flash, plan, program.names, program.code), [program, plan]);
  const go = (to: number) => setFrom(Math.max(low, Math.min(end - 1 - ((end - 1 - low) % PAGE), to)));
  const rows = Array.from({ length: Math.ceil(Math.min(PAGE, end - from) / 8) }, (_, i) => from + 8 * i);
  return (
    <div className="chip-memory">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (wanted !== undefined && !wrong) setFrom(wanted - ((wanted - low) % 8));
        }}
      >
        <select
          aria-label={text(MACHINE.place)}
          value={place}
          onChange={(e) => {
            const to = e.target.value as typeof place;
            setPlace(to);
            setFrom(to === 'ramName' ? plan.ram[0] : 0);
          }}
        >
          {PLACES.map((p) => (
            <option key={p} value={p}>
              {text(MACHINE[p])}
            </option>
          ))}
        </select>
        <input value={typed} placeholder={text(MACHINE.goTo)} aria-label={text(MACHINE.goTo)} aria-invalid={wrong} spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
        <Button look="plain" icon="up" label={text(MACHINE.before)} disabled={from <= low} onClick={() => go(from - PAGE)} />
        <Button look="plain" icon="down" label={text(MACHINE.after)} disabled={from + PAGE >= end} onClick={() => go(from + PAGE)} />
      </form>
      {wrong && <p role="status">{text(MACHINE.noAddress)}</p>}
      <table>
        <tbody>
          {rows.map((at) => {
            const bytes = Array.from({ length: Math.min(8, end - at) }, (_, i) => byte(at + i));
            return (
              <tr key={at}>
                <th scope="row">{hex(at).slice(2)}</th>
                {bytes.map((b, i) => (
                  <td key={i} className={`${place === 'ramName' && changed.has(at + i) ? 'changed' : ''} ${at + i === wanted ? 'wanted' : ''}`} title={`${hex(at + i)} = ${b}${place === 'ramName' && listing.memory(at + i) !== hex(at + i) ? `, ${listing.memory(at + i)}` : ''}`}>
                    {pair(b)}
                  </td>
                ))}
                <td className="chars" aria-hidden="true">
                  {bytes.map((b) => (b > 32 && b < 127 ? String.fromCharCode(b) : '·')).join('')}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Stack({ chip, program }: { chip: RealChip; program: ChipProgram }) {
  const text = useText();
  const { cpu, plan } = chip;
  const end = plan.ram[1];
  const list = onStack(cpu.data, cpu.sp, end, !!plan.wide, (word) => word >= 0 && cpu.calls(word));
  return (
    <div className="chip-stack">
      <p>{fill(text(MACHINE.stackNow), Math.max(0, end - cpu.sp), Math.max(0, end - cpu.deepest))}</p>
      {!list.length && <p>{text(MACHINE.stackEmpty)}</p>}
      <ol>
        {list.map((s) => (
          <li key={s.at}>
            <span>{hex(s.at).slice(2)}</span> <code>{pair(s.value)}</code> {s.back !== undefined && fill(text(MACHINE.returns), nearName(program.names, s.back))}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** What the assembler has made of a program. */
function Made({ program, at, letters }: { program: ChipProgram; at: number | undefined; letters: number }) {
  const text = useText();
  const number = useNumber();
  const lines = useMemo(() => {
    const listing = new Listing(program.load.flash, program.load.plan, program.names, program.code);
    return linesFor(listing.rows, (a) => listing.label(a));
  }, [program]);
  const here = at === undefined || !lines.length ? undefined : indexAt(lines, at);
  const [chosen, setChosen] = useState(here ?? 0);
  return (
    <div className="chip-made">
      <p>
        {fill(text(MACHINE.size), number(program.size), Math.max(1, Math.round((50 * program.size) / program.load.plan.words)))}
        <Button icon="save" label={text(MACHINE.saveHex)} onClick={() => handOver(new Blob([writeHex(program.load.flash)], { type: 'text/plain' }), 'program.hex')} />
      </p>
      <ListingView lines={lines} chosen={Math.min(chosen, Math.max(0, lines.length - 1))} onChoose={setChosen} here={here} onFollow={(to) => setChosen(indexAt(lines, to))} letters={letters} />
    </div>
  );
}
