import { expect, it } from 'vitest';
import { look, lookAll, sources } from '../check-links.ts';

const says = (...answers: (number | string)[]) => {
  const asked: string[] = [];
  const ask = (async (url: string, { method }: RequestInit) => {
    asked.push(`${method} ${url}`);
    const next = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (typeof next === 'string') throw Object.assign(new TypeError('fetch failed'), { cause: { code: next } });
    return new Response(null, { status: next });
  }) as unknown as typeof fetch;
  return { ask, asked };
};

it('calls an address dead only when the page itself is gone', async () => {
  const good = says(200);
  expect(await look('https://a.example/x', good.ask)).toBe('there');
  expect(good.asked).toEqual(['HEAD https://a.example/x']);
  expect(await look('https://a.example/x', says(404, 200).ask)).toBe('there');
  expect(await look('https://a.example/x', says(405, 404).ask)).toBe('dead');
  expect(await look('https://a.example/x', says('ENOTFOUND').ask)).toBe('dead');
  for (const answer of [403, 429, 500, 'ETIMEDOUT', 'ECONNRESET']) expect(await look('https://a.example/x', says(answer).ask)).toBe('unknown');
});

it('asks each address of every source once', async () => {
  const all = sources();
  expect(all.size).toBeGreaterThan(3000);
  const some = [...all.keys()].slice(0, 200);
  const { ask, asked } = says(200);
  expect((await lookAll(some, ask, 0)).size).toBe(200);
  expect(asked.length).toBe(200);
}, 60_000);
