import { describe, expect, it } from 'vitest';
import { ask, Conversation, Trouble, type Happening, type Message, type Said, type Speaks, type Turn } from '../src/index.ts';
import { REACH, reply, StandIn, TestDesk, type Asked } from './stand-in.ts';

/**
 * Streams written line by line after the public documentation of the services, with everything that a tidy
 * stand-in leaves out: signs of life, events of tomorrow, empty pieces, missing numbers, errors in the middle.
 */

const TOOLS = [{ name: 'look', description: 'Looks', inputSchema: { type: 'object', properties: {} } as const }];
const said = (...messages: Message[]): Said => ({ system: 'Be short.', tools: TOOLS, messages: messages.length ? messages : [{ from: 'person', text: 'Merhaba' }] });

const named = (...events: { type: string }[]): string => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const plain = (...events: unknown[]): string => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');

interface Heard {
  turn: Turn;
  text: string;
  thought: string;
  tools: string[];
}
async function hear(speaks: Speaks, stream: string): Promise<Heard> {
  const heard: Omit<Heard, 'turn'> = { text: '', thought: '', tools: [] };
  const turn = await ask(REACH[speaks], said(), { fetch: new StandIn().then(reply(stream)).fetch, onText: (p) => (heard.text += p), onThinking: (p) => (heard.thought += p), onTool: (c) => heard.tools.push(c.name) });
  return { turn, ...heard };
}
const trouble = async (speaks: Speaks, stream: string): Promise<Trouble> => {
  const e: unknown = await hear(speaks, stream).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(Trouble);
  return e as Trouble;
};
/** What goes to the service when the answer is sent back with the results of its tools. */
async function back(speaks: Speaks, turn: Turn): Promise<any> {
  const stand = new StandIn().then(new Error('nothing more'), new Error('nothing more'));
  const first: Message = { from: 'person', text: 'Merhaba' };
  await ask(REACH[speaks], said(first, turn.message, ...(turn.message.calls.length ? [{ from: 'tools' as const, results: turn.message.calls.map(({ id, name }) => ({ id, name, text: 'ok' })) }] : [])), { fetch: stand.fetch }).catch(() => undefined);
  return stand.asked[0]!.body;
}

