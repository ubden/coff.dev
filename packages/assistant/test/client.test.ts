import { afterEach, describe, expect, it, vi } from 'vitest';
import { ask, models, safeAddress, Trouble, type Message, type Photo, type Reach, type Said, type Speaks } from '../src/index.ts';
import { failure, REACH, reply, StandIn, STREAM, model } from './stand-in.ts';

const SERVICES = ['claude', 'openai', 'chat'] as const;
const TOOLS = [{ name: 'look', description: 'Looks', inputSchema: { type: 'object', properties: {} } as const }];
const said = (...messages: Message[]): Said => ({ system: 'Be short.', tools: TOOLS, messages: messages.length ? messages : [{ from: 'person', text: 'Merhaba' }] });
const trouble = async (work: Promise<unknown>): Promise<Trouble> => {
  const e = await work.then(
    () => undefined,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(Trouble);
  return e as Trouble;
};

afterEach(() => vi.useRealTimers());

describe('streams', () => {
  const LINE = { thinks: 'Şimdi düşünüyorum: ığüşöç 🔌', says: 'LED’in 220 Ω direnci yok. Ölçü: 5 V → 20 mA 🙂', calls: [{ name: 'look', input: { at: 'uno.13', why: 'çünkü "ş"\nyeni satır' } }, { name: 'look', input: {} }] };

  it.each(SERVICES)('%s: puts an answer together however it is cut', async (speaks) => {
    const text = STREAM[speaks](LINE);
    for (const size of [1, 2, 3, 5, 17, 64, 1 << 20]) {
      let [words, thoughts] = ['', ''];
      const begun: string[] = [];
      const turn = await ask(REACH[speaks], said(), { fetch: new StandIn().then(reply(text, { size })).fetch, onText: (p) => (words += p), onThinking: (p) => (thoughts += p), onTool: (c) => begun.push(c.id) });
      expect(turn).toMatchObject({ stop: 'tools', usage: { fresh: 10, cached: 0, answered: 5 }, message: { text: LINE.says, calls: LINE.calls } });
      expect([words, thoughts]).toEqual([LINE.says, LINE.thinks]);
      expect(begun).toEqual(turn.message.calls.map((c) => c.id));
      expect(new Set(begun).size).toBe(2);
    }
  });

  it.each(SERVICES)('%s: takes other ends of a line and lines that mean nothing', async (speaks) => {
    const text = `: hello\r\n\r\n${STREAM[speaks]({ says: 'a\nb' }).replaceAll('\n\n', '\r\n\r\n')}`;
    for (const size of [1, 1 << 20]) expect((await ask(REACH[speaks], said(), { fetch: new StandIn().then(reply(text, { size })).fetch })).message.text).toBe('a\nb');
  });

  it.each(SERVICES)('%s: knows an answer that broke off, wherever that was', async (speaks) => {
    const text = STREAM[speaks]({ says: 'Some words', calls: [{ name: 'look', input: { a: 1 } }] });
    const end = speaks === 'claude' ? text.indexOf('event: message_stop') : speaks === 'openai' ? text.indexOf('event: response.completed') : text.indexOf('"tool_calls"}');
    for (let at = 0; at < end; at += 97) expect((await trouble(ask(REACH[speaks], said(), { fetch: new StandIn().then(reply(text.slice(0, at))).fetch }))).kind).toBe('cut');
  });

  it('counts what came from the cache for itself', async () => {
    for (const speaks of SERVICES) expect((await ask(REACH[speaks], said(), { fetch: model(speaks, { says: 'x', tokens: { fresh: 7, cached: 900, answered: 3 } }).fetch })).usage).toEqual({ fresh: 7, cached: 900, answered: 3 });
  });

  it('gives a call of its own to every one that a program sends with the same number', async () => {
    const part = (delta: object, finish_reason: string | null = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`;
    const text = part({ tool_calls: [{ index: 0, id: 'a', function: { name: 'look', arguments: '{"n":1}' } }] }) + part({ tool_calls: [{ index: 0, id: 'b', function: { name: 'look', arguments: '{"n":2}' } }] }) + part({ tool_calls: [{ function: { name: 'look', arguments: '' } }] }) + part({}, 'stop');
    const turn = await ask(REACH.chat, said(), { fetch: new StandIn().then(reply(text)).fetch });
    expect(turn.stop).toBe('tools');
    expect(turn.message.calls.map((c) => c.input)).toEqual([{ n: 1 }, { n: 2 }, {}]);
    expect(turn.message.calls[2]!.id).toMatch(/^call_/);
  });
});

describe('what is sent', () => {
  const PHOTO: Photo = { type: 'image/jpeg', data: 'AAAA' };
  /** Asks twice: the second time with the answer to the first and the result of its tool. */
  async function twice(speaks: Speaks) {
    const stand = model(speaks, { thinks: 'Hm. ş', says: 'Let me look', calls: [{ name: 'look', input: { b: 1, a: [1.5, null] } }] }, { says: 'Done' });
    const first: Message = { from: 'person', text: 'Why?', note: '<desk>', photos: [PHOTO] };
    const { message } = await ask(REACH[speaks], said(first), { fetch: stand.fetch });
    const answer = await ask(REACH[speaks], said(first, message, { from: 'tools', results: [{ id: message.calls[0]!.id, name: 'look', text: 'An LED', photos: [{ type: 'image/png', data: 'BBBB' }] }, { id: 'other', name: 'look', text: 'no such pin', bad: true }] }), { fetch: stand.fetch });
    expect(answer.message.text).toBe('Done');
    return { asked: stand.asked, message };
  }

  it('claude: everything goes back as it came, and only the end is new', async () => {
    const { asked, message } = await twice('claude');
    const [one, two] = asked.map((a) => a.body);
    expect(asked[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(asked[0]!.headers).toEqual({ 'content-type': 'application/json', 'x-api-key': 'test-key', 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01', 'anthropic-dangerous-direct-browser-access': 'true' });
    expect(asked[0]!.init).toMatchObject({ method: 'POST', redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    expect(one).toMatchObject({ model: 'claude-opus-5-6', stream: true, thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: 'medium' }, fallbacks: 'default', cache_control: { type: 'ephemeral' }, system: [{ type: 'text', text: 'Be short.', cache_control: { type: 'ephemeral' } }] });
    expect(one.tools).toEqual([{ name: 'look', description: 'Looks', input_schema: TOOLS[0]!.inputSchema, eager_input_streaming: true }]);
    for (const old of ['temperature', 'top_p', 'tool_choice']) expect(one).not.toHaveProperty(old);
    expect(one.messages).toEqual([{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } }, { type: 'text', text: '<desk>' }, { type: 'text', text: 'Why?' }] }]);

    const { messages: _, ...head } = one;
    const { messages, ...headAgain } = two;
    expect(JSON.stringify(headAgain)).toBe(JSON.stringify(head));
    expect(JSON.stringify(messages[0])).toBe(JSON.stringify(one.messages[0]));
    expect(JSON.stringify(messages[1])).toBe(JSON.stringify({ role: 'assistant', content: message.raw.blocks }));
    expect(messages[1].content).toEqual([{ type: 'thinking', thinking: 'Hm. ş', signature: 'sig-5==' }, { type: 'text', text: 'Let me look' }, { type: 'tool_use', id: message.calls[0]!.id, name: 'look', input: { b: 1, a: [1.5, null] } }]);
    expect(messages[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: message.calls[0]!.id, content: [{ type: 'text', text: 'An LED' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'BBBB' } }] },
        { type: 'tool_result', tool_use_id: 'other', content: [{ type: 'text', text: 'no such pin' }], is_error: true },
      ],
    });
  });

  it('claude: keeps blocks it does not know, and an empty thought', async () => {
    const blocks = [{ type: 'thinking', thinking: '', signature: 'abc' }, { type: 'redacted_thinking', data: 'xyz' }, { type: 'something_new', deep: { list: [1, 'ş'] } }, { type: 'text', text: 'Hi' }];
    const events = [{ type: 'message_start', message: { usage: {} } }, ...blocks.flatMap((content_block, index) => [{ type: 'content_block_start', index, content_block }, { type: 'content_block_stop', index }]), { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }];
    const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
    expect(JSON.stringify((await ask(REACH.claude, said(), { fetch: new StandIn().then(reply(text)).fetch })).message.raw.blocks)).toBe(JSON.stringify(blocks));
  });

  it('claude: leaves out what a model began before another one took over', async () => {
    const start = [{ type: 'thinking', thinking: 'a', signature: 's1' }, { type: 'text', text: 'First ' }, { type: 'tool_use', id: 'dead', name: 'look', input: {} }, { type: 'fallback', from: { model: 'a' }, to: { model: 'b' } }, { type: 'thinking', thinking: 'b', signature: 's2' }, { type: 'text', text: 'second' }, { type: 'tool_use', id: 'live', name: 'look', input: {} }];
    const events = [{ type: 'message_start', message: { usage: {} } }, ...start.flatMap((content_block, index) => [{ type: 'content_block_start', index, content_block }, { type: 'content_block_stop', index }]), { type: 'message_delta', delta: { stop_reason: 'tool_use' } }, { type: 'message_stop' }];
    const { message } = await ask(REACH.claude, said(), { fetch: new StandIn().then(reply(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''))).fetch });
    expect(message.calls.map((c) => c.id)).toEqual(['live']);
    expect(message.raw.blocks).toEqual([start[1], start[3], start[4], start[5], start[6]]);
  });

  it('openai: everything goes back as it came, and nothing is kept there', async () => {
    const { asked, message } = await twice('openai');
    const [one, two] = asked.map((a) => a.body);
    expect(asked[0]!.url).toBe('https://api.openai.com/v1/responses');
    expect(asked[0]!.headers).toEqual({ 'content-type': 'application/json', authorization: 'Bearer test-key' });
    expect(one).toMatchObject({ store: false, stream: true, instructions: 'Be short.', reasoning: { effort: 'medium', summary: 'auto' }, tools: [{ type: 'function', name: 'look', strict: false }] });
    expect(one.input).toEqual([{ type: 'message', role: 'user', content: [{ type: 'input_image', image_url: 'data:image/jpeg;base64,AAAA', detail: 'auto' }, { type: 'input_text', text: '<desk>' }, { type: 'input_text', text: 'Why?' }] }]);
    expect(two.input.slice(0, 1)).toEqual(one.input);
    expect(JSON.stringify(two.input.slice(1, 4))).toBe(JSON.stringify(message.raw.blocks));
    expect(two.input[1]).toMatchObject({ type: 'reasoning', encrypted_content: 'locked-5' });
    expect(two.input.slice(4)).toEqual([
      { type: 'function_call_output', call_id: message.calls[0]!.id, output: [{ type: 'input_text', text: 'An LED' }, { type: 'input_image', image_url: 'data:image/png;base64,BBBB', detail: 'auto' }] },
      { type: 'function_call_output', call_id: 'other', output: 'Error: no such pin' },
    ]);
  });

  it('chat: gives thoughts back under their name, and needs no key', async () => {
    const { asked, message } = await twice('chat');
    const [one, two] = asked.map((a) => a.body);
    expect(asked[0]).toMatchObject({ url: 'http://localhost:11434/v1/chat/completions', headers: { 'content-type': 'application/json' } });
    expect(asked[0]!.headers).not.toHaveProperty('authorization');
    expect(one.messages).toEqual([{ role: 'system', content: 'Be short.' }, { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }, { type: 'text', text: '<desk>\n\nWhy?' }] }]);
    expect(two.messages[2]).toEqual({ role: 'assistant', content: 'Let me look', reasoning: 'Hm. ş', tool_calls: [{ id: message.calls[0]!.id, type: 'function', function: { name: 'look', arguments: '{"b":1,"a":[1.5,null]}' } }] });
    expect(two.messages.slice(3)).toEqual([
      { role: 'tool', tool_call_id: message.calls[0]!.id, name: 'look', content: expect.stringContaining('An LED\n(A display') },
      { role: 'tool', tool_call_id: 'other', name: 'look', content: 'Error: no such pin' },
    ]);
  });

  it('a conversation can move to another service', async () => {
    const { message } = await ask(REACH.claude, said(), { fetch: model('claude', { thinks: 'secret', says: 'I look', calls: [{ name: 'look', input: { a: 1 } }] }).fetch });
    const history = said({ from: 'person', text: 'Hi' }, message, { from: 'tools', results: [{ id: message.calls[0]!.id, name: 'look', text: 'ok' }] });
    for (const speaks of ['openai', 'chat'] as const) {
      const stand = model(speaks, { says: 'x' });
      await ask(REACH[speaks], history, { fetch: stand.fetch });
      const sent = JSON.stringify(stand.asked[0]!.body);
      expect(sent).toContain('I look');
      expect(sent).toContain(message.calls[0]!.id);
      expect(sent).not.toContain('secret');
    }
  });

  it('broken JSON is told, and goes back as something that every service takes', async () => {
    for (const speaks of SERVICES) {
      const { message, stop } = await ask(REACH[speaks], said(), { fetch: model(speaks, { calls: [{ name: 'look', input: '{"a": "half' }] }).fetch });
      expect(stop).toBe('tools');
      expect(message.calls[0]).toMatchObject({ input: {}, broken: '{"a": "half' });
      if (speaks !== 'openai') expect(JSON.stringify(message.raw.blocks)).not.toContain('half');
    }
  });
});

describe('why an answer ended', () => {
  it.each([
    ['claude', 'end_turn', 'done'], ['claude', 'stop_sequence', 'done'], ['claude', 'tool_use', 'tools'], ['claude', 'max_tokens', 'long'], ['claude', 'model_context_window_exceeded', 'full'],
    ['claude', 'pause_turn', 'pause'], ['claude', 'refusal', 'refused'], ['claude', 'schema_enforcement_failed', 'broken'], ['claude', 'server_timeout', 'other'], ['claude', 'something_new', 'other'],
    ['openai', 'max_output_tokens', 'long'], ['openai', 'content_filter', 'refused'], ['openai', 'something_new', 'other'],
    ['chat', 'stop', 'done'], ['chat', 'length', 'long'], ['chat', 'content_filter', 'refused'], ['chat', 'tool_calls', 'tools'], ['chat', 'something_new', 'other'],
  ] as const)('%s %s: %s', async (speaks, stop, mine) => {
    expect((await ask(REACH[speaks], said(), { fetch: model(speaks, { says: 'x', stop }).fetch })).stop).toBe(mine);
  });

  it('openai says no in a part of its own', async () => {
    const response = { status: 'completed', model: 'm', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'I cannot help with this.' }] }] };
    const fetch = new StandIn().then(reply(`data: ${JSON.stringify({ type: 'response.completed', response })}\n\n`)).fetch;
    expect(await ask(REACH.openai, said(), { fetch })).toMatchObject({ stop: 'refused', why: 'I cannot help with this.' });
  });
});

describe('trouble', () => {
  const NOW = { 'retry-after': '0' };
  const claude = (type: string, message = 'words', more = {}) => ({ type: 'error', error: { type, message, ...more } });
  const openai = (code: string | null, type = 'invalid_request_error', message = 'words') => ({ error: { message, type, param: null, code } });

  it.each([
    ['claude', 401, claude('authentication_error'), 'key', 1], ['claude', 403, claude('permission_error'), 'key', 1], ['claude', 401, claude('authentication_error', 'CORS requests are not allowed for this Organization'), 'cors', 1],
    ['claude', 402, claude('billing_error'), 'money', 1], ['claude', 400, claude('invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), 'money', 1],
    ['claude', 429, claude('rate_limit_error', 'x', { details: { error_code: 'enforced_spend_limit_reached' } }), 'money', 1], ['claude', 429, claude('rate_limit_error'), 'busy', 3],
    ['claude', 404, claude('not_found_error', 'model: x'), 'model', 1], ['claude', 400, claude('invalid_request_error', 'x must have data retention enabled'), 'model', 1],
    ['claude', 400, claude('invalid_request_error', 'prompt is too long: 1000001 tokens'), 'long', 1], ['claude', 413, claude('request_too_large'), 'long', 1],
    ['claude', 500, claude('api_error'), 'overloaded', 3], ['claude', 529, claude('overloaded_error'), 'overloaded', 3], ['claude', 400, claude('invalid_request_error'), 'other', 1], ['claude', 409, claude('conflict_error'), 'other', 3],
    ['openai', 401, openai('invalid_api_key'), 'key', 1], ['openai', 429, openai('insufficient_quota', 'insufficient_quota'), 'money', 1], ['openai', 429, openai('project_spend_limit_exceeded'), 'money', 1], ['openai', 429, openai('rate_limit_exceeded', 'requests'), 'busy', 3],
    ['openai', 404, openai('model_not_found'), 'model', 1], ['openai', 400, openai('context_length_exceeded'), 'long', 1], ['openai', 400, openai('invalid_prompt'), 'refused', 1], ['openai', 503, openai('server_is_overloaded', 'service_unavailable_error'), 'overloaded', 3],
    ['openai', 403, openai('unsupported_country_region_territory', 'request_forbidden', 'Country, region, or territory not supported'), 'other', 1], ['openai', 400, openai('invalid_encrypted_content'), 'other', 1],
    ['chat', 404, openai(null, 'not_found_error', 'model "x" not found, try pulling it first'), 'model', 1], ['chat', 400, openai(null, 'invalid_request_error', 'registry.ollama.ai/library/x does not support tools'), 'model', 1],
    ['chat', 400, openai(null, 'invalid_request_error', 'this model does not support images'), 'model', 1], ['chat', 400, openai(null, 'x', 'The number of tokens exceeds the context length'), 'long', 1],
    ['chat', 404, '404 page not found', 'address', 1], ['chat', 401, openai(null), 'key', 1],
  ] as const)('%s %s %j: %s', async (speaks, status, body, kind, tries) => {
    const stand = new StandIn().then(...Array.from({ length: 3 }, () => failure(status, body, NOW)));
    const { kind: mine, text } = await trouble(ask(REACH[speaks], said(), { fetch: stand.fetch }));
    expect([mine, stand.asked.length]).toEqual([kind, tries]);
    expect(text.tr.length).toBeGreaterThan(10);
    expect(text.en.length).toBeGreaterThan(10);
    expect(`${text.tr}${text.en}`).not.toMatch(/[!—]/);
  });

  it.each([
    ['claude', claude('overloaded_error'), 'overloaded'], ['claude', claude('rate_limit_error'), 'busy'],
    ['openai', { type: 'error', code: 'server_error', message: 'x', param: null }, 'overloaded'], ['openai', { type: 'response.failed', response: { status: 'failed', error: { code: 'rate_limit_exceeded', message: 'x' } } }, 'busy'],
    ['chat', { error: { message: 'model runner has unexpectedly stopped', type: 'api_error' } }, 'overloaded'],
  ] as const)('%s: an error in the middle of an answer %j', async (speaks, event, kind) => {
    const begun = STREAM[speaks]({ says: 'Some words' }).slice(0, speaks === 'chat' ? 400 : 900).split('\n\n').slice(0, -1).join('\n\n');
    expect((await trouble(ask(REACH[speaks], said(), { fetch: new StandIn().then(reply(`${begun}\n\ndata: ${JSON.stringify(event)}\n\n`)).fetch }))).kind).toBe(kind);
  });

  it('waits as long as the service says, and goes on', async () => {
    vi.useFakeTimers();
    const waits: number[] = [];
    const stand = new StandIn().then(failure(429, claude('rate_limit_error'), { 'retry-after': '7' }), failure(529, claude('overloaded_error')), reply(STREAM.claude({ says: 'Here' })));
    const work = ask(REACH.claude, said(), { fetch: stand.fetch, onWait: (s) => waits.push(s) });
    await vi.advanceTimersByTimeAsync(6900);
    expect(stand.asked.length).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(stand.asked.length).toBe(2);
    await vi.advanceTimersByTimeAsync(1100);
    expect((await work).message.text).toBe('Here');
    expect(waits[0]).toBe(7);
    expect(waits[1]).toBeGreaterThan(0.7);
  });

  it('does not ask a program on this computer again on its own', async () => {
    const stand = new StandIn().then(failure(500, openai(null, 'api_error')));
    expect((await trouble(ask(REACH.chat, said(), { fetch: stand.fetch }))).kind).toBe('overloaded');
    expect(stand.asked.length).toBe(1);
  });

  it('does not make somebody wait for minutes, but says how long it takes', async () => {
    const stand = new StandIn().then(failure(429, claude('rate_limit_error'), { 'retry-after': '1800' }));
    expect(await trouble(ask(REACH.claude, said(), { fetch: stand.fetch }))).toMatchObject({ kind: 'busy', wait: 1800, text: { tr: expect.stringContaining('30 dakika'), en: expect.stringContaining('30 minutes') } });
    expect((await trouble(ask(REACH.openai, said(), { fetch: new StandIn().then(failure(429, openai('rate_limit_exceeded'), { 'retry-after-ms': '61000', 'retry-after': '99' })).fetch }))).wait).toBe(61);
  });

  it('listens when the service says that trying again does not help', async () => {
    const stand = new StandIn().then(failure(500, claude('api_error'), { 'x-should-retry': 'false' }));
    await trouble(ask(REACH.claude, said(), { fetch: stand.fetch }));
    expect(stand.asked.length).toBe(1);
  });

  it('tells a closed door from an empty house', async () => {
    const nobody = new TypeError('Failed to fetch');
    const there = new StandIn().then(nobody, new Response(null));
    expect((await trouble(ask(REACH.chat, said(), { fetch: there.fetch }))).kind).toBe('cors');
    const [, second] = there.asked;
    expect(second).toMatchObject({ url: 'http://localhost:11434/v1/models', init: { mode: 'no-cors' }, headers: {} });
    expect((await trouble(ask(REACH.chat, said(), { fetch: new StandIn().then(nobody, nobody).fetch }))).kind).toBe('network');
    // Even this question carries no key.
    const paid = new StandIn().then(nobody, new Response(null));
    await trouble(ask(REACH.openai, said(), { fetch: paid.fetch }));
    expect(JSON.stringify(paid.asked[1])).not.toContain('test-key');
  });

  it('a line that says nothing for minutes is dead, but only with a paid service', async () => {
    vi.useFakeTimers();
    const work = trouble(ask(REACH.claude, said(), { fetch: new StandIn().then(reply(STREAM.claude({ says: 'x' }).slice(0, 300), { open: true })).fetch }));
    await vi.advanceTimersByTimeAsync(181_000);
    expect((await work).kind).toBe('cut');
    let over = false;
    const stop = new AbortController();
    const slow = trouble(ask(REACH.chat, said(), { signal: stop.signal, fetch: new StandIn().then(reply('', { open: true })).fetch })).finally(() => (over = true));
    await vi.advanceTimersByTimeAsync(900_000);
    expect(over).toBe(false);
    stop.abort();
    expect((await slow).kind).toBe('stopped');
  });

  it('stops at once: before the answer, in it, and while it waits', async () => {
    const never = () => new Promise<Response>(() => undefined);
    for (const answer of [never, reply(STREAM.claude({ says: 'x' }).slice(0, 500), { open: true }), failure(429, claude('rate_limit_error'), { 'retry-after': '50' })]) {
      const stop = new AbortController();
      const work = trouble(ask(REACH.claude, said(), { signal: stop.signal, fetch: new StandIn().then(answer).fetch }));
      setTimeout(() => stop.abort(), 20);
      expect((await work).kind).toBe('stopped');
    }
    const stand = new StandIn();
    expect((await trouble(ask(REACH.claude, said(), { signal: AbortSignal.abort(), fetch: stand.fetch }))).kind).toBe('stopped');
  });
});

describe('keys and addresses', () => {
  const SECRET = 'test-secret-of-the-person';
  const reach = (more: Partial<Reach>): Reach => ({ ...REACH.claude, key: SECRET, ...more });

  it('a key goes to its own service and nowhere else', async () => {
    for (const service of ['claude', 'openai'] as const)
      for (const address of ['https://api.example.com/v1', 'http://api.anthropic.com/v1', 'https://api.anthropic.com.example.com/v1', 'https://api.anthropic.com/v2']) {
        const stand = new StandIn();
        expect((await trouble(ask(reach({ service, address }), said(), { fetch: stand.fetch }))).kind).toBe('address');
        expect(stand.asked).toEqual([]);
      }
  });

  it('follows no redirect', async () => {
    const opaque = Object.defineProperties(new Response(null), { type: { value: 'opaqueredirect' }, ok: { value: false }, status: { value: 0 } });
    for (const answer of [opaque, new Response(null, { status: 307, headers: { location: 'https://example.com/' } })]) {
      const stand = new StandIn().then(answer);
      expect((await trouble(ask(reach({}), said(), { fetch: stand.fetch }))).kind).toBe('address');
      expect(stand.asked.length).toBe(1);
      expect(stand.asked[0]!.init.redirect).toBe('manual');
    }
  });

  it('never shows a key, even when the service repeats it', async () => {
    const words = (kind: string) => ({ error: { type: kind, code: kind, message: `Incorrect key ${SECRET} (sk-ab**********wxyz) for this` } });
    for (const [status, kind] of [[401, 'invalid_api_key'], [400, 'odd']] as const) {
      const e = await trouble(ask(reach({ service: 'openai', address: '' }), said(), { fetch: new StandIn().then(failure(status, words(kind))).fetch }));
      const all = JSON.stringify([e, e.message, e.stack, e.text, e.detail, String(e)]);
      expect(all).not.toContain(SECRET);
      expect(all).not.toContain('wxyz');
    }
    const e = await trouble(ask(reach({ service: 'openai', address: '' }), said(), { fetch: new StandIn().then(failure(400, words('odd'))).fetch }));
    expect(e.detail).toBe('Incorrect key … (…) for this');
  });

  it('does not send without a key, or with one that was copied wrong', async () => {
    for (const key of [undefined, '', 'abc def', 'anahtarş', 'a\nb']) {
      const stand = new StandIn();
      expect((await trouble(ask(reach({ key }), said(), { fetch: stand.fetch }))).kind).toBe('key');
      expect(stand.asked).toEqual([]);
    }
    expect((await trouble(ask(reach({ model: '' }), said()))).kind).toBe('model');
  });

  it('takes https, and http only near by', () => {
    for (const fine of ['https://example.com/v1/', 'http://localhost:11434/v1', 'http://127.0.0.1:1234/v1', 'http://192.168.1.20:11434/v1', 'http://10.0.0.5/v1', 'http://172.20.1.1/v1', 'http://[::1]:11434/v1', 'http://[fd00::1]/v1', 'http://school-server:11434/v1', 'http://ai.local/v1']) expect(safeAddress('other', fine)).toBe(fine.replace(/\/$/, ''));
    for (const bad of ['', 'localhost', 'http://example.com/v1', 'http://8.8.8.8/v1', 'http://172.32.0.1/v1', 'http://192.169.1.1/v1', 'http://localhost.example.com/v1', 'http://10.example.com/v1', 'https://me:word@example.com/v1', 'https://example.com/v1?key=1', 'ftp://localhost/v1', 'file:///v1', 'javascript:1', 'http://[2001:db8::1]/v1']) expect(() => safeAddress('other', bad)).toThrow(Trouble);
  });
});

describe('the list of models', () => {
  const list = (data: unknown, more = {}) => new Response(JSON.stringify({ object: 'list', data, ...more }));

  it('claude: reads all pages, and leaves out models that think in the old way', async () => {
    const adaptive = (supported: boolean) => ({ capabilities: { thinking: { supported: true, types: { adaptive: { supported } } } } });
    const stand = new StandIn().then(list([{ id: 'claude-a', display_name: 'Claude A', max_input_tokens: 1000, ...adaptive(true) }, { id: 'claude-old', display_name: 'Old', ...adaptive(false) }], { has_more: true, last_id: 'claude-old' }), list([{ id: 'claude-b', display_name: 'Claude B' }], { has_more: false }));
    expect(await models(REACH.claude, { fetch: stand.fetch })).toEqual([{ id: 'claude-a', name: 'Claude A', reads: 1000 }, { id: 'claude-b', name: 'Claude B' }]);
    expect(stand.asked.map((a) => a.url)).toEqual(['https://api.anthropic.com/v1/models?limit=1000', 'https://api.anthropic.com/v1/models?limit=1000&after_id=claude-old']);
    expect(stand.asked[0]!.init.method).toBe('GET');
  });

  it('openai: only models that hold a conversation with tools, the newest first', async () => {
    const ids = ['gpt-6-luna', 'gpt-6.3-astra', 'gpt-4o', 'gpt-realtime-2', 'text-embedding-3-large', 'whisper-1', 'gpt-image-2', 'omni-moderation-latest', 'o4-mini', 'gpt-audio', 'ft:gpt-6-luna:me::1'];
    const found = await models(REACH.openai, { fetch: new StandIn().then(list(ids.map((id, created) => ({ id, created })))).fetch });
    expect(found.map((m) => m.id)).toEqual(['ft:gpt-6-luna:me::1', 'o4-mini', 'gpt-6.3-astra', 'gpt-6-luna']);
  });

  it('local: whatever is there, also nothing', async () => {
    expect((await models(REACH.chat, { fetch: new StandIn().then(list([{ id: 'qwen3:8b' }, { id: 'nomic-embed-text' }])).fetch })).map((m) => m.name)).toEqual(['qwen3:8b']);
    expect(await models(REACH.chat, { fetch: new StandIn().then(list(null)).fetch })).toEqual([]);
    for (const page of ['<html>', '{}', 'null']) expect((await trouble(models(REACH.chat, { fetch: new StandIn().then(new Response(page)).fetch }))).kind).toBe('address');
  });
});
