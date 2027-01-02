import { chars } from '../libraries/net-base.ts';
import type { Functions } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { crew, type Task } from '../tasks.ts';
import { appOf } from './mode.ts';

/** What FreeRTOS tells about all tasks of a program for ESP-IDF, and functions that its own macros stand on. */

interface Row {
  handle: Ref;
  name: string;
  number: number;
  /** 0: runs, 1: could run, 2: waits, 3: sleeps. */
  state: number;
  prio: number;
  /** Microseconds of work. */
  ran: number;
  left: number;
  /** -1: any. */
  core: number;
}
/** Tasks that ESP-IDF starts before app_main(). */
const own = new WeakMap<Machine, Row[]>();
const systems = (m: Machine): Row[] => {
  let rows = own.get(m);
  if (!rows) {
    const two = crew(m).cores > 1;
    const row = (name: string, prio: number, left: number, core: number): Omit<Row, 'number'> => ({ handle: new Ref([[{}]], 0), name, state: 2, prio, ran: 0, left, core });
    own.set(
      m,
      (rows = [
        ...(two ? [row('ipc0', 24, 528, 0), row('ipc1', 24, 536, 1)] : []),
        row('esp_timer', 22, 3436, 0),
        ...(two ? [row('IDLE0', 0, 1180, 0), row('IDLE1', 0, 1180, 1)] : [row('IDLE', 0, 1180, 0)]),
        row('Tmr Svc', 1, 1348, two ? -1 : 0),
      ].map((r, i) => ({ ...r, number: i + 1 }))),
    );
  }
  return rows;
};
const numbers = new WeakMap<Machine, WeakMap<Task, number>>();

const on = (m: Machine, name: string): boolean => appOf(m)?.set[`CONFIG_FREERTOS_${name}`] === '1';
const wants = (m: Machine, call: string, ...names: string[]): void => {
  const missing = names.filter((n) => !on(m, n)).map((n) => `CONFIG_FREERTOS_${n}=y`);
  if (missing.length) m.stop(`${call} için sdkconfig.defaults dosyasına şunu yaz: ${missing.join(' ')}`, `For ${call} write this into the file sdkconfig.defaults: ${missing.join(' ')}`);
};

/** Everything that runs now, those with the highest priority first and those that wait behind them. */
function list(m: Machine): Row[] {
  const c = crew(m);
  const mine = numbers.get(m) ?? new WeakMap<Task, number>();
  numbers.set(m, mine);
  const fixed = systems(m);
  let most = Math.max(fixed.length, ...c.all.map((t) => mine.get(t) ?? 0));
  const rows = c.all.map((t): Row => {
    if (!mine.has(t)) mine.set(t, ++most);
    return { handle: t.handle, name: t.name.slice(0, 15), number: mine.get(t)!, state: t === c.now || c.on.includes(t) ? 0 : t.asleep ? 3 : t.strand.wait ? 2 : 1, prio: t.prio, ran: t.ran, left: Math.max(0, t.stack - 600), core: t.core };
  });
  for (const core of [0, 1].slice(0, c.cores)) {
    const idle = fixed.find((r) => r.name === (c.cores > 1 ? `IDLE${core}` : 'IDLE'))!;
    idle.ran = Math.max(0, m.time - c.ran[core]!);
    idle.state = c.on[core] || core === c.core ? 1 : 0;
  }
  const place = (r: Row): number => (r.state < 2 ? 0 : r.state) * 100 - r.prio;
  return [...rows, ...fixed].sort((a, b) => place(a) - place(b));
}
const runs = (m: Machine, r: Row): number => (on(m, 'GENERATE_RUN_TIME_STATS') ? Math.floor(r.ran) % 2 ** 32 : 0);

const write = (to: unknown, text: string): void => {
  if (to instanceof Ref) [...text, '\0'].forEach((c, i) => (to.at[to.i + i] = c.charCodeAt(0)));
};

