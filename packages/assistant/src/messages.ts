import type { Text } from '@coff/catalog';
import type { Service } from './address.ts';
import type { Schema } from './schema.ts';
import type { TroubleKind } from './trouble.ts';

export type Effort = 'low' | 'medium' | 'high';

/** A picture in base64. */
export interface Photo {
  type: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  data: string;
}

/** A tool the model wants to use. */
export interface Call {
  id: string;
  name: string;
  input: unknown;
  /** What came instead of an input, when it is no JSON. */
  broken?: string;
}

export interface Result {
  id: string;
  name: string;
  text: string;
  photos?: Photo[];
  bad?: boolean;
}

/** What the person wrote. `note` is for the model only: what stands on the desk, how the last answer ended. */
export interface PersonMessage {
  from: 'person';
  text: string;
  note?: string;
  photos?: Photo[];
}

/** An answer. `raw` is what the service sent, unchanged: only that goes back to it, with its thinking and everything else we do not look at. */
export interface ModelMessage {
  from: 'model';
  text: string;
  calls: Call[];
  raw: { speaks: Speaks; blocks: unknown[] };
}

export interface ToolsMessage {
  from: 'tools';
  results: Result[];
}

/** Our own form of a conversation. It is plain data and can be stored as JSON. Nothing in it is ever changed, only added at the end. */
export type Message = PersonMessage | ModelMessage | ToolsMessage;

/** The protocols. */
export type Speaks = 'claude' | 'openai' | 'chat';

/** Whom to ask, and how. */
export interface Reach {
  service: Service;
  /** What stands before "/models". Empty for the two paid services is fine. */
  address: string;
  key?: string | undefined;
  model: string;
  effort: Effort;
}

export interface Declared {
  name: string;
  description: string;
  inputSchema: Schema;
}

/** Everything a model gets to read. */
export interface Said {
  system: string;
  tools: readonly Declared[];
  messages: readonly Message[];
  /** No second question follows this one, so nobody has to keep it at hand for that. */
  once?: boolean;
}

/** Tokens: read anew, read from the cache of the service, and written. */
export interface Usage {
  fresh: number;
  cached: number;
  answered: number;
}

/**
 * Why a turn ended. `tools`: it waits for results, and only then a tool may run. `long`: the answer was cut at its longest,
 * `full`: the conversation does not fit any more, `pause`: the service wants to go on, `broken`: the service could not
 * keep the form of a tool, `refused`: nothing of it counts.
 */
export type Stop = 'done' | 'tools' | 'long' | 'full' | 'pause' | 'broken' | 'refused' | 'other';

export interface Turn {
  message: ModelMessage;
  stop: Stop;
  usage: Usage;
  /** Who really answered. */
  model: string;
  /** The words of the service about a refusal. */
  why?: string | undefined;
}

export interface Hooks {
  signal?: AbortSignal | undefined;
  onText?: ((piece: string) => void) | undefined;
  /** A summary of what the model thinks, where the service gives one. */
  onThinking?: ((piece: string) => void) | undefined;
  /** The model begins to write the input of a tool. That can take a while when it is a program. */
  onTool?: ((call: { id: string; name: string }) => void) | undefined;
  /** The service asked to wait before the next try. */
  onWait?: ((seconds: number) => void) | undefined;
  /** In place of the one of the browser. */
  fetch?: typeof fetch | undefined;
}

export interface Model {
  id: string;
  name: string;
  /** Tokens it can read, if the service tells. */
  reads?: number;
  /** When it came out, in seconds since 1970, if the service tells. */
  made?: number;
}

/** Collects a turn from the events of a stream. */
export interface Reader {
  take(event: unknown): void;
  /** Throws `cut` if the end never came. */
  end(): Turn;
}

/** One protocol: how to ask, how to read the answer, and what its errors mean. */
export interface Way {
  path: string;
  headers(key: string | undefined): Record<string, string>;
  body(reach: Reach, said: Said): object;
  read(hooks: Hooks): Reader;
  /** What an error means. `status` is 0 for one that came inside of a stream. */
  trouble(status: number, failure: Failure): TroubleKind | { kind: TroubleKind; text: Text };
  /** An entry of the list of models. Undefined: that one cannot hold such a conversation. */
  model(entry: Record<string, unknown>): Model | undefined;
}

/** What services write about an error, as far as they do. */
export interface Failure {
  type: string;
  code: string;
  message: string;
  details?: Record<string, unknown> | undefined;
}

/** Strict JSON for the input of a tool. No input at all is an empty one, and anything but an object is a broken one: no service takes it back. */
export function inputOf(raw: string): Pick<Call, 'input' | 'broken'> {
  try {
    const input: unknown = JSON.parse(raw.trim() || '{}') ?? {};
    if (typeof input === 'object' && !Array.isArray(input)) return { input };
  } catch {
    // It is told below, like every other one that cannot be used.
  }
  return { input: {}, broken: raw };
}
