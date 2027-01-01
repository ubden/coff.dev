import { expect, test } from 'vitest';
import { fails, PI4, prints, Trial } from './pi.ts';

/** asyncio as Python 3 has it. CPython 3.13 prints these lines too. */

const HEAD = `import asyncio
async def slow(n, d):
    try:
        await asyncio.sleep(d)
        return n
    finally:
        print("end", n)
async def boom(n="bad"):
    await asyncio.sleep(0.01)
    raise ValueError(n)
`;

test('gives up what takes too long, and waits for several at once', () => {
  expect(prints(`${HEAD}async def main():
    try:
        await asyncio.wait_for(slow("w", 1), 0.02)
    except asyncio.TimeoutError as e:
        print("late", type(e) is TimeoutError)
    try:
        async with asyncio.timeout(0.05):
            await slow("b", 1)
    except TimeoutError as e:
        print(repr(e))
    done, pending = await asyncio.wait([asyncio.create_task(slow("c", 0.01)), asyncio.create_task(slow("d", 0.05))], return_when=asyncio.FIRST_COMPLETED)
    print(len(done), len(pending), done.pop().result())
    for t in pending:
        t.cancel()
    for f in asyncio.as_completed([slow(3, 0.03), slow(1, 0.01), slow(2, 0.02)]):
        print(await f)
    print(await asyncio.gather(slow(1, 0.01), boom(), return_exceptions=True))
asyncio.run(main())`)).toEqual(['end w', 'late True', 'end b', 'TimeoutError()', 'end c', '1 1 c', 'end d', 'end 1', '1', 'end 2', '2', 'end 3', '3', 'end 1', "[1, ValueError('bad')]"]);
});

test('a task has a name, a result and an end', () => {
  expect(prints(`${HEAD}async def main():
    q = asyncio.Queue(2)
    async def take():
        while True:
            print("took", await q.get())
            q.task_done()
    t = asyncio.create_task(take(), name="taker")
    print(t.get_name(), t.done())
    for i in range(3):
        await q.put(i)
    await q.join()
    t.cancel()
    try:
        await t
    except asyncio.CancelledError as e:
        print("gone", t.cancelled(), repr(e))
    t = asyncio.create_task(boom())
    t.add_done_callback(lambda t: print("done", repr(t.exception())))
    try:
        t.result()
    except asyncio.InvalidStateError as e:
        print(e)
    await asyncio.sleep(0.05)
    print(await asyncio.to_thread(max, 4, 9), await asyncio.get_running_loop().run_in_executor(None, sum, [1, 2]))
asyncio.run(main())`)).toEqual(['taker False', 'took 0', 'took 1', 'took 2', 'gone True CancelledError()', 'Result is not set.', "done ValueError('bad')", '9 3']);
});

test('a group of tasks ends together, and its mistakes come in one box', () => {
  const { all, line } = fails(`${HEAD}async def main():
    async with asyncio.TaskGroup() as g:
        g.create_task(slow("a", 1))
        g.create_task(boom("one"))
        g.create_task(boom("two"))
asyncio.run(main())`);
  expect(all).toContain('end a\n');
  expect(all).toContain('  + Exception Group Traceback (most recent call last):');
  expect(all).toContain('  | ExceptionGroup: unhandled errors in a TaskGroup (2 sub-exceptions)\n  +-+---------------- 1 ----------------\n    | Traceback (most recent call last):');
  expect(all).toContain('    | ValueError: two\n    +------------------------------------\n');
  expect(line).toBeDefined();
});

test('async for goes through what yields in between', () => {
  expect(prints(`import asyncio
async def count(n):
    for i in range(n):
        yield i
        await asyncio.sleep(0.001)
async def main():
    async for i in count(2):
        print(i)
    g = count(2)
    print(await g.__anext__(), await anext(g))
asyncio.run(main())`)).toEqual(['0', '1', '0 1']);
});

test('says when nobody awaits a coroutine or looks at the mistake of a task', () => {
  const t = new Trial({ u: PI4 }, [], `${HEAD}async def main():
    boom()
    asyncio.create_task(boom("lost"))
    await asyncio.sleep(0.05)
    print("goes on")
asyncio.run(main())`).run(1);
  expect(t.text).toContain("RuntimeWarning: coroutine 'boom' was never awaited");
  expect(t.text).toContain('Task exception was never retrieved');
  expect(t.text).toContain('ValueError: lost');
  expect(t.lines.at(-1)).toBe('goes on');
  expect(t.board.problem).toBeUndefined();
  expect(fails('import asyncio\nasync def main():\n    pass\nasyncio.run(main)')).toMatchObject({ says: expect.stringMatching(/^ValueError: a coroutine was expected, got <function main at 0x/), line: 4, en: expect.stringContaining('asyncio.run(main())') });
});

test('a loop that runs for ever ends with stop()', () => {
  expect(prints(`import asyncio
loop = asyncio.new_event_loop()
async def tick():
    n = 0
    while True:
        print("tick", n)
        n += 1
        await asyncio.sleep(0.1)
        if n == 2:
            loop.stop()
loop.create_task(tick())
loop.run_forever()
print("closing")`)[2]).toBe('tick 2');
});