describe('Claude, event by event', () => {
  const start = { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], model: 'claude-opus-5-6', stop_reason: null, stop_sequence: null } };
  const open = (index: number, content_block: object) => ({ type: 'content_block_start', index, content_block });
  const piece = (index: number, delta: object) => ({ type: 'content_block_delta', index, delta });
  const close = (index: number) => ({ type: 'content_block_stop', index });
  const end = (stop_reason: string, more: object = {}) => ({ type: 'message_delta', delta: { stop_reason, stop_sequence: null, ...more } });
  const over = { type: 'message_stop' };
  const ping = { type: 'ping' };

  it('takes pings anywhere, events of tomorrow, empty pieces and an answer without a usage', async () => {
    const { turn, text, thought } = await hear(
      'claude',
      named(start, ping, open(0, { type: 'thinking', thinking: '', signature: '' }), piece(0, { type: 'thinking_delta', thinking: '' }), ping, piece(0, { type: 'thinking_delta', thinking: 'Hm.', estimated_tokens: 12 }), piece(0, { type: 'thinking_delta', thinking: '' }), piece(0, { type: 'signature_delta', signature: 'abc==' }), close(0), { type: 'something_new', index: 0, delta: {} } as never, open(1, { type: 'text', text: '' }), piece(1, { type: 'text_delta', text: '' }), piece(1, { type: 'text_delta', text: 'Yes' }), piece(1, { type: 'new_delta', text: 'no' }), close(1), end('end_turn'), ping, over),
    );
    expect([text, thought, turn.stop]).toEqual(['Yes', 'Hm.', 'done']);
    expect(turn.usage).toEqual({ fresh: 0, cached: 0, answered: 0 });
    expect(turn.message.raw.blocks).toEqual([{ type: 'thinking', thinking: 'Hm.', signature: 'abc==' }, { type: 'text', text: 'Yes' }]);
  });

  it('counts the tokens of the last message_delta, which holds all of them', async () => {
    const { turn } = await hear('claude', named({ ...start, message: { ...start.message, usage: { input_tokens: 5, output_tokens: 1 } } } as never, open(0, { type: 'text', text: 'Hi' }), close(0), { type: 'message_delta', delta: {}, usage: { output_tokens: 9 } } as never, { ...end('end_turn'), usage: { input_tokens: 40, cache_creation_input_tokens: 2, cache_read_input_tokens: 100, output_tokens: 30 } } as never, over));
    expect(turn.usage).toEqual({ fresh: 42, cached: 100, answered: 30 });
    expect(turn.message.text).toBe('Hi');
  });

  it('a text without a letter does not go back, because the service takes none', async () => {
    const { turn } = await hear('claude', named(start, open(0, { type: 'text', text: '' }), close(0), open(1, { type: 'tool_use', id: 'toolu_1', name: 'look', input: {} }), piece(1, { type: 'input_json_delta', partial_json: '' }), close(1), end('tool_use'), over));
    expect((await back('claude', turn)).messages[1].content).toEqual([{ type: 'tool_use', id: 'toolu_1', name: 'look', input: {} }]);
  });

  it('a call that was never closed does not go back without its result', async () => {
    const { turn } = await hear('claude', named(start, open(0, { type: 'text', text: '' }), piece(0, { type: 'text_delta', text: 'I look.' }), close(0), open(1, { type: 'tool_use', id: 'toolu_1', name: 'look', input: {} }), piece(1, { type: 'input_json_delta', partial_json: '{"a":' }), end('max_tokens'), over));
    expect(turn).toMatchObject({ stop: 'long', message: { calls: [] } });
    expect((await back('claude', turn)).messages[1].content).toEqual([{ type: 'text', text: 'I look.' }]);
  });

  it('takes an input that came whole with the beginning of the call', async () => {
    const { turn } = await hear('claude', named(start, open(0, { type: 'tool_use', id: 'toolu_1', name: 'look', input: { a: 1 } }), close(0), end('tool_use'), over));
    expect(turn.message.calls).toEqual([{ id: 'toolu_1', name: 'look', input: { a: 1 } }]);
  });

  it.each(['"text"', '[1]', '7', 'true'])('an input that is no object (%s) is broken, and an object goes back', async (raw) => {
    const { turn } = await hear('claude', named(start, open(0, { type: 'tool_use', id: 'toolu_1', name: 'look', input: {} }), piece(0, { type: 'input_json_delta', partial_json: raw }), close(0), end('tool_use'), over));
    expect(turn.message.calls).toEqual([{ id: 'toolu_1', name: 'look', input: {}, broken: raw }]);
    expect((await back('claude', turn)).messages[1].content[0].input).toEqual({});
  });

  it('an error in the middle ends it, also of a kind nobody knows yet', async () => {
    const begun = named(start, open(0, { type: 'text', text: '' }), piece(0, { type: 'text_delta', text: 'Hal' }));
    expect((await trouble('claude', begun + named({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } as never))).kind).toBe('overloaded');
    expect((await trouble('claude', begun + named({ type: 'error', error: { type: 'new_error', message: 'Strange' }, request_id: 'req_1' } as never)))).toMatchObject({ kind: 'other', detail: 'Strange' });
  });

  it('a refusal may come without a reason', async () => {
    const { turn } = await hear('claude', named(start, open(0, { type: 'tool_use', id: 'toolu_1', name: 'look', input: {} }), piece(0, { type: 'input_json_delta', partial_json: '{"a"' }), end('refusal', { stop_details: null }), over));
    expect(turn).toMatchObject({ stop: 'refused', why: undefined });
  });

  it('knows who took over, and sends back what the documentation asks for', async () => {
    const fallback = { type: 'fallback', from: { model: 'claude-opus-5-6' }, to: { model: 'claude-opus-4-8' }, trigger: { type: 'refusal', category: 'cyber' } };
    const { turn } = await hear(
      'claude',
      named(start, open(0, { type: 'thinking', thinking: '', signature: '' }), piece(0, { type: 'signature_delta', signature: 'one' }), close(0), open(1, { type: 'text', text: '' }), piece(1, { type: 'text_delta', text: 'First. ' }), close(1), open(2, { type: 'tool_use', id: 'toolu_1', name: 'look', input: {} }), close(2), open(3, fallback), close(3), open(4, { type: 'thinking', thinking: '', signature: '' }), piece(4, { type: 'signature_delta', signature: 'two' }), close(4), open(5, { type: 'text', text: '' }), piece(5, { type: 'text_delta', text: 'Second.' }), close(5), end('end_turn'), over),
    );
    expect(turn.message).toMatchObject({ text: 'First. Second.', calls: [] });
    expect((await back('claude', turn)).messages[1].content.map((b: { type: string }) => b.type)).toEqual(['text', 'fallback', 'thinking', 'text']);
    expect(turn.model).toBe('claude-opus-4-8');
  });
});

