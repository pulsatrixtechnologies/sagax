import { expect, it, vi } from "vitest";
import { awaitedPerson, awaitedTurn, enterGlobalTurn, GlobalTurnLimit } from "./global-turn-limit.ts";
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
    const request = { person, threadId: `t-${person}`, current: () => true, paused: () => false, waiting: vi.fn() };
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

function server(limit?: number) {
  const host = {
    store: {}, cfg: { threads: { maxGlobalTurns: limit } }, turnSpeakerPrincipals: new Map(), joinPerson: () => "one",
    watchdog: { peek: () => undefined, setWaitingOnComputer: () => {} }, coordinator: { node: () => undefined }, awaitedAsks: new Set(),
    sandboxWakeNoted: new Map(),
  };
  Object.assign(host.store, { appendMessage: () => ({ id: "row" }), removeMessage: () => {} });
  const enter = (turn: string) => {
    const granted = vi.fn();
    // The setup claim ends once the engine has the turn: it says nothing of work going on.
    let claimed = true;
    const slot = enterGlobalTurn(host, `t-${turn}`, turn, () => claimed);
    const done = Promise.resolve(slot).then(release => { claimed = false; granted(); return release; });
    return { slot, granted, done };
  };
  return { host, enter };
}

it("the turn that waited goes on before the next in line when its answer comes", async () => {
  const { host, enter } = server(1);
  const caller = await enter("caller").done;
  const resume = awaitedTurn(host.store, "t-caller", "t-part").begin();
  const part = await enter("part").done;
  const next = enter("next");
  part?.();
  // The answer has not reached its caller yet: the place is already the caller's.
  await new Promise(resolve => setTimeout(resolve, 250));
  expect(next.granted).not.toHaveBeenCalled();
  resume();
  caller?.();
  (await next.done)?.();
});

it("a polling wait lets on the work its awaited turn handed further", async () => {
  const { host, enter } = server(1);
  const caller = await enter("caller").done;
  const wait = awaitedTurn(host.store, "t-caller", "t-part");
  const polling = wait.pause(200);
  const part = await enter("part").done;
  const further = enter("further");
  part?.(); // ended, and handed its work on: the next look finds no answer
  await polling;
  // the caller first has the time to see an answer, over several looks
  await wait.pause(1_000);
  expect(further.granted).not.toHaveBeenCalled();
  const again = wait.pause(4_000);
  (await further.done)?.();
  await again;
  caller?.();
});

it("an answer carried to another engine gives the caller's place to that turn", async () => {
  const { host, enter } = server(1);
  const caller = await enter("caller").done;
  const resume = awaitedTurn(host.store, "t-caller", "t-part").begin();
  (await enter("part").done)?.();
  (await enter("part").done)?.();
  resume();
  const next = enter("next");
  await Promise.resolve();
  expect(next.granted).not.toHaveBeenCalled();
  caller?.();
  (await next.done)?.();
});

it("without a limit a turn enters and leaves in the same tick, with no timer", () => {
  const later = [vi.spyOn(globalThis, "setImmediate"), vi.spyOn(globalThis, "setTimeout"), vi.spyOn(globalThis, "setInterval")];
  try {
    const { host, enter } = server();
    const caller = enter("caller").slot;
    const resume = awaitedTurn(host.store, "t-caller", "t-part").begin();
    const part = enter("part").slot;
    expect([typeof caller, typeof part]).toEqual(["function", "function"]);
    (part as () => void)(); resume(); (caller as () => void)();
    for (const spy of later) expect(spy).not.toHaveBeenCalled();
  } finally {
    for (const spy of later) spy.mockRestore();
  }
});

it("a card asked from inside a call gives the place back until the person answers", async () => {
  const { host, enter } = server(1);
  const caller = await enter("caller").done;
  let answer!: (value: string) => void;
  const asked = awaitedPerson(host.store, "t-caller", new Promise<string>(resolve => { answer = resolve; }));
  const during = enter("during").slot;
  expect(typeof during).toBe("function");
  (during as () => void)();
  answer("allow");
  await expect(asked).resolves.toBe("allow");
  const next = enter("next");
  await Promise.resolve();
  expect(next.granted).not.toHaveBeenCalled();
  caller?.();
  (await next.done)?.();
});

it("a wait left by an ended turn does not exempt the next turn of its conversation", async () => {
  const { host, enter } = server(1);
  const caller = await enter("caller").done;
  const resume = awaitedTurn(host.store, "t-caller", "t-part").begin();
  caller?.();
  const later = await enter("caller").done;
  const next = enter("next");
  await Promise.resolve();
  expect(next.granted).not.toHaveBeenCalled();
  resume(); later?.();
  (await next.done)?.();
});
