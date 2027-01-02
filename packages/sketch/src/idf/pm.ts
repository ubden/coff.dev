import { runAt } from '../esp.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { insideOf } from './chips.ts';
import { fields, log } from './kit.ts';
import { appOf, ERRORS } from './mode.ts';

/** esp_pm.h: the processor gets slower, or sleeps, while nobody has something to do. All of it works only in a project that turns CONFIG_PM_ENABLE on. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_NOT_SUPPORTED: NEVER } = ERRORS;
const TAG = 'pm';
/** Megahertz that do not come straight from the crystal. */
const FAST: Record<string, readonly number[]> = { 'esp32-c3': [80, 160], 'esp32-c6': [80, 120, 160], 'esp32-h2': [48, 64, 96] };

/** Can the processor run at this speed? Below the crystal only a whole part of it is possible. */
const runs = (m: Machine, mhz: number): boolean => {
  const crystal = insideOf(m).crystal / 1e6;
  if (mhz <= 0) return false;
  return mhz > crystal ? (FAST[m.world.chip.model] ?? [80, 160, 240]).includes(mhz) : Math.round(crystal / Math.floor(crystal / mhz)) === mhz;
};
const on = (m: Machine, name: string): boolean => appOf(m)?.set[`CONFIG_${name}`] === '1';

const off = (m: Machine): number => {
  m.world.note('pm off', 'Güç yönetimi kapalı: sdkconfig.defaults dosyasına CONFIG_PM_ENABLE=y yaz.', 'Power management is off: write CONFIG_PM_ENABLE=y into the file sdkconfig.defaults.');
  return NEVER;
};

