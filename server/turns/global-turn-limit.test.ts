import { expect, it, vi } from "vitest";
import { GlobalTurnLimit } from "./global-turn-limit.ts";
import { parseConfigPatch, parseStoredConfig } from "../config.ts";

it("stores a positive server limit and clears it independently of per-bot settings", () => {
  expect(parseStoredConfig({ threads: { maxConcurrentPerBot: 3, maxGlobalTurns: 2 } }).threads?.maxGlobalTurns).toBe(2);
  expect(parseConfigPatch({ threads: { maxGlobalTurns: null } }).threads?.maxGlobalTurns).toBeNull();
  for (const n of [0, -1, 1.5]) expect(() => parseConfigPatch({ threads: { maxGlobalTurns: n } })).toThrow();
});

function setup(limit?: number) {
  const cfg = { limit };
  const queue = new GlobalTurnLimit(() => cfg.limit);
  const start = (person: string) => {
    const request = { person, current: () => true, paused: () => false, waiting: vi.fn() };
    const granted = vi.fn();
    const done = Promise.resolve(queue.enter(request)).then(release => { granted(release); return release; });
    return { request, done, granted };
  };
  return { start, cfg, queue };
}

it("has no default cap and counts existing turns when a limit is set, lowered, raised or cleared", async () => {
  const { start, cfg, queue } = setup();
  const a = await start("one").done, b = await start("two").done;
  cfg.limit = 1;
  const c = start("three"), d = start("four");
  a?.();
  await Promise.resolve();
  expect(c.granted).not.toHaveBeenCalled();
  cfg.limit = 2;
  queue.drain();
  const release = await c.done;
  expect(d.granted).not.toHaveBeenCalled();
  cfg.limit = undefined;
  queue.drain();
  (await d.done)?.();
  release?.(); b?.();
});

it.each(["approval", "child bot"])("lets a %s wait yield the only slot", async () => {
  const { start, queue } = setup(1);
  const parent = start("one");
  const release = await parent.done;
  const child = start("one");
  expect(child.request.waiting).toHaveBeenCalledWith(true);
  parent.request.paused = () => true;
  queue.drain();
  const end = await child.done;
  parent.request.paused = () => false;
  const next = start("two");
  end?.();
  await Promise.resolve();
  expect(next.granted).not.toHaveBeenCalled();
  release?.();
  (await next.done)?.();
});

it("rotates between people and keeps FIFO within each person, removing cancelled claims", async () => {
  const { start, queue } = setup(1);
  const end = await start("one").done;
  const a = start("one"), cancelled = start("two"), b = start("two"), c = start("two");
  cancelled.request.current = () => false;
  queue.drain();
  expect(await cancelled.done).toBeUndefined();
  expect(cancelled.request.waiting).toHaveBeenLastCalledWith(false);
  end?.();
  const finish = await b.done;
  expect(a.granted).not.toHaveBeenCalled();
  finish?.();
  const finishA = await a.done;
  expect(c.granted).not.toHaveBeenCalled();
  finishA?.();
  (await c.done)?.();
});
