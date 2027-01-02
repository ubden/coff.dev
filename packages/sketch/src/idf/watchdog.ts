import { charsText } from '../compile.ts';
import type { Functions } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { startAgain } from '../sleep.ts';
import { crew, taskOf, type Task } from '../tasks.ts';
import { fields, handleOf, log, put, thingOf } from './kit.ts';
import { ERRORS, markApp, type App } from './mode.ts';

/**
 * The task watchdog of ESP-IDF. It is on from the beginning and looks whether each core finds some rest. Without
 * CONFIG_ESP_TASK_WDT_PANIC it only complains on the serial line, again and again, and the program goes on.
 */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: NONE } = ERRORS;
const TAG = 'task_wdt';

/** Somebody who has to say that all is well: a core, a task, or a part of a program. */
class Entry {
  readonly name: string;
  readonly task: Task | undefined;
  readonly core: number | undefined;
  /** When it said so for the last time. */
  at = -1;
  constructor(name: string, task?: Task, core?: number) {
    [this.name, this.task, this.core] = [name, task, core];
  }
}
class Dog {
  due = 0;
  /** When all of them had said that they are well. */
  fed: number;
  us = 5e6;
  panic = false;
  entries: Entry[] = [];
  readonly m: Machine;
  constructor(m: Machine) {
    this.m = m;
    this.fed = m.time;
  }
  get asks(): boolean {
    return this.entries.some((e) => e.core === undefined);
  }
  set(ms: number, cores: number, panic: boolean): void {
    const { m } = this;
    const many = crew(m).cores;
    [this.us, this.panic] = [ms * 1000, panic];
    this.entries = [...Array.from({ length: many }, (_, c) => c).filter((c) => (cores >> c) & 1).map((c) => new Entry(idle(many, c), undefined, c)), ...this.entries.filter((e) => e.core === undefined)];
    [this.fed, this.due] = [m.time, m.time + this.us];
  }
  look(): void {
    const { m, entries, fed } = this;
    const { free, on, cores } = crew(m);
    const last = (e: Entry): number => (e.core === undefined ? e.at : free[e.core]!);
    const slow = entries.filter((e) => !e.task?.gone && last(e) <= fed);
    if (!slow.length) {
      if (entries.length) this.fed = Math.min(...entries.map(last));
      this.due = Math.max(this.fed, m.time - this.us + 1) + this.us;
      return;
    }
    this.due = m.time + this.us;
    const place = (e: Entry): string | number => e.core ?? (cores < 2 ? 0 : e.task && e.task.core >= 0 ? e.task.core : '0/1');
    const say = (text: string): void => log(m, 1, TAG, text);
    say('Task watchdog got triggered. The following tasks/users did not reset the watchdog in time:');
    for (const e of slow) say(` - ${e.name} (CPU ${place(e)})`);
    say('Tasks currently running:');
    for (let c = 0; c < cores; c++) say(`CPU ${c}: ${on[c]?.name ?? idle(cores, c)}`);
    const [first] = slow;
    const seconds = this.us / 1e6;
    const busy = first!.core === undefined ? undefined : on[first!.core]?.name;
    const [tr, en] =
      busy === undefined
        ? [`"${first!.name}" ${seconds} saniye boyunca esp_task_wdt_reset(); çağırmadı.`, `"${first!.name}" did not call esp_task_wdt_reset(); for ${seconds} seconds.`]
        : [`"${busy}" görevi ${seconds} saniyedir hiç beklemedi, öteki görevlere sıra gelmiyor. Döngünün içine vTaskDelay(1); yaz.`, `the task "${busy}" has not rested for ${seconds} seconds, so other tasks get no turn. Write vTaskDelay(1); into its loop.`];
    if (this.panic) {
      say('Aborting.');
      startAgain(m, 6, 'task watchdog', `Bekçi (task watchdog) kartı yeniden başlattı: ${tr}`, `The task watchdog started the board again: ${en}`);
    } else {
      // The watchdog calls on the core where the program began.
      for (let c = 0; c < cores; c++) if (slow.some((e) => place(e) === c || place(e) === '0/1')) say(`Print CPU ${c}${c ? '' : ' (current core)'} backtrace`);
      m.world.note('task watchdog', `Bekçi (task watchdog) uyarıyor: ${tr}`, `The task watchdog complains: ${en}`);
    }
  }
}
const idle = (cores: number, core: number): string => (cores > 1 ? `IDLE${core}` : 'IDLE');

const dogs = new WeakMap<Machine, Dog>();
const on = (m: Machine, dog: Dog | undefined): void => {
  if (dog) dogs.set(m, dog);
  else dogs.delete(m);
  crew(m).dog = dog;
};
/** A program for ESP-IDF begins: its settings are known, and the watchdog looks after it. */
export function startApp(m: Machine, app: App): void {
  markApp(m, app);
  if (!app.dog) return;
  const dog = new Dog(m);
  on(m, dog);
  dog.set(app.dog.ms, app.dog.cores, app.dog.panic);
}