export const PM: Library = {
  functions: {
    'esp_err_t esp_pm_configure(const esp_pm_config_t* config)': (m: Machine, config: unknown) => {
      if (!on(m, 'PM_ENABLE')) return off(m);
      const [most, least, sleeps] = fields(config) as [number, number, number];
      if (sleeps && !on(m, 'FREERTOS_USE_TICKLESS_IDLE')) {
        m.world.note('pm sleep', '.light_sleep_enable için sdkconfig.defaults dosyasında CONFIG_FREERTOS_USE_TICKLESS_IDLE=y de gerekir.', '.light_sleep_enable also needs CONFIG_FREERTOS_USE_TICKLESS_IDLE=y in the file sdkconfig.defaults.');
        return NEVER;
      }
      if (least > most) return WRONG;
      if (!runs(m, least)) return log(m, 2, TAG, `invalid min_freq_mhz value (${least})`), WRONG;
      const crystal = insideOf(m).crystal / 1e6;
      const slowest = m.world.chip.model === 'esp32' ? 10 : 2;
      if (least < crystal && least < slowest) return log(m, 2, TAG, `min_freq_mhz should be >= ${slowest}`), WRONG;
      if (!runs(m, most)) return log(m, 2, TAG, `invalid max_freq_mhz value (${most})`), WRONG;
      const bus = m.world.chip.model === 'esp32' ? (most === 160 ? 80 : most) : Math.min(most, m.world.chip.model === 'esp32-h2' ? 64 : 80);
      log(m, 3, TAG, `Frequency switching config: CPU_MAX: ${most}, APB_MAX: ${Math.max(bus, least)}, APB_MIN: ${least}, Light sleep: ${sleeps ? 'ENABLED' : 'DISABLED'}`);
      if (!m.world.chip.set?.mhz) {
        appOf(m)!.mhz = most;
        runAt(m, most);
      }
      if (sleeps || least < most) m.world.note('pm runs', 'Güç yönetimi açıldı ve program aynı çalışır. Ama Coff kartın boştayken daha az akım çektiğini hesaplamaz: pilin ne kadar dayandığını esp_light_sleep_start() ya da esp_deep_sleep_start() ile gör.', 'Power management is on and the program runs the same. But Coff does not count that the board draws less while it has nothing to do: see how long a battery lasts with esp_light_sleep_start() or esp_deep_sleep_start().');
      const all = state(m);
      [all.most, all.least, all.sleeps] = [most, least, sleeps];
      return OK;
    },
    'esp_err_t esp_pm_get_configuration(esp_pm_config_t* config)': (m: Machine, config: unknown) => {
      if (!config) return WRONG;
      const { most, least, sleeps } = state(m);
      const out = fields(config);
      [out[0], out[1], out[2]] = [most, least, sleeps];
      return OK;
    },
    'bool __pm_on()': (m: Machine) => Number(on(m, 'PM_ENABLE') || !off(m)),
  },
  constants: { ESP_PM_CPU_FREQ_MAX: 0, ESP_PM_APB_FREQ_MAX: 1, ESP_PM_NO_LIGHT_SLEEP: 2, ESP_PM_LOCK_MAX: 3 },
  code: `typedef int esp_pm_lock_type_t;
struct esp_pm_config_t { int max_freq_mhz; int min_freq_mhz; bool light_sleep_enable; };
${['esp32', 'esp32s2', 'esp32s3', 'esp32c3', 'esp32c6'].map((chip) => `typedef esp_pm_config_t esp_pm_config_${chip}_t;`).join(' ')}
struct esp_pm_lock { int type; int arg; const char *name; int count; esp_pm_lock *next; };
typedef esp_pm_lock *esp_pm_lock_handle_t;
esp_pm_lock *__pm_first = NULL;
esp_err_t esp_pm_lock_create(esp_pm_lock_type_t type, int arg, const char *name, esp_pm_lock_handle_t *to) {
  if (!__pm_on()) return ESP_ERR_NOT_SUPPORTED;
  if (!to || type < 0 || type >= ESP_PM_LOCK_MAX) return ESP_ERR_INVALID_ARG;
  esp_pm_lock *it = new esp_pm_lock();
  it->type = type; it->arg = arg; it->name = name; it->count = 0; it->next = __pm_first;
  __pm_first = it;
  *to = it;
  return ESP_OK;
}
esp_err_t esp_pm_lock_acquire(esp_pm_lock_handle_t it) {
  if (!__pm_on()) return ESP_ERR_NOT_SUPPORTED;
  if (!it) return ESP_ERR_INVALID_ARG;
  it->count++;
  return ESP_OK;
}
esp_err_t esp_pm_lock_release(esp_pm_lock_handle_t it) {
  if (!__pm_on()) return ESP_ERR_NOT_SUPPORTED;
  if (!it) return ESP_ERR_INVALID_ARG;
  if (it->count == 0) return ESP_ERR_INVALID_STATE;
  it->count--;
  return ESP_OK;
}
esp_err_t esp_pm_lock_delete(esp_pm_lock_handle_t it) {
  if (!__pm_on()) return ESP_ERR_NOT_SUPPORTED;
  if (!it) return ESP_ERR_INVALID_ARG;
  if (it->count > 0) return ESP_ERR_INVALID_STATE;
  if (__pm_first == it) __pm_first = it->next;
  else for (esp_pm_lock *o = __pm_first; o; o = o->next) if (o->next == it) o->next = it->next;
  delete it;
  return ESP_OK;
}
esp_err_t esp_pm_dump_locks(FILE *to) {
  if (!__pm_on()) return ESP_ERR_NOT_SUPPORTED;
  const char *kinds[] = { "CPU_FREQ_MAX", "APB_FREQ_MAX", "NO_LIGHT_SLEEP" };
  fprintf(to, "Lock stats:\\n%-15s %-14s  %-5s  %-8s\\n", "Name", "Type", "Arg", "Active");
  for (esp_pm_lock *it = __pm_first; it; it = it->next) fprintf(to, "%-15.15s %-14s  %-5d  %-8d\\n", it->name ? it->name : "lock", kinds[it->type], it->arg, it->count);
  return ESP_OK;
}`,
  needs: ['esp_err.h', 'stdio.h'],
};
const states = new WeakMap<Machine, { most: number; least: number; sleeps: number }>();
const state = (m: Machine): { most: number; least: number; sleeps: number } => {
  let it = states.get(m);
  if (!it) states.set(m, (it = { most: appOf(m)?.mhz ?? 160, least: appOf(m)?.mhz ?? 160, sleeps: 0 }));
  return it;
};
