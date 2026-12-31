import { inputOf, type Hooks, type Message, type Photo, type Reader, type Stop, type Way } from './messages.ts';
import { OTHER_KEY, Trouble } from './trouble.ts';

type Item = Record<string, any> & { type: string };

const image = ({ type, data }: Photo): Item => ({ type: 'input_image', image_url: `data:${type};base64,${data}`, detail: 'auto' });
const text = (words: string): Item => ({ type: 'input_text', text: words });

function write(m: Message): Item[] {
  if (m.from === 'person') return [{ type: 'message', role: 'user', content: [...(m.photos ?? []).map(image), ...[m.note, m.text].filter((w) => w?.trim()).map((w) => text(w!))] }];
  if (m.from === 'tools')
    return m.results.map((r) => {
      const words = r.bad ? `Error: ${r.text}` : r.text;
      return { type: 'function_call_output', call_id: r.id, output: r.photos?.length ? [text(words), ...r.photos.map(image)] : words };
    });
  if (m.raw.speaks === 'openai') return m.raw.blocks as Item[];
  return [...(m.text.trim() ? [{ type: 'message', role: 'assistant', content: m.text }] : []), ...m.calls.map(({ id, name, input }) => ({ type: 'function_call', call_id: id, name, arguments: JSON.stringify(input) }))];
}

function read({ onText, onThinking, onTool }: Hooks): Reader {
  const items: Item[] = [];
  let answer: Record<string, any> | undefined;
  let refusal = '';
  let summary = '';
  return {
    take(event) {
      const e = event as Record<string, any>;
      switch (e.type) {
        case 'response.output_item.added':
          if (e.item?.type === 'function_call') onTool?.({ id: e.item.call_id, name: e.item.name });
          return;
        case 'response.output_item.done':
          items[e.output_index] = e.item;
          return;
        case 'response.output_text.delta':
          return e.delta ? onText?.(e.delta) : undefined;
        case 'response.refusal.delta':
          refusal += e.delta ?? '';
          return;
        case 'response.reasoning_summary_text.delta':
          if (!e.delta) return;
          // Each part of the summary is a paragraph of its own.
          if (summary && summary !== `${e.output_index} ${e.summary_index}`) onThinking?.('\n\n');
          summary = `${e.output_index} ${e.summary_index}`;
          return onThinking?.(e.delta);
        case 'response.completed':
        case 'response.incomplete':
          answer = e.response;
      }
    },
    end() {
      if (!answer) throw new Trouble('cut');
      const whole: Item[] = answer.output?.length ? answer.output : items.filter(Boolean);
      const calls = whole.filter((i) => i.type === 'function_call').map((i) => ({ id: i.call_id as string, name: i.name as string, ...inputOf(i.arguments ?? '') }));
      const parts = whole.flatMap((i) => (i.type === 'message' ? ((i.content ?? []) as Item[]) : []));
      const refused = parts.find((p) => p.type === 'refusal')?.refusal ?? (refusal || undefined);
      const reason = answer.status === 'incomplete' ? answer.incomplete_details?.reason : undefined;
      const stop: Stop = refused !== undefined || reason === 'content_filter' ? 'refused' : reason === 'max_output_tokens' ? 'long' : answer.status === 'incomplete' ? 'other' : calls.length ? 'tools' : 'done';
      const { input_tokens = 0, output_tokens = 0, input_tokens_details: { cached_tokens = 0 } = {} } = answer.usage ?? {};
      return {
        message: { from: 'model', text: parts.flatMap((p) => (p.type === 'output_text' ? p.text : [])).join(''), calls, raw: { speaks: 'openai', blocks: whole } },
        stop,
        usage: { fresh: Math.max(0, input_tokens - cached_tokens), cached: cached_tokens, answered: output_tokens },
        model: answer.model ?? '',
        why: refused,
      };
    },
  };
}

/** Limits of money, as the service calls them. Waiting does not help against these. */
const MONEY = /insufficient_quota|credit_balance|spend_limit|usage_limit|billing/;
/** Names in the list of models that hold no conversation with tools, or do not think before they answer. */
const OTHERS = /embedding|audio|realtime|live|image|transcribe|translate|whisper|tts|moderation|instruct|search|chat-latest|dall|sora|babbage|davinci|gpt-[34]|codex-mini/;

/** The Responses API of OpenAI. Its own models only take tools together with thinking here, not in the older chat completions. */
export const openai: Way = {
  path: '/responses',
  headers: (key) => ({ 'content-type': 'application/json', authorization: `Bearer ${key ?? ''}` }),
  body: ({ model, effort }, { system, tools, messages }) => ({
    model,
    stream: true,
    // Nothing of the conversation stays with the service. What it thought comes back to us locked, and goes back with the next question.
    store: false,
    reasoning: { effort, summary: 'auto' },
    instructions: system,
    tools: tools.map(({ name, description, inputSchema }) => ({ type: 'function', name, description, parameters: inputSchema, strict: false })),
    input: messages.flatMap(write),
  }),
  read,
  trouble(status, { type, code, message }) {
    const words = `${type} ${code}`;
    if (status === 401 || /invalid_api_key|authentication/.test(words)) return 'key';
    if (/encrypted_content/.test(words)) return OTHER_KEY;
    if (status === 402 || MONEY.test(words)) return 'money';
    if (status === 429 || /rate_limit|slow_down/.test(words)) return 'busy';
    if (/context_length_exceeded|string_above_max_length/.test(words) || status === 413) return 'long';
    if (/invalid_prompt|content_policy|policy_violation/.test(words)) return 'refused';
    if (status === 404 || /model_not_found/.test(words)) return 'model';
    if (status === 403 && /country|region|territory/i.test(message)) return { kind: 'other', text: { tr: 'OpenAI bulunduğun ülkede hizmet vermiyor.', en: 'OpenAI does not serve the country you are in.' } };
    if (status === 403) return 'key';
    if (status >= 500 || /server_error|overloaded|service_unavailable/.test(words)) return 'overloaded';
    return 'other';
  },
  model: ({ id, created }) => (typeof id === 'string' && /^(ft:)?(gpt-|o\d)/.test(id) && !OTHERS.test(id) ? { id, name: id, ...(typeof created === 'number' && { made: created }) } : undefined),
};