export const STATS: Functions = {
  'uint32_t uxTaskGetNumberOfTasks()': (m: Machine) => crew(m).all.length + systems(m).length,
  'uint32_t uxTaskGetSystemState(TaskStatus_t* to, uint32_t most, uint32_t* total)': (m: Machine, to: unknown, most: number, total: unknown) => {
    wants(m, 'uxTaskGetSystemState(…)', 'USE_TRACE_FACILITY');
    const rows = list(m);
    if (!(to instanceof Ref) || rows.length > most) return 0;
    const core = on(m, 'VTASKLIST_INCLUDE_COREID');
    rows.forEach((r, i) => {
      const place = to.at[to.i + i] as unknown[] | undefined;
      place?.splice(0, 9, r.handle, chars(r.name), r.number, r.state, r.prio, r.prio, runs(m, r), 0, r.left);
      if (core && place) place[9] = r.core < 0 ? 2147483647 : r.core;
    });
    if (total instanceof Ref) total.at[total.i] = on(m, 'GENERATE_RUN_TIME_STATS') ? Math.floor(m.time) % 2 ** 32 : 0;
    return rows.length;
  },
  'void vTaskList(char* to)': (m: Machine, to: unknown) => {
    wants(m, 'vTaskList(…)', 'USE_TRACE_FACILITY', 'USE_STATS_FORMATTING_FUNCTIONS');
    const core = on(m, 'VTASKLIST_INCLUDE_COREID');
    write(to, list(m).map((r) => `${r.name.padEnd(15)}\t${'XRBS'[r.state]}\t${r.prio}\t${r.left}\t${r.number}${core ? `\t${r.core}` : ''}\r\n`).join(''));
  },
  'void vTaskGetRunTimeStats(char* to)': (m: Machine, to: unknown) => {
    wants(m, 'vTaskGetRunTimeStats(…)', 'USE_TRACE_FACILITY', 'USE_STATS_FORMATTING_FUNCTIONS', 'GENERATE_RUN_TIME_STATS');
    const whole = Math.floor(m.time / 100);
    write(to, whole ? list(m).map((r) => `${r.name.padEnd(15)}\t${runs(m, r)}\t\t${runs(m, r) >= whole ? `${Math.floor(runs(m, r) / whole)}%` : '<1%'}\r\n`).join('') : '');
  },
};

export const STATS_CONSTANTS = { queueSEND_TO_BACK: 0, queueSEND_TO_FRONT: 1, queueOVERWRITE: 2, queueQUEUE_TYPE_BASE: 0, queueQUEUE_TYPE_SET: 0, queueQUEUE_TYPE_MUTEX: 1, queueQUEUE_TYPE_COUNTING_SEMAPHORE: 2, queueQUEUE_TYPE_BINARY_SEMAPHORE: 3, queueQUEUE_TYPE_RECURSIVE_MUTEX: 4 };

/** `core`: the list of tasks also says the core. */
export const statsCode = (core: boolean): string => `typedef uint32_t configRUN_TIME_COUNTER_TYPE; typedef uint8_t StackType_t; typedef uint32_t configSTACK_DEPTH_TYPE;
struct TaskStatus_t { TaskHandle_t xHandle; const char *pcTaskName; UBaseType_t xTaskNumber; eTaskState eCurrentState; UBaseType_t uxCurrentPriority; UBaseType_t uxBasePriority; configRUN_TIME_COUNTER_TYPE ulRunTimeCounter; StackType_t *pxStackBase; configSTACK_DEPTH_TYPE usStackHighWaterMark;${core ? ' BaseType_t xCoreID;' : ''} };
QueueHandle_t xQueueGenericCreate(uint32_t length, uint32_t size, int kind) { return xQueueCreate(length, size); }
template <typename T> int xQueueGenericSend(QueueHandle_t q, T item, TickType_t ticks, int where) { return where == queueSEND_TO_FRONT ? xQueueSendToFront(q, item, ticks) : where == queueOVERWRITE ? xQueueOverwrite(q, item) : xQueueSendToBack(q, item, ticks); }
int xQueueIsQueueFullFromISR(QueueHandle_t q) { return uxQueueSpacesAvailable(q) == 0; }
int xQueueIsQueueEmptyFromISR(QueueHandle_t q) { return uxQueueMessagesWaitingFromISR(q) == 0; }
SemaphoreHandle_t xSemaphoreCreateBinaryWithCaps(uint32_t where) { return xSemaphoreCreateBinary(); }`;