/** The real functions write where they refused something. */
const no = (m: Machine, where: string, text: string, code: number): number => (log(m, 1, TAG, `${where}: ${text}`), code);
const withDog = (where: string, what: (m: Machine, dog: Dog, ...values: never[]) => number) => (m: Machine, ...values: unknown[]): number => {
  const dog = dogs.get(m);
  return dog ? what(m, dog, ...(values as never[])) : no(m, where, 'TWDT was never initialized', STATE);
};
const wish = (dog: Dog, config: Ref): void => {
  const [ms, cores, panic] = fields(config) as [number, number, number];
  dog.set(ms, cores, !!panic);
};
const entryOf = (m: Machine, dog: Dog, h: unknown): Entry | undefined => dog.entries.find((e) => e.task === taskOf(m, h));
const userOf = (dog: Dog, h: unknown): Entry | undefined => dog.entries.find((e) => e === thingOf(h, Entry));
const drop = (dog: Dog, e: Entry): number => ((dog.entries = dog.entries.filter((x) => x !== e)), OK);

/** They take the place of those with the same names that Arduino sketches have. */
export const WATCHDOG: Functions = {
  'int esp_task_wdt_init(const esp_task_wdt_config_t* config)': (m: Machine, config: unknown) => {
    if (!(config instanceof Ref)) return no(m, 'esp_task_wdt_init(516)', 'Invalid arguments', WRONG);
    if (dogs.has(m)) {
      m.world.note('twdt twice', 'Bekçi (task watchdog) program başlarken zaten açılır. Ayarlarını değiştirmek için esp_task_wdt_reconfigure(&config); yaz ya da sdkconfig dosyasına CONFIG_ESP_TASK_WDT_INIT=n ekle.', 'The task watchdog is already on when the program begins. Write esp_task_wdt_reconfigure(&config); to change its settings, or add CONFIG_ESP_TASK_WDT_INIT=n to sdkconfig.');
      return no(m, 'esp_task_wdt_init(517)', 'TWDT already initialized', STATE);
    }
    const dog = new Dog(m);
    on(m, dog);
    wish(dog, config);
    return OK;
  },
  'int esp_task_wdt_reconfigure(const esp_task_wdt_config_t* config)': (m: Machine, config: unknown) => {
    if (!(config instanceof Ref)) return no(m, 'esp_task_wdt_reconfigure(559)', 'Invalid arguments', WRONG);
    const dog = dogs.get(m);
    if (!dog) return no(m, 'esp_task_wdt_reconfigure(560)', 'TWDT not initialized yet', STATE);
    wish(dog, config);
    return OK;
  },
  'int esp_task_wdt_deinit()': withDog('esp_task_wdt_deinit(644)', (m, dog) => (dog.asks ? no(m, 'esp_task_wdt_deinit(650)', 'Tasks/users still subscribed', STATE) : (on(m, undefined), OK))),
  'int esp_task_wdt_add(TaskHandle_t task)': withDog('esp_task_wdt_add(671)', (m, dog, h: unknown) => {
    if (entryOf(m, dog, h)) return no(m, 'add_entry(196)', 'task is already subscribed', WRONG);
    const task = taskOf(m, h);
    dog.entries.push(new Entry(task.name, task));
    return OK;
  }),
  'int esp_task_wdt_reset()': withDog('esp_task_wdt_reset(698)', (m, dog) => {
    const e = entryOf(m, dog, 0);
    if (!e) return no(m, 'esp_task_wdt_reset(707)', 'task not found', NONE);
    e.at = m.time;
    return OK;
  }),
  'int esp_task_wdt_delete(TaskHandle_t task)': withDog('esp_task_wdt_delete(746)', (m, dog, h: unknown) => {
    const e = entryOf(m, dog, h);
    return e ? drop(dog, e) : no(m, 'delete_entry(240)', 'task not found', NONE);
  }),
  'int esp_task_wdt_status(TaskHandle_t task)': withDog('esp_task_wdt_status(765)', (m, dog, h: unknown) => (entryOf(m, dog, h) ? OK : NONE)),
  'int esp_task_wdt_add_user(const char* name, esp_task_wdt_user_handle_t* to)': withDog('esp_task_wdt_add_user(686)', (m, dog, name: unknown, to: unknown) => {
    if (!name || !(to instanceof Ref)) return no(m, 'esp_task_wdt_add_user(685)', 'Invalid arguments', WRONG);
    const e = new Entry(charsText(m, name as Ref));
    dog.entries.push(e);
    put(to, handleOf(e));
    return OK;
  }),
  'int esp_task_wdt_reset_user(esp_task_wdt_user_handle_t user)': withDog('esp_task_wdt_reset_user(723)', (m, dog, h: unknown) => {
    const e = userOf(dog, h);
    if (!e) return no(m, 'esp_task_wdt_reset_user(731)', 'user handle not found', NONE);
    e.at = m.time;
    return OK;
  }),
  'int esp_task_wdt_delete_user(esp_task_wdt_user_handle_t user)': withDog('esp_task_wdt_delete_user(759)', (m, dog, h: unknown) => {
    const e = userOf(dog, h);
    return e ? drop(dog, e) : no(m, 'delete_entry(244)', 'user not found', NONE);
  }),
};
