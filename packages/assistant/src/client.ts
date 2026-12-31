import type { Text } from '@coff/catalog';
import { safeAddress, type Service } from './address.ts';
import { chat } from './chat.ts';
import { claude } from './claude.ts';
import type { Failure, Hooks, Model, Reach, Said, Turn, Way } from './messages.ts';
import { openai } from './openai.ts';
import { events, soon } from './stream.ts';
import { clean, Trouble } from './trouble.ts';

const WAYS: Record<Service, Way> = { claude, openai, local: chat, other: chat };

/** The model to begin with. On a computer it is whatever the person has there. */
export const FIRST_MODEL: Readonly<Partial<Record<Service, string>>> = { claude: 'claude-opus-5-6', openai: 'gpt-6.3-astra' };

/** The longest side of a picture in dots that is worth sending. A bigger one is made smaller by the service, or only costs more. */
export const PHOTO_SIDE: Readonly<Record<Service, number>> = { claude: 2576, openai: 2048, local: 1024, other: 1024 };

/** The paid services send something every few seconds. After this many milliseconds of silence the line is dead. */
const QUIET = 180_000;
/** Tries after the first one, and the seconds between them where the service names none. */
const [AGAIN, FIRST_WAIT, LAST_WAIT] = [2, 0.5, 8];
/** Milliseconds for a list of models. */
const LIST = 15_000;
/** Whoever has to wait longer than this many seconds is told so instead. */
const PATIENCE = 60;

const isPaid = (service: Service): service is 'claude' | 'openai' => service === 'claude' || service === 'openai';

const UNREACHED: Text = { tr: 'Bu adreste kimse yanıt vermiyor. Modeli çalıştıran program açık mı, sunucusu başlatıldı mı?', en: 'Nobody answers at this address. Is the program that runs the model open, and was its server started?' };
const HIDDEN: Text = { tr: 'Hizmetin yanıtını bu sayfa okuyamadı. Anahtarının doğru olduğuna bak ve biraz sonra yeniden dene.', en: 'This page could not read the answer of the service. Look whether your key is right, and try again in a while.' };
const NO_LIST: Text = { tr: 'Bu adreste bir model yanıt vermiyor. Adresin sonunda çoğu zaman /v1 olur.', en: 'No model answers at this address. Most addresses end in /v1.' };
const OFFLINE: Text = { tr: 'Hizmete ulaşılamadı. İnternet bağlantına bak.', en: 'The service could not be reached. Look at your internet connection.' };

/** What a service wrote about an error, in whichever of their forms. */
function failureOf(data: unknown): Failure {
  const whole = (typeof data === 'object' && data !== null ? data : {}) as Record<string, any>;
  const inner = whole.response?.error ?? whole.error ?? whole;
  const { type, code, message, details } = typeof inner === 'object' && inner !== null ? inner : { type: '', code: '', message: inner, details: undefined };
  return { type: String(type ?? ''), code: String(code ?? ''), message: String(message ?? ''), details };
}

const isFailure = (event: Record<string, any>): boolean => event.type === 'error' || event.type === 'response.failed' || (event.error != null && event.type === undefined);

function troubleOf(way: Way, status: number, data: unknown, key: string | undefined, wait?: number): Trouble {
  const failure = failureOf(data);
  const said = way.trouble(status, failure);
  const { kind, text } = typeof said === 'string' ? { kind: said, text: undefined } : said;
  // Some services repeat a part of a wrong key. The usual text says enough about it.
  return new Trouble(kind, { ...(text && { text }), wait, detail: kind === 'key' ? undefined : clean(failure.message, key) });
}

/** Seconds that the service asks to wait. A page only sees this header where the service shows it. */
function waitOf({ headers }: Response): number | undefined {
  const exact = Number(headers.get('retry-after-ms') ?? NaN);
  if (exact >= 0) return exact / 1000;
  const after = headers.get('retry-after');
  if (after === null) return undefined;
  const seconds = Number(after);
  const until = Number.isNaN(seconds) ? (Date.parse(after) - Date.now()) / 1000 : seconds;
  return Number.isNaN(until) ? undefined : Math.max(0, until);
}

/** A browser does not say why nothing came. Whether anybody is there can be seen with a question that carries no key and whose answer nobody reads. */
async function unreached(reach: Reach, address: string, { fetch: go = fetch, signal }: Hooks): Promise<Trouble> {
  const paid = isPaid(reach.service);
  if (globalThis.navigator?.onLine === false && paid) return new Trouble('network', { text: OFFLINE });
  try {
    await soon(go(`${address}/models`, { mode: 'no-cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' }), signal, 5000);
    return new Trouble('cors', paid ? { text: HIDDEN } : {});
  } catch (e) {
    return e instanceof Trouble && e.kind === 'stopped' ? e : new Trouble('network', { text: paid ? OFFLINE : UNREACHED });
  }
}

