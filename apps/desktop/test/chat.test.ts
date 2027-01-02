import * as assistant from '@coff/assistant';
import type { Role } from '@coff/assistant';
import type { Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { failure, model, REACH, reply, StandIn, STREAM, TestDesk, type Asked, type Line } from '../../../packages/assistant/test/stand-in.ts';
import { backOf, Chat, chatText, MOST_PHOTOS, type Part, type Reply } from '../src/assistant/chat.ts';

const LAMP = { parts: { uno: 'arduino/uno-r3', r1: { part: 'generic/resistor', props: { ohms: 220 } }, led: 'generic/led-5mm' }, wires: [['uno.13', 'r1.1'], ['r1.2', 'led.A'], ['led.K', 'uno.GND']] };
const PLAN = { title: 'A lamp', steps: [{ title: 'Place the parts', why: 'They are needed' }, { title: 'Draw the wires' }] };
const call = (name: string, input: object = {}) => ({ name, input });
const PHOTO = { type: 'image/jpeg', data: '/9j/' } as const;

function open(stand: StandIn, { role = 'build' as Role, load = async () => undefined as void } = {}) {
  const desk = new TestDesk();
  const at = { place: 'one', to: 'claude', windows: [] as unknown[] };
  const chat = new Chat({ load: async () => (await load(), { ...assistant, desk }), project: () => desk.now, restore: (p) => (desk.now = p), reach: async () => REACH.claude, role: () => role, place: () => at.place, to: () => at.to, board: ({ board, what }) => void at.windows.push([board, what]), fetch: stand.fetch });
  const send = (text: string) => {
    chat.write(text);
    return chat.send();
  };
  const last = () => chat.now.entries.findLast((e): e is Reply => e.kind === 'reply')!;
  const shown = () => last().parts.map((p: Part) => (p.kind === 'text' ? p.text : p.kind === 'tool' ? `${p.state}: ${p.line.en}` : p.kind));
  /** Waits until something is as it should be. */
  const until = async (yes: () => boolean) => {
    for (let i = 0; i < 400 && !yes(); i++) await new Promise((r) => setTimeout(r, 5));
    expect(yes()).toBe(true);
  };
  return { chat, desk, at, send, last, shown, until };
}
/** An answer that begins and never ends. */
const endless = ({ init }: Asked) => reply(STREAM.claude({ says: 'A long answer' }).split('event: message_delta')[0]!, { size: 60, open: true, signal: init.signal });

describe('the chat', { timeout: 60_000 }, () => {
  it('shows what the person asks, what the assistant does and what it says', async () => {
    const { chat, desk, send, shown, last } = open(model('claude', { thinks: 'Hm.', says: 'I build it.', calls: [call('write_circuit', LAMP)], tokens: { fresh: 100, answered: 20 } }, { says: 'It is done.', tokens: { fresh: 10, answered: 5 } }));
    expect(await send('  An LED please ')).toBe('sent');
    expect(chat.now.entries.map((e) => e.kind)).toEqual(['question', 'reply']);
    expect(chat.now.entries[0]).toMatchObject({ text: 'An LED please' });
    expect(shown()).toEqual(['thinking', 'I build it.', 'done: Placed 3 parts, drew 3 wires', 'It is done.']);
    expect(last().parts[2]).toMatchObject({ input: LAMP, told: expect.stringContaining('On the desk now: 3 parts') });
    expect(chat.now).toMatchObject({ busy: false, draft: '', sentTo: 'claude', usage: { fresh: 110, answered: 25 } });
    expect(last()).toMatchObject({ end: 'done', place: 'one', before: { items: [] }, mixed: false });
    expect(last().after).toBe(desk.now);
  });

  it('sends nothing without words, and carries out a command that stands alone', async () => {
    const stand = new StandIn();
    const { chat, send } = open(stand);
    expect([await send('  '), await send('/teach'), await send('/plan ')]).toEqual(['empty', 'empty', 'empty']);
    expect(chat.now).toMatchObject({ role: 'build', draft: '/plan ', entries: [] });
    expect(stand.asked).toEqual([]);
  });

  it('begins a new conversation with another role, and says so', async () => {
    const stand = model('claude', { says: 'one' }, { says: 'two' }, { says: 'three' });
    const { chat, send } = open(stand, { role: 'ask' });
    await send('first');
    await send('/build second');
    expect(chat.now.entries.map((e) => e.kind)).toEqual(['question', 'reply', 'line', 'question', 'reply']);
    expect(chat.now).toMatchObject({ role: 'build', usage: { fresh: 10 } });
    expect(stand.asked[1]!.body.messages).toHaveLength(1);
    expect(JSON.stringify(stand.asked[1]!.body.messages)).not.toContain('/build');
    // The same role goes on.
    await send('/build third');
    expect(stand.asked[2]!.body.messages).toHaveLength(3);
    chat.fresh();
    expect(chat.now).toMatchObject({ entries: [], role: 'build', usage: { fresh: 0 } });
  });

  it('shows a plan, waits, and takes words that are no yes as a wish', async () => {
    const stand = model('claude', { calls: [call('show_plan', PLAN)] }, { calls: [call('show_plan', PLAN)] }, { calls: [call('write_circuit', LAMP)] }, { says: 'Done' });
    const { chat, desk, send, until, last } = open(stand);
    const over = send('/plan a lamp');
    await until(() => chat.now.card !== undefined);
    const first = chat.now.card;
    expect(desk.now.items).toEqual([]);
    expect(await send('without a resistor')).toBe('sent');
    await until(() => chat.now.card !== undefined && chat.now.card !== first);
    chat.answer({ yes: true });
    await over;
    const cards = last().parts.filter((p) => p.kind === 'card');
    expect(cards.map((c) => c.answer)).toEqual([{ yes: false, words: 'without a resistor' }, { yes: true }]);
    expect(desk.now.items).toHaveLength(3);
    expect(stand.asked[0]!.body.messages[0].content[0].text).toContain('wants a plan first');
  });

  it('opens the window for real boards only after a yes, clicked or typed', async () => {
    const prepare = (what: string) => ({ calls: [call('prepare_loading', { why: 'The lamp goes onto the Uno.', what })] });
    const { chat, at, send, until } = open(model('claude', { calls: [call('write_circuit', LAMP)] }, { says: 'Built' }, prepare('save'), prepare('save'), prepare('look'), { says: 'It is open' }));
    await send('a lamp');
    const over = send('/load');
    // A command alone only changes the role.
    expect(await over).toBe('empty');
    expect(chat.now.role).toBe('load');
    const asked = send('onto my Uno');
    const next = async (before?: string) => (await until(() => chat.now.card !== undefined && chat.now.card !== before), chat.now.card);
    const first = await next();
    expect(at.windows).toEqual([]);
    chat.answer({ yes: false });
    const second = await next(first);
    expect(at.windows).toEqual([]);
    await send('yes');
    expect(at.windows).toEqual([['uno', 'save']]);
    await next(second);
    chat.answer({ yes: true });
    await asked;
    expect(at.windows).toEqual([['uno', 'save'], ['uno', 'look']]);
  });

  it('stops, with a card open too, and goes on', async () => {
    const { chat, send, until, last, shown } = open(model('claude', { calls: [call('show_plan', PLAN)] }, { says: 'Here I am' }));
    const over = send('a lamp');
    await until(() => chat.now.card !== undefined);
    chat.stop();
    await over;
    expect(last()).toMatchObject({ end: 'stopped', parts: [{ kind: 'tool', state: 'bad' }, { kind: 'card', answer: 'gone' }] });
    expect(chat.now).toMatchObject({ busy: false, card: undefined });
    await chat.again();
    expect(shown()).toEqual(['Here I am']);
  });

  it('can be stopped before the package is there, and asks the question later', async () => {
    let come: () => void = () => undefined;
    const waits = new Promise<void>((r) => (come = r));
    const stand = model('claude', { says: 'Hello' });
    const { chat, send, last, shown } = open(stand, { load: () => waits });
    const over = send('Hi');
    chat.stop();
    come();
    await over;
    expect(last()).toMatchObject({ end: 'stopped', parts: [] });
    expect(stand.asked).toEqual([]);
    await chat.again();
    expect(shown()).toEqual(['Hello']);
    expect(chat.now.entries.map((e) => e.kind)).toEqual(['question', 'reply']);
    expect(stand.asked[0]!.body.messages[0].content.at(-1).text).toBe('Hi');
  });

  it('says when the package did not arrive, and tries again', async () => {
    let fails = true;
    const { chat, send, last, shown } = open(model('claude', { says: 'Hello' }), {
      load: async () => {
        if (fails) throw new Error('no file');
      },
    });
    await send('Hi');
    expect(last()).toMatchObject({ end: 'trouble', trouble: { kind: 'network', detail: 'no file' } });
    fails = false;
    await chat.again();
    expect(shown()).toEqual(['Hello']);
  });

  it('forgets what the model takes back, but not what a tool did', async () => {
    const text = STREAM.claude({ says: 'Half an answer' });
    const { send, last, shown } = open(new StandIn().then(reply(STREAM.claude({ says: 'First', calls: [call('read_circuit')] })), reply(text.slice(0, text.indexOf('content_block_stop')))));
    await send('?');
    expect(shown()).toEqual(['First', 'done: Looked at the desk, it is empty']);
    expect(last().trouble).toMatchObject({ kind: 'cut', text: { en: expect.stringContaining('broke off') } });
  });

  it('gives a refused question back to the field', async () => {
    const { chat, send } = open(model('claude', { says: 'I cann', stop: 'refusal' }));
    await send('something');
    expect(chat.now).toMatchObject({ draft: 'something', busy: false });
  });

  it('lets a conversation that was left alone say nothing more', async () => {
    const { chat, desk, send, until, last } = open(new StandIn().then(endless, reply(STREAM.claude({ says: 'New' }))));
    void send('one');
    await until(() => last().parts.length > 0);
    chat.fresh();
    await send('two');
    expect(chat.now.entries.map((e) => e.kind)).toEqual(['question', 'reply']);
    expect(last().parts).toEqual([{ kind: 'text', text: 'New' }]);
    expect(desk.now.items).toEqual([]);
  });

  it('puts questions into the field and sends none of them', async () => {
    const stand = model('claude', { says: 'ok' });
    const { chat, send } = open(stand, { role: 'ask' });
    chat.suggest('The LED has no resistor', 'find', '/fault');
    expect(chat.now).toMatchObject({ open: true, role: 'find', draft: 'The LED has no resistor' });
    // Another click takes the place of the first, words of the person stay.
    chat.suggest('No ground', 'find', '/fault');
    expect(chat.now.draft).toBe('No ground');
    chat.write('My own words');
    chat.suggest('No ground', 'find', '/fault');
    expect(chat.now.draft).toBe('My own words\nNo ground');
    await send('go');
    chat.suggest('A lamp', 'build', '/build');
    expect(chat.now).toMatchObject({ role: 'find', draft: '/build A lamp' });
    expect(stand.asked).toHaveLength(1);
  });

  it('takes a few pictures and sends them once', async () => {
    const stand = model('claude', { says: 'ok' });
    const { chat, send } = open(stand);
    expect(chat.addPhotos([PHOTO, { ...PHOTO }])).toBe(0);
    expect(chat.addPhotos([PHOTO, PHOTO, PHOTO])).toBe(5 - MOST_PHOTOS);
    chat.dropPhoto(chat.now.photos[1]!);
    expect(await send('')).toBe('sent');
    expect(JSON.stringify(stand.asked[0]!.body).match(/"image"/g)).toHaveLength(3);
    expect(chat.now.photos).toEqual([]);
  });
});

describe('taking an answer back', () => {
  const build: Line[] = [{ calls: [call('write_circuit', LAMP)] }, { calls: [call('write_circuit', { name: 'Lamp' })] }, { says: 'x' }];

  it('takes back everything of one answer, and tells the model', async () => {
    const stand = model('claude', ...build, { says: 'ok' });
    const { chat, desk, send, last } = open(stand);
    const empty = desk.now;
    await send('a lamp');
    expect(backOf(last(), desk.now, 'one')).toBe('whole');
    expect(backOf(last(), desk.now, 'two')).toBeUndefined();
    chat.takeBack(last().id);
    expect(desk.now).toBe(empty);
    expect(backOf(last(), desk.now, 'one')).toBe('done');
    // Whoever undoes that can take it back once more.
    expect(backOf(last(), last().after!, 'one')).toBe('whole');
    await send('and now?');
    expect(stand.asked.at(-1)!.body.messages.at(-1).content[0].text).toContain('took your last changes back');
  });

  it('knows when something of the person would go with it', async () => {
    const { desk, send, last } = open(model('claude', ...build));
    await send('a lamp');
    expect(last().mixed).toBe(false);
    expect(backOf(last(), { ...desk.now, name: 'Mine' }, 'one')).toBe('mixed');
  });

  it('knows when the person did something in between', async () => {
    const { chat, desk, send, last } = open(model('claude', ...build));
    let moved = false;
    chat.subscribe(() => {
      if (moved || chat.now.entries.at(-1)?.kind !== 'reply' || last().parts.length < 2) return;
      moved = true;
      desk.now = { ...desk.now, items: desk.now.items.map((p) => (p.uid === 'led' ? { ...p, at: [300, 0] } : p)) } as Project;
    });
    await send('a lamp');
    expect(desk.now).toMatchObject({ name: 'Lamp' });
    expect(desk.now.items.find((p) => p.uid === 'led')!.at).toEqual([300, 0]);
    expect(last().mixed).toBe(true);
    expect(backOf(last(), desk.now, 'one')).toBe('mixed');
  });

  it('has nothing to take back where nothing changed', async () => {
    const { desk, send, last } = open(model('claude', { says: 'x' }));
    await send('?');
    expect(backOf(last(), desk.now, 'one')).toBeUndefined();
  });

  it('does not touch a circuit that was opened meanwhile', async () => {
    const { chat, desk, at, send, last } = open(model('claude', ...build));
    chat.subscribe(() => {
      if (chat.now.entries.at(-1)?.kind === 'reply' && last().parts.length) at.place = 'two';
    });
    await send('a lamp');
    expect(desk.now.items).toEqual([]);
    expect(last().end).toBe('stopped');
    at.place = 'one';
  });

  it('stops when another circuit is opened', async () => {
    const { chat, at, send, last, until } = open(new StandIn().then(endless));
    const over = send('a lamp');
    await until(() => last().parts.length > 0);
    chat.moved();
    expect(chat.now.busy).toBe(true);
    at.place = 'two';
    chat.moved();
    await over;
    expect(last()).toMatchObject({ end: 'stopped', parts: [{ kind: 'text' }] });
  });
});

it('names whom the rest of an answer goes to when it goes on', async () => {
  const { chat, at, send } = open(model('claude', { says: 'It is' , stop: 'max_tokens' }, { says: 'done.' }));
  await send('Hello');
  expect(chat.now.sentTo).toBe('claude');
  at.to = 'openai';
  await chat.again();
  expect(chat.now.sentTo).toBe('openai');
});

it('keeps a key out of the copied conversation, whatever the service says about it', async () => {
  const KEY = REACH.claude.key!;
  const { chat, send, last } = open(new StandIn().then(failure(400, { error: { type: 'invalid_request_error', message: `${KEY} is not a good key, x-api-key: ${KEY}` } })));
  await send('Hello');
  expect(last().trouble).toBeDefined();
  expect(JSON.stringify(chat.now)).not.toContain(KEY);
  const words = { you: { tr: 'Sen', en: 'You' }, assistant: { tr: 'Yardımcı', en: 'Assistant' }, roles: { find: { tr: '', en: '' }, build: { tr: '', en: '' }, teach: { tr: '', en: '' }, load: { tr: '', en: '' }, ask: { tr: '', en: '' } } };
  expect(chatText(chat.now.entries, 'en', words)).not.toMatch(/key/);
});

it('a wrong key is a trouble with a name', async () => {
  const { chat, send, last, shown } = open(new StandIn().then(failure(401, { error: { type: 'authentication_error', message: 'invalid x-api-key' } }), reply(STREAM.claude({ says: 'Hello' }))));
  await send('Hi');
  expect(last()).toMatchObject({ end: 'trouble', trouble: { kind: 'key', text: { en: expect.stringContaining('settings') } } });
  await chat.again();
  expect(shown()).toEqual(['Hello']);
  expect(chat.now.entries).toHaveLength(2);
});

it('the whole conversation can be copied', () => {
  const roles = { ask: { tr: 's', en: 'Ask' }, find: { tr: 'h', en: 'Find' }, build: { tr: 'd', en: 'Build' }, teach: { tr: 'ö', en: 'Teach' }, load: { tr: 'y', en: 'Load' } };
  const tool = (tr: string, en: string): Part => ({ kind: 'tool', id: en, name: 'x', line: { tr, en }, state: 'done' });
  const text = chatText(
    [
      { kind: 'question', id: 1, text: 'A lamp', photos: [] },
      { kind: 'reply', id: 2, place: 'x', end: 'done', parts: [{ kind: 'thinking', text: 'hm' }, { kind: 'text', text: 'Yes.\n' }, tool('a', 'Placed 3 parts'), tool('b', 'Ran it'), { kind: 'card', id: 'c', card: { kind: 'plan', ...PLAN }, on: {} as Project, answer: { yes: true } }, { kind: 'text', text: 'Done.' }] },
      { kind: 'line', id: 3, role: 'find' },
    ],
    'en',
    { you: { tr: 'Sen', en: 'You' }, assistant: { tr: 'Yapay zekâ', en: 'Assistant' }, roles },
  );
  expect(text).toBe('You: A lamp\n\nAssistant: Yes.\n\n- Placed 3 parts\n- Ran it\n\nA lamp\n1. Place the parts (They are needed)\n2. Draw the wires\n\nDone.\n\n--- Find ---');
});