describe('OpenAI, event by event', () => {
  const created = { type: 'response.created', sequence_number: 0, response: { id: 'resp_1', object: 'response', status: 'in_progress', error: null, output: [], usage: null } };
  const usage = { input_tokens: 10, input_tokens_details: { cached_tokens: 4 }, output_tokens: 6, output_tokens_details: { reasoning_tokens: 2 } };
  const done = (output: object[], more: object = {}) => ({ type: 'response.completed', response: { id: 'resp_1', object: 'response', status: 'completed', error: null, incomplete_details: null, model: 'gpt-6.3-astra-2026-11-01', output, usage, ...more } });
  const words = { id: 'msg_1', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', annotations: [], text: 'Yes' }] };

  it('takes events it does not know, a null for the usage and pieces without a word', async () => {
    const { turn, text } = await hear('openai', named(created, { type: 'response.in_progress', response: created.response } as never, { type: 'keepalive', sequence_number: 1 } as never, { type: 'response.output_item.added', output_index: 0, item: { ...words, content: [] } } as never, { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'Yes', obfuscation: 'x7' } as never, { type: 'response.output_text.delta', output_index: 0 } as never, { type: 'response.new.thing', delta: 'no' } as never, done([words], { usage: null })));
    expect([text, turn.stop, turn.usage]).toEqual(['Yes', 'done', { fresh: 0, cached: 0, answered: 0 }]);
  });

  it('puts the answer together from its items when the end holds none', async () => {
    const thought = { id: 'rs_1', type: 'reasoning', summary: [], encrypted_content: 'locked' };
    const call = { id: 'fc_1', type: 'function_call', status: 'completed', call_id: 'call_1', name: 'look', arguments: '{"a":1}' };
    const { turn, tools } = await hear('openai', named(created, { type: 'response.output_item.done', output_index: 1, item: call } as never, { type: 'response.output_item.done', output_index: 0, item: thought } as never, { type: 'response.output_item.added', output_index: 1, item: { ...call, arguments: '' } } as never, done([])));
    expect(turn).toMatchObject({ stop: 'tools', message: { calls: [{ id: 'call_1', name: 'look', input: { a: 1 } }] } });
    expect(tools).toEqual(['look']);
    const sent = await back('openai', turn);
    expect(sent.input.slice(1)).toEqual([thought, call, { type: 'function_call_output', call_id: 'call_1', output: 'ok' }]);
    expect(sent.store).toBe(false);
  });

  it('a message without parts is none', async () => {
    expect((await hear('openai', named(created, done([{ id: 'msg_1', type: 'message', role: 'assistant', status: 'completed' }, words])))).turn.message.text).toBe('Yes');
  });

  it('knows both forms of an error in the middle', async () => {
    expect((await trouble('openai', named(created, { type: 'error', code: 'rate_limit_exceeded', message: 'Slow down', param: null, sequence_number: 3 } as never))).kind).toBe('busy');
    expect((await trouble('openai', named(created, { type: 'response.failed', response: { id: 'resp_1', status: 'failed', error: { code: 'server_error', message: 'Broken' }, output: [] } } as never))).kind).toBe('overloaded');
  });
});

describe('programs on this computer, piece by piece', () => {
  const part = (delta: object, finish_reason: string | null = null, more: object = {}) => ({ id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1, model: 'qwen', system_fingerprint: 'fp_x', choices: [{ index: 0, delta, logprobs: null, finish_reason }], ...more });
  const END = 'data: [DONE]\n\n';
  const calls = (...tool_calls: object[]) => part({ tool_calls });

  it('LM Studio: a call in pieces, where only the first one has an id and a name', async () => {
    const f = (args: string) => calls({ index: 0, function: { arguments: args }, id: null, type: null });
    const { turn, tools } = await hear('chat', plain(part({ role: 'assistant', content: null }), calls({ index: 0, id: '814890118', type: 'function', function: { name: 'look', arguments: '' } }), f('{"'), f('a'), f('": 1}'), part({}, 'tool_calls')) + END);
    expect(turn.message.calls).toEqual([{ id: '814890118', name: 'look', input: { a: 1 } }]);
    expect(tools).toEqual(['look']);
  });

  it('a call without a number goes on with the call before it', async () => {
    const { turn } = await hear('chat', plain(calls({ id: 'a', type: 'function', function: { name: 'look', arguments: '{"n"' } }), calls({ function: { arguments: ':1}' } }), calls({ id: 'b', type: 'function', function: { name: 'look', arguments: '' } }), calls({ id: 'b', function: { arguments: '{"n":2}' } }), part({}, 'tool_calls')) + END);
    expect(turn.message.calls).toEqual([{ id: 'a', name: 'look', input: { n: 1 } }, { id: 'b', name: 'look', input: { n: 2 } }]);
  });

  it('a name that comes again with every piece is still one name', async () => {
    const { turn } = await hear('chat', plain(calls({ index: 0, id: 'a', function: { name: 'look', arguments: '{"n"' } }), calls({ index: 0, id: 'a', function: { name: 'look', arguments: ':1}' } }), part({}, 'tool_calls')) + END);
    expect(turn.message.calls).toEqual([{ id: 'a', name: 'look', input: { n: 1 } }]);
  });

  it('Ollama: whole calls in one piece, thoughts under "reasoning", and the usage behind the end', async () => {
    const { turn, thought } = await hear('chat', plain(part({ role: 'assistant', content: '', reasoning: 'Hm' }), part({ role: 'assistant', content: '', reasoning: '.' }), part({ role: 'assistant', content: '', tool_calls: [{ id: 'call_x', index: 0, type: 'function', function: { name: 'look', arguments: '{}' } }, { id: 'call_y', index: 1, type: 'function', function: { name: 'look', arguments: '{"a":2}' } }] }), part({ role: 'assistant', content: '' }, 'tool_calls'), { ...part({}), choices: [], usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 } }) + END);
    expect(thought).toBe('Hm.');
    expect(turn).toMatchObject({ stop: 'tools', usage: { fresh: 9, cached: 0, answered: 3 }, message: { calls: [{ id: 'call_x', input: {} }, { id: 'call_y', input: { a: 2 } }] } });
  });

  it('shows a thought once when a program sends it under both names', async () => {
    expect((await hear('chat', plain(part({ reasoning: 'Hm', reasoning_content: 'Hm' }), part({ content: 'Yes' }), part({}, 'stop')) + END)).thought).toBe('Hm');
  });

  it('takes an answer without a usage, with a null in its place, and more from the cache than was read', async () => {
    expect((await hear('chat', plain(part({ content: 'Yes' }, null, { usage: null }), part({}, 'stop')))).turn).toMatchObject({ stop: 'done', usage: { fresh: 0, cached: 0, answered: 0 } });
    expect((await hear('chat', plain(part({ content: 'Yes' }), part({}, 'stop', { usage: { prompt_tokens: 5, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 8 } } })))).turn.usage.fresh).toBe(0);
    expect((await hear('chat', plain(part({ content: 'Yes' }), part({}, 'stop', { usage: { prompt_tokens: 5, completion_tokens: 1, prompt_tokens_details: null } })))).turn.usage).toEqual({ fresh: 5, cached: 0, answered: 1 });
  });

  it('the end counts, also when an empty one comes behind it', async () => {
    expect((await hear('chat', plain(part({ content: 'Yes' }, ''), part({}, 'stop'), part({}, '')) + END)).turn.stop).toBe('done');
  });

  it('reads a text that comes as a list of parts', async () => {
    const { turn, text } = await hear('chat', plain(part({ content: [{ type: 'text', text: 'Ye' }] }), part({ content: [{ type: 'thinking', thinking: [] }, { type: 'text', text: 's' }] }), part({}, 'stop')) + END);
    expect([text, turn.message.text]).toEqual(['Yes', 'Yes']);
  });

  it('an error in the middle, as each of them writes it', async () => {
    const begun = plain(part({ content: 'Hal' }));
    expect(await trouble('chat', begun + plain({ error: 'an error was encountered while running the model' }))).toMatchObject({ kind: 'overloaded', detail: 'an error was encountered while running the model' });
    expect(await trouble('chat', `${begun}event: error\n${plain({ error: { message: 'The model has crashed without additional information.' } })}`)).toMatchObject({ kind: 'overloaded' });
    expect(await trouble('chat', begun + plain({ error: { message: 'Trying to keep the first 5000 tokens when context the overflows. However, the model is loaded with context length of only 4096 tokens' } }))).toMatchObject({ kind: 'long' });
  });
});