/** Sends a question and tries again where the services say that this helps. Gives an answer that is fine. */
async function send(reach: Reach, path: string, init: RequestInit, hooks: Hooks, most?: number): Promise<Response> {
  const { signal, onWait, fetch: go = fetch } = hooks;
  const way = WAYS[reach.service];
  const address = safeAddress(reach.service, reach.address);
  const paid = isPaid(reach.service);
  if (paid && !reach.key) throw new Trouble('key', { text: { tr: 'Önce ayarlardan anahtarını gir.', en: 'First enter your key in the settings.' } });
  // Copied with a space or a letter like "ş" in it. It could not even be sent.
  if (reach.key && !/^[\x21-\x7e]+$/.test(reach.key)) throw new Trouble('key');
  for (let tries = 0; ; tries++) {
    if (signal?.aborted) throw new Trouble('stopped');
    let response: Response | undefined;
    let trouble: Trouble;
    let again: boolean;
    try {
      // A redirect could lead a key to somebody else, so none is followed.
      response = await soon(go(`${address}${path}`, { ...init, headers: way.headers(reach.key), redirect: 'manual', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', ...(signal && { signal }) }), signal, most);
    } catch {
      if (signal?.aborted) throw new Trouble('stopped');
    }
    if (response?.ok) return response;
    if (!response) {
      trouble = await unreached(reach, address, hooks);
      // A program on this computer is there or it is not.
      again = trouble.kind === 'network' && paid;
    } else if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      throw new Trouble('address', { text: { tr: 'Bu adres başka bir yere yönlendiriyor. Oraya bir şey gönderilmedi. Son adresi kendin yaz.', en: 'This address leads on to another one. Nothing was sent there. Enter the last address yourself.' } });
    } else {
      const { status, headers } = response;
      const words = await soon(response.text(), signal).catch((e: unknown) => {
        if (e instanceof Trouble) throw e;
        return '';
      });
      let data: unknown = words;
      try {
        data = JSON.parse(words);
      } catch {
        // A page of some server in between. It says nothing that helps.
        data = {};
      }
      trouble = troubleOf(way, status, data, reach.key, waitOf(response));
      const told = headers.get('x-should-retry');
      again = told !== 'false' && trouble.kind !== 'money' && (paid || trouble.wait !== undefined) && (told === 'true' || status === 408 || status === 409 || status === 429 || status >= 500);
    }
    if (!again || tries === AGAIN) throw trouble;
    const wait = trouble.wait ?? Math.min(LAST_WAIT, FIRST_WAIT * 2 ** tries) * (1 - Math.random() / 4);
    if (wait > PATIENCE) throw trouble;
    onWait?.(wait);
    await soon(new Promise((yes) => setTimeout(yes, wait * 1000)), signal);
  }
}

/**
 * Asks a model once and gives its whole answer. What arrives before that goes to the hooks.
 * Every trouble comes as a `Trouble`; then nothing of the answer counts.
 */
export async function ask(reach: Reach, said: Said, hooks: Hooks = {}): Promise<Turn> {
  const way = WAYS[reach.service];
  if (!reach.model) throw new Trouble('model', { text: { tr: 'Önce ayarlardan bir model seç.', en: 'First choose a model in the settings.' } });
  const response = await send(reach, way.path, { method: 'POST', body: JSON.stringify(way.body(reach, said)) }, hooks, isPaid(reach.service) ? QUIET : undefined);
  if (!response.body) throw new Trouble('cut');
  const reader = way.read(hooks);
  for await (const data of events(response.body, hooks.signal, isPaid(reach.service) ? QUIET : undefined)) {
    if (data === '[DONE]') break;
    let event: Record<string, any> | null;
    try {
      event = JSON.parse(data) as typeof event;
    } catch {
      event = null;
    }
    if (typeof event !== 'object' || event === null) throw new Trouble('cut');
    if (isFailure(event)) throw troubleOf(way, 0, event, reach.key);
    reader.take(event);
  }
  return reader.end();
}

/** The models a service has for this person, from its own list. Also a good way to see whether address and key are right. */
export async function models(reach: Omit<Reach, 'model' | 'effort'>, hooks: Pick<Hooks, 'signal' | 'fetch'> = {}): Promise<Model[]> {
  const whole: Reach = { ...reach, model: '', effort: 'medium' };
  const found: Model[] = [];
  let after = '';
  // Only the list of Claude comes in pages, and a thousand fit into one.
  for (let page = 0; page < 10; page++) {
    const response = await send(whole, `/models${reach.service === 'claude' ? `?limit=1000${after}` : ''}`, { method: 'GET' }, hooks, LIST);
    let list: { data?: Record<string, unknown>[] | null; has_more?: boolean; last_id?: string } | null;
    try {
      list = (await soon(response.json(), hooks.signal, LIST)) as typeof list;
    } catch (e) {
      if (e instanceof Trouble) throw e;
      list = null;
    }
    // Ollama writes null while it has no model.
    const data = list?.data === null ? [] : list?.data;
    if (!list || !Array.isArray(data)) throw new Trouble('address', { text: NO_LIST });
    found.push(...data.flatMap((entry) => WAYS[reach.service].model(entry) ?? []));
    if (reach.service !== 'claude' || !list.has_more || !list.last_id) break;
    after = `&after_id=${encodeURIComponent(list.last_id)}`;
  }
  // The newest first. Claude sends them like that, and what is on a computer has no order.
  return reach.service === 'openai' ? found.sort((a, b) => (b.made ?? 0) - (a.made ?? 0)) : found;
}
