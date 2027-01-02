import { inputOf, type Hooks, type Message, type Reader, type Stop, type Way } from './messages.ts';
import { Trouble } from './trouble.ts';

interface Function {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

const words = (m: Extract<Message, { from: 'person' }>): string => [m.note, m.text].filter((w) => w?.trim()).join('\n\n');

function write(messages: readonly Message[]): object[] {
  const out: Record<string, unknown>[] = [];
  for (const [i, m] of messages.entries()) {
    if (m.from === 'tools') {
      // Only texts are allowed here by everybody who speaks this protocol.
      out.push(...m.results.map((r) => ({ role: 'tool', tool_call_id: r.id, name: r.name, content: `${r.bad ? 'Error: ' : ''}${r.text}${r.photos?.length ? '\n(A display shows a picture that cannot be passed on.)' : ''}` })));
    } else if (m.from === 'model') {
      if (m.raw.speaks === 'chat') out.push(m.raw.blocks[0] as Record<string, unknown>);
      else out.push({ role: 'assistant', content: m.text, ...(m.calls.length && { tool_calls: m.calls.map(({ id, name, input }): Function => ({ id, type: 'function', function: { name, arguments: JSON.stringify(input) } })) }) });
    } else {
      const before = messages[i - 1];
      // Many models want questions and answers to take turns. An answer that was stopped leaves two questions in a row.
      if (before?.from === 'person' && !m.photos?.length && !before.photos?.length) out[out.length - 1]!.content += `\n\n${words(m)}`;
      else out.push({ role: 'user', content: m.photos?.length ? [...m.photos.map((p) => ({ type: 'image_url', image_url: { url: `data:${p.type};base64,${p.data}` } })), { type: 'text', text: words(m) }] : words(m) });
    }
  }
  return out;
}

/** The words in a piece of an answer. A few services send a list of parts in place of a text. */
const wordsIn = (content: unknown): string => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((p: { text?: unknown } | null) => (typeof p?.text === 'string' ? p.text : '')).join('') : '');

const STOPS: Record<string, Stop> = { stop: 'done', tool_calls: 'tools', function_call: 'tools', length: 'long', content_filter: 'refused' };

function read({ onText, onThinking, onTool }: Hooks): Reader {
  const calls: { index: number | undefined; call: Function }[] = [];
  const thoughts: Record<string, string> = {};
  let [text, refusal, model] = ['', '', ''];
  let reason: string | undefined;
  let usage: Record<string, any> = {};
  return {
    take(event) {
      const e = event as Record<string, any>;
      model ||= e.model ?? '';
      if (e.usage) usage = e.usage;
      const choice = e.choices?.[0];
      if (!choice) return;
      reason = choice.finish_reason || reason;
      const { refusal: no, tool_calls: some } = choice.delta ?? {};
      const content = wordsIn(choice.delta?.content);
      let shown = false;
      // Programs have two names for what a model thinks, and some use both. It goes back as it came, but is shown once.
      for (const name of ['reasoning', 'reasoning_content']) {
        const piece = choice.delta?.[name];
        if (typeof piece !== 'string' || !piece) continue;
        thoughts[name] = (thoughts[name] ?? '') + piece;
        if (!shown) onThinking?.(piece);
        shown = true;
      }
      if (content) {
        text += content;
        onText?.(content);
      }
      if (no) refusal += no;
      for (const piece of some ?? []) {
        const index: number | undefined = piece.index ?? undefined;
        const name: string = piece.function?.name ?? '';
        // Without a number a piece belongs to the last call.
        let known = index === undefined ? calls.at(-1) : calls.findLast((c) => c.index === index);
        // Some programs give every call the same number, or none, and only another id or a name.
        if (!known || (name && (piece.id ? known.call.id !== piece.id : index === undefined))) {
          known = { index, call: { id: piece.id || `call_${crypto.randomUUID().slice(0, 8)}`, type: 'function', function: { name: '', arguments: '' } } };
          calls.push(known);
        }
        const { call } = known;
        const begins = !call.function.name;
        // It can come in pieces, or whole with every piece.
        if (name !== call.function.name) call.function.name += name;
        const given = piece.function?.arguments ?? '';
        call.function.arguments += typeof given === 'string' ? given : JSON.stringify(given);
        if (begins && call.function.name) onTool?.({ id: call.id, name: call.function.name });
      }
    },
    end() {
      if (!reason) throw new Trouble('cut');
      const parsed = calls.map(({ call }) => ({ id: call.id, name: call.function.name, ...inputOf(call.function.arguments) }));
      // A history with broken JSON in it is refused by some programs.
      const sent = calls.map(({ call }, i) => ({ ...call, function: { ...call.function, arguments: Object.keys(parsed[i]!.input as object).length ? call.function.arguments : '{}' } }));
      const stop = refusal ? 'refused' : (STOPS[reason] ?? 'other');
      const cached = usage.prompt_tokens_details?.cached_tokens ?? 0;
      return {
        message: { from: 'model', text, calls: parsed, raw: { speaks: 'chat', blocks: [{ role: 'assistant', content: text, ...thoughts, ...(sent.length && { tool_calls: sent }) }] } },
        stop: stop === 'done' && calls.length ? 'tools' : stop,
        usage: { fresh: Math.max(0, (usage.prompt_tokens ?? 0) - cached), cached, answered: usage.completion_tokens ?? 0 },
        model,
        why: refusal || undefined,
      };
    },
  };
}