describe('any service', { timeout: 60_000 }, () => {
  it.each(['claude', 'openai', 'chat'] as const)('%s: something that is no event is a trouble and not a crash', async (speaks) => {
    for (const odd of ['null', '5', '"text"', '[]']) expect((await trouble(speaks, `data: ${odd}\n\n`)).kind).toBe('cut');
  });

  it('the last event counts, also without an empty line behind it', async () => {
    const stream = plain({ choices: [{ delta: { content: 'Yes' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] });
    for (const end of [1, 2]) expect((await hear('chat', stream.slice(0, -end))).turn.message.text).toBe('Yes');
  });

  it.each(['claude', 'openai', 'chat'] as const)('%s: a tool that is given a text in place of an object says so, and the conversation goes on', async (speaks) => {
    const events: Happening[] = [];
    const first = {
      claude: named({ type: 'message_start', message: { model: 'm' } } as never, { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't1', name: 'read_circuit', input: {} } } as never, { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '"all"' } } as never, { type: 'content_block_stop', index: 0 } as never, { type: 'message_delta', delta: { stop_reason: 'tool_use' } } as never, { type: 'message_stop' }),
      openai: named({ type: 'response.completed', response: { status: 'completed', output: [{ type: 'function_call', id: 'f', call_id: 't1', name: 'read_circuit', arguments: '"all"' }] } } as never),
      chat: plain({ choices: [{ delta: { tool_calls: [{ index: 0, id: 't1', function: { name: 'read_circuit', arguments: '"all"' } }] } }] }, { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }),
    }[speaks];
    const second = { claude: named({ type: 'message_start', message: { model: 'm' } } as never, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'Sorry' } } as never, { type: 'content_block_stop', index: 0 } as never, { type: 'message_delta', delta: { stop_reason: 'end_turn' } } as never, { type: 'message_stop' }), openai: named({ type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Sorry' }] }] } } as never), chat: plain({ choices: [{ delta: { content: 'Sorry' }, finish_reason: 'stop' }] }) }[speaks];
    const stand = new StandIn().then((_: Asked) => reply(first), (_: Asked) => reply(second));
    const talk = new Conversation({ role: 'ask', desk: new TestDesk(), reach: () => REACH[speaks], fetch: stand.fetch, onEvent: (e) => events.push(e) });
    expect(await talk.say('Hi')).toBe('done');
    expect(events.find((e) => e.type === 'done')).toMatchObject({ bad: true, text: '{"INVALID_JSON":"\\"all\\""}' });
    const sent = JSON.stringify(stand.asked[1]!.body);
    if (speaks === 'claude') expect(stand.asked[1]!.body.messages[1].content[0].input).toEqual({});
    if (speaks === 'chat') expect(sent).toContain('"arguments":"{}"');
  });
});
