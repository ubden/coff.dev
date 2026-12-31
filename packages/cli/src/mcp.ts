import type { Readable, Writable } from 'node:stream';
import { createInterface } from 'node:readline';
import type { Lang } from '@coff/catalog';
import { Wrong } from './open.ts';
import type { Shelf } from './shelf.ts';
import { toolsOf, type Tool } from './tools.ts';

/** Versions of the protocol without a greeting: every request says for itself which one it speaks. */
const MODERN = ['2026-07-28'];
/** Versions that begin with `initialize`, the newest first. */
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const META = 'io.modelcontextprotocol/';
const [PARSE, REQUEST, METHOD, PARAMS, VERSION] = [-32700, -32600, -32601, -32602, -32022];
const DAY = 86_400_000;

const INSTRUCTIONS =
  'Coff.dev is an electronics laboratory. Look up parts with find_parts and describe_part instead of guessing pins and limits, build with write_circuit, then run_circuit to see whether the circuit and its program really do what they should. Only tell a person that something works after a run was all right. The simulation is not the real thing: for mains voltage, batteries and heat it gives no all-clear.';

interface Request {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: Record<string, unknown>;
}

class Refused extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

/** Answers one message of the Model Context Protocol. Nothing: it was a notification. */
export function answerer(tools: Tool[], version: string): (message: unknown) => object | undefined {
  const about = { name: 'coff', title: 'Coff.dev', version };
  const list = tools.map(({ run: _, ...tool }) => tool);
  const capabilities = { tools: {} };

  const call = (params: Record<string, unknown>) => {
    const tool = tools.find((t) => t.name === params.name);
    if (!tool) throw new Refused(PARAMS, `Unknown tool: ${String(params.name)}`);
    const given = (params.arguments ?? {}) as Record<string, unknown>;
    // The assistant can put these right itself, so they are results and not errors of the protocol.
    const fail = (text: string) => ({ content: [{ type: 'text', text }], isError: true });
    if (typeof given !== 'object' || given === null || Array.isArray(given)) return fail('the arguments have to be an object');
    const [unknown] = Object.keys(given).filter((k) => !Object.hasOwn(tool.inputSchema.properties, k));
    if (unknown !== undefined) return fail(`"${unknown}" is not known. Known are: ${Object.keys(tool.inputSchema.properties).join(', ')}`);
    try {
      return { content: tool.run(given), isError: false };
    } catch (e) {
      if (!(e instanceof Wrong)) process.stderr.write(`${(e as Error).stack ?? String(e)}\n`);
      return fail(e instanceof Wrong ? e.message : `This did not work: ${(e as Error).message}`);
    }
  };

  const handle = (method: string, params: Record<string, unknown>): Record<string, unknown> => {
    const meta = params._meta as Record<string, unknown> | undefined;
    const speaks = meta?.[`${META}protocolVersion`];
    if (speaks === undefined && method === 'server/discover') throw new Refused(PARAMS, `_meta has to hold ${META}protocolVersion`);
    if (speaks !== undefined) {
      if (!MODERN.includes(speaks as string)) throw new Refused(VERSION, 'Unsupported protocol version', { supported: [...MODERN, ...LEGACY], requested: speaks });
      if (typeof meta![`${META}clientCapabilities`] !== 'object') throw new Refused(PARAMS, `_meta has to hold ${META}clientCapabilities`);
      const whole = (result: Record<string, unknown>) => ({ resultType: 'complete', ...result, _meta: { [`${META}serverInfo`]: about } });
      const kept = { ttlMs: DAY, cacheScope: 'public' };
      if (method === 'server/discover') return whole({ supportedVersions: [...MODERN, ...LEGACY], capabilities, instructions: INSTRUCTIONS, ...kept });
      if (method === 'tools/list') return whole({ tools: list, ...kept });
      if (method === 'tools/call') return whole(call(params));
      throw new Refused(METHOD, `Unknown method: ${method}`);
    }
    if (method === 'initialize') return { protocolVersion: LEGACY.includes(params.protocolVersion as string) ? params.protocolVersion : LEGACY[0], capabilities, serverInfo: about, instructions: INSTRUCTIONS };
    if (method === 'ping') return {};
    if (method === 'tools/list') return { tools: list };
    if (method === 'tools/call') return call(params);
    throw new Refused(METHOD, `Unknown method: ${method}`);
  };

  return (message) => {
    const { id, method, params, jsonrpc } = (typeof message === 'object' && message !== null && !Array.isArray(message) ? message : {}) as Request;
    const known = typeof id === 'string' || typeof id === 'number';
    if (typeof method === 'string' && id === undefined) return undefined;
    try {
      if (jsonrpc !== '2.0' || typeof method !== 'string' || !known) throw new Refused(REQUEST, 'Invalid request');
      return { jsonrpc: '2.0', id, result: handle(method, params ?? {}) };
    } catch (e) {
      const { code = -32603, data } = e as Partial<Refused>;
      return { jsonrpc: '2.0', ...(known && { id }), error: { code, message: (e as Error).message, ...(data !== undefined && { data }) } };
    }
  };
}

/** Speaks with an assistant over standard input and output, a message in each line, until the input ends. */
export async function serve(shelf: Shelf, folder: string, lang: Lang, version: string, input: Readable = process.stdin, output: Writable = process.stdout): Promise<void> {
  const answer = answerer(toolsOf(shelf, folder, lang), version);
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    let message: unknown;
    let reply: object | undefined;
    try {
      message = JSON.parse(line);
      reply = answer(message);
    } catch {
      reply = { jsonrpc: '2.0', error: { code: PARSE, message: 'Parse error' } };
    }
    if (reply) output.write(`${JSON.stringify(reply)}\n`);
  }
}