/** Chat completions, which Ollama, LM Studio and many others speak. Fields that not all of them know are left out. */
export const chat: Way = {
  path: '/chat/completions',
  headers: (key) => ({ 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) }),
  body: ({ model }, { system, tools, messages }) => ({
    model,
    stream: true,
    stream_options: { include_usage: true },
    messages: [{ role: 'system', content: system }, ...write(messages)],
    // Some of these programs refuse an empty list.
    ...(tools.length && { tools: tools.map(({ name, description, inputSchema }) => ({ type: 'function', function: { name, description, parameters: inputSchema } })) }),
  }),
  read,
  trouble(status, { type, code, message }) {
    const words = `${type} ${code} ${message}`;
    if (/not support (tools|function)/i.test(words)) return { kind: 'model', text: { tr: 'Bu model araç kullanamıyor, bu yüzden devrene bakamaz. Ayarlardan araç kullanabilen bir model seç.', en: 'This model cannot use tools, so it cannot look at your circuit. Choose one in the settings that can.' } };
    if (/not support (images?|vision|multimodal)|image input|\bvision\b/i.test(words)) return { kind: 'model', text: { tr: 'Bu model resimleri göremiyor. Resmi kaldır ya da resim görebilen bir model seç.', en: 'This model cannot see pictures. Take the picture off, or choose one that can.' } };
    if (/context.{0,20}(length|size|window)|too many tokens|exceeds? .{0,40}(tokens|context)/i.test(words)) return 'long';
    if (status === 401 || status === 403) return 'key';
    if (status === 402 || /insufficient_quota|billing|credit/i.test(words)) return 'money';
    if (status === 429) return 'busy';
    if (/model.{0,80}(not found|not loaded|does not exist)|model_not_found|no models? loaded/i.test(words)) return 'model';
    if (status === 404 || status === 405) return { kind: 'address', text: { tr: 'Bu adreste bir model yanıt vermiyor. Adresin sonunda çoğu zaman /v1 olur.', en: 'No model answers at this address. Most addresses end in /v1.' } };
    // One that comes in the middle of an answer is a crash of the program.
    if (status >= 500 || !status) return 'overloaded';
    return 'other';
  },
  model: ({ id }) => (typeof id === 'string' && !/embed/i.test(id) ? { id, name: id } : undefined),
};
