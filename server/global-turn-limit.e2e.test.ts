import { existsSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer } from "../scripts/control-omb.ts";
import { request } from "../scripts/mcp-server.ts";

type Fixture = {
  api(path: string, body?: unknown, method?: string): Promise<any>;
  plan: Record<string, any>;
  dataDir: string;
  save(): void;
  messages(thread: string): Promise<any[]>;
};

async function withFixture(test: (fixture: Fixture) => Promise<void>, stallClock = false) {
  const server = await launchVerificationServer(stallClock ? { ...process.env, SAGAX_TEST_STALL_CLOCK: "1" } : process.env, undefined, undefined, undefined, undefined, { scripted: true });
  try {
    const { dataDir, url } = server.info;
    const plan = {};
    const api: Fixture["api"] = (path, body, method = "POST") =>
      request(path, body === undefined ? {} : { method, body: JSON.stringify(body) }, url) as Promise<any>;
    await test({ api, plan, dataDir,
      save: () => writeFileSync(join(dataDir, "room-plan.json"), JSON.stringify(plan)),
      messages: async thread => (await api(`/api/threads/${thread}/messages?limit=500`)).messages,
    });
  } finally {
    await server.close();
  }
}
const settledBots = async (f: Fixture, ids: string[]) => {
  await expect.poll(async () => {
    const bots = (await f.api("/api/bots?messages=0", undefined, "GET")).bots as any[];
    return ids.every((id) => {
      const bot = bots.find((entry) => entry.id === id);
      return bot && !bot.busy && !bot.waitingForTeammates;
    });
  }, { timeout: 60_000, interval: 250 }).toBe(true);
};

const cap = (f: Fixture, n: number | null) => f.api("/api/config", { threads: { maxGlobalTurns: n } }, "PATCH");
const mk = async (f: Fixture, name: string) => { const b = (await f.api("/api/bots", { name })).bot; return { id: b.id as string, threadId: (b.threadId ?? b.activeTaskId) as string, name }; };
const file = (f: Fixture, n: string) => join(f.dataDir, n);
const gated = (f: Fixture, n: string, extra: any = {}) => ({ reply: `${n} done`, readyFile: file(f, `${n}.ready`), gateFile: file(f, `${n}.gate`), ...extra });
const ready = (f: Fixture, n: string) => existsSync(file(f, `${n}.ready`));
const go = (f: Fixture, n: string) => writeFileSync(file(f, `${n}.gate`), "go");
const send = (f: Fixture, b: { id: string; threadId: string }, text: string, extra = {}) => f.api(`/api/bots/${b.id}/messages`, { text, threadId: b.threadId, ...extra });
const waitingRows = async (f: Fixture, t: string) => (await f.messages(t)).filter((m) => m.tool?.sandboxWake?.waitingFor === "capacity" && !m.tool.sandboxWake.endedAt).length;
const until = (fn: () => any, timeout = 45_000) => expect.poll(async () => Boolean(await fn()), { timeout, interval: 100 }).toBe(true);
const bodies = async (f: Fixture, t: string) => (await f.messages(t)).map((m) => `${m.role}/${m.kind}: ${m.text ?? m.tool?.name ?? ""}`.slice(0, 160));

it("hand-off while the requester goes on working, limit 1", () => withFixture(async (f) => {
  await cap(f, 1);
  const a = await mk(f, "Alpha"), b = await mk(f, "Bravo"), c = await mk(f, "Charlie");
  f.plan[a.id] = { steps: [{ arguments: { bot_ids: [b.id, c.id], message: "Count the rows" } }], ...gated(f, "a"), resumeReply: "FINAL" };
  f.plan[b.id] = gated(f, "b"); f.plan[c.id] = gated(f, "c"); f.save();
  await send(f, a, "ask both");
  await until(() => ready(f, "a"));
  // Each engine writes its marker after dispatch and blocks until released.
  await delay(4_000);
  expect([ready(f, "b"), ready(f, "c")]).toEqual([false, false]);
  go(f, "a"); await until(() => ready(f, "b") || ready(f, "c"));
  expect(ready(f, "b")).not.toBe(ready(f, "c"));
  go(f, "b"); go(f, "c"); await settledBots(f, [a.id, b.id, c.id]);
  expect(ready(f, "b") && ready(f, "c")).toBe(true);
}), 180_000);

it("a new turn on the requester counts alongside its teammate at limit 2", () => withFixture(async (f) => {
  const a = await mk(f, "Alpha"), b = await mk(f, "Bravo"), c = await mk(f, "Charlie");
  await cap(f, 1);
  f.plan[a.id] = { turns: [
    { steps: [{ arguments: { bot_ids: [b.id], message: "Count the rows" } }], reply: "asked" },
    gated(f, "a2"), { reply: "resumed" }, { reply: "extra" } ] };
  f.plan[b.id] = gated(f, "b"); f.plan[c.id] = gated(f, "c"); f.save();
  await send(f, a, "ask Bravo"); await until(() => ready(f, "b"));
  await cap(f, 2);
  await send(f, a, "meanwhile, hello"); await until(() => ready(f, "a2"));
  await send(f, c, "hello Charlie");
  await until(async () => ready(f, "c") || await waitingRows(f, c.threadId));
  expect(ready(f, "c")).toBe(false);
  go(f, "a2"); go(f, "b"); go(f, "c"); await settledBots(f, [a.id, b.id, c.id]);
}), 180_000);

it("two hops at limit 1 complete", () => withFixture(async (f) => {
  await cap(f, 1);
  const a = await mk(f, "Alpha"), b = await mk(f, "Bravo"), c = await mk(f, "Charlie");
  f.plan[a.id] = { steps: [{ arguments: { bot_ids: [b.id], message: "Two hop work" } }], reply: "asked", resumeReply: "FINAL-A" };
  f.plan[b.id] = { steps: [{ arguments: { bot_ids: [c.id], message: "Second hop" } }, { arguments: { bot_ids: [c.id], message: "FYI only", reply: "none" } }], reply: "passed on", resumeReply: "B-RESULT" };
  f.plan[c.id] = { reply: "C-RESULT" }; f.save();
  await send(f, a, "two hops"); await until(async () => (await bodies(f, a.threadId)).some((t) => t.includes("FINAL-A")), 90_000);
  await settledBots(f, [a.id, b.id, c.id]);
}), 180_000);

it("a room where a bot hands to another, then mentions, at limit 1", () => withFixture(async (f) => {
  await cap(f, 1);
  const a = await mk(f, "Alpha"), b = await mk(f, "Bravo");
  const room = (await f.api("/api/groups", { name: "Room", memberIds: [a.id, b.id], setup: { bulletin: "Brief.", defaultResponder: { kind: "member", botId: a.id } } })).group;
  f.plan[a.id] = { steps: [{ arguments: { bot_ids: [b.id], message: "Check it" } }], reply: "asked Bravo", resumeReply: "ROOM-FINAL" };
  f.plan[b.id] = { reply: "B-ROOM" }; f.save();
  await f.api(`/api/groups/${room.id}/messages`, { text: "please check", threadId: room.threadId });
  await until(async () => (await bodies(f, room.threadId)).some((t) => t.includes("ROOM-FINAL")), 90_000);
  f.plan[a.id] = { reply: "@Bravo your turn", resumeReply: "@Bravo your turn" }; f.plan[b.id] = { reply: "MENTION-OK" }; f.save();
  await settledBots(f, [a.id, b.id]);
  await f.api(`/api/groups/${room.id}/messages`, { text: "pass it on", threadId: room.threadId });
  await until(async () => (await bodies(f, room.threadId)).some((t) => t.includes("MENTION-OK")), 60_000);
  await settledBots(f, [a.id, b.id]);
}), 240_000);

it("four bots each hand work to one teammate and go on working, limit 1", () => withFixture(async (f) => {
  await cap(f, 1);
  const t = await mk(f, "Tango");
  const requesters: (typeof t)[] = [];
  for (const n of ["Ana", "Ben", "Cyd", "Dov"]) requesters.push(await mk(f, n));
  f.plan[t.id] = gated(f, "t");
  for (const a of requesters) f.plan[a.id] = { steps: [{ arguments: { bot_ids: [t.id], message: `Work for ${a.name}` } }], ...gated(f, a.name), resumeReply: "FINAL" };
  f.save();
  for (const a of requesters) await send(f, a, "hand it over and keep working");
  await until(() => requesters.some(a => ready(f, a.name)));
  // Allow all four dispatches time to reach the engine on an uncapped server.
  await delay(12_000);
  expect([...requesters.map(a => a.name), "t"].filter(n => ready(f, n))).toHaveLength(1);
  for (const a of requesters) go(f, a.name);
  go(f, "t");
  await settledBots(f, [t.id, ...requesters.map((a) => a.id)]);
  expect([...requesters.map(a => a.name), "t"].every(n => ready(f, n))).toBe(true);
}), 240_000);

it("a voice line waits behind a stalled engine and answers once after Stop", () => withFixture(async f => {
  await cap(f, 1);
  const a = await mk(f, "Alpha"), b = await mk(f, "Bravo");
  f.plan[a.id] = gated(f, "stalled");
  f.plan[b.id] = { reply: "Voice answer" };
  f.save();
  await send(f, a, "hold");
  await until(() => ready(f, "stalled"));
  const call = { threadId: b.threadId, callId: "call-0123456789" };
  await f.api(`/api/bots/${b.id}/voice/call`, { ...call, state: "start" });
  await send(f, b, "hello", { sendId: "send-0-0000000000", voiceCall: { callId: call.callId, utteranceId: "utt-0000000" } });
  await until(() => waitingRows(f, b.threadId));
  const answers = async () => (await f.messages(b.threadId)).filter(m => m.text === "Voice answer");
  expect(await answers()).toHaveLength(0);
  await f.api(`/api/bots/${a.id}/interrupt`, { threadId: a.threadId });
  await settledBots(f, [a.id, b.id]);
  expect(await answers()).toHaveLength(1);
  expect(await waitingRows(f, b.threadId)).toBe(0);
  await f.api(`/api/bots/${b.id}/voice/call`, { ...call, state: "end" });
}), 120_000);

it("the watchdog frees a silent engine's slot without timing out the queued turn", () => withFixture(async f => {
  await cap(f, 1);
  const a = await mk(f, "Alpha"), b = await mk(f, "Bravo");
  f.plan[a.id] = gated(f, "silent");
  f.plan[b.id] = { reply: "After stall" };
  f.save();
  await send(f, a, "hold");
  await until(() => ready(f, "silent"));
  await send(f, b, "next");
  await until(() => waitingRows(f, b.threadId));
  const marker = file(f, "stall-turns");
  writeFileSync(marker, "now");
  try {
    await until(async () => !(await waitingRows(f, b.threadId)));
  } finally {
    rmSync(marker, { force: true });
  }
  await until(async () => (await f.messages(b.threadId)).some(m => m.text === "After stall"));
  await settledBots(f, [a.id, b.id]);
  expect((await f.messages(b.threadId)).filter(m => m.text === "After stall")).toHaveLength(1);
}, true), 120_000);

const names = ["Ana", "Ben", "Cyd", "Dov"];
/** The engine markers seen while every gate stays closed. */
const seen = async (f: Fixture, keys: string[], ms: number) => {
  await delay(ms);
  return keys.filter(key => ready(f, key));
};
const part = (args: Record<string, unknown>) => ({ tool: "run_with_engine", arguments: { engine: "claude", model: "claude-opus-5", message: "PARTWORK", ...args } });

it("four bots compare two models and go on working, limit 1", () => withFixture(async f => {
  await cap(f, 1);
  const bots: Awaited<ReturnType<typeof mk>>[] = [];
  for (const name of names) bots.push(await mk(f, name));
  for (const b of bots) f.plan[b.id] = { byPrompt: [
    { promptIncludes: "PARTWORK", plan: gated(f, `part-${b.name}`) },
    { promptIncludes: "", plan: { steps: [part({ also: [{ engine: "claude", model: "claude-sonnet-5" }] })], ...gated(f, b.name) } },
  ] };
  f.save();
  for (const b of bots) await send(f, b, "compare and keep working");
  await until(() => bots.some(b => ready(f, b.name)));
  const keys = bots.flatMap(b => [b.name, `part-${b.name}`]);
  expect(await seen(f, keys, 8_000)).toHaveLength(1);
  for (const key of keys) go(f, key);
  await settledBots(f, bots.map(b => b.id));
  // Every comparison ran: nothing in line was lost.
  expect(keys.filter(key => !ready(f, key))).toEqual([]);
}), 180_000);

it("three bots wait for their own part, then go on working, limit 1", () => withFixture(async f => {
  await cap(f, 1);
  const bots: Awaited<ReturnType<typeof mk>>[] = [];
  // Three: the fixture gives up on a call after 20 s, and the last one waits for the others.
  for (const name of names.slice(0, 3)) bots.push(await mk(f, name));
  for (const b of bots) f.plan[b.id] = { byPrompt: [
    { promptIncludes: "PARTWORK", plan: { reply: "part done", delayMs: 300 } },
    { promptIncludes: "", plan: { steps: [part({})], ...gated(f, b.name) } },
  ] };
  f.save();
  for (const b of bots) await send(f, b, "ask a part and keep working");
  // Each one in turn: the slot goes to the requester, never also to the next in line.
  for (let round = 1; round <= bots.length; round += 1) {
    await until(() => names.filter(name => ready(f, name)).length >= round);
    const working = await seen(f, names, 1_500);
    expect(working).toHaveLength(round);
    for (const name of working) go(f, name);
  }
  await settledBots(f, bots.map(b => b.id));
}), 180_000);

it("several hand-offs and a one-way notice, then a room and a routine, limit 1", () => withFixture(async f => {
  await cap(f, 1);
  const a = await mk(f, "Alpha"), b = await mk(f, "Bravo"), c = await mk(f, "Charlie");
  const hand = (to: { id: string }, message: string, extra = {}) => ({ arguments: { bot_ids: [to.id], message, ...extra } });
  f.plan[a.id] = { steps: [hand(b, "one"), hand(c, "two"), hand(b, "fyi", { reply: "none" })], ...gated(f, "a"), resumeReply: "FINAL" };
  f.plan[b.id] = gated(f, "b"); f.plan[c.id] = gated(f, "c"); f.save();
  await send(f, a, "several");
  await until(() => ready(f, "a"));
  expect(await seen(f, ["a", "b", "c"], 3_000)).toEqual(["a"]);
  for (const key of ["a", "b", "c"]) go(f, key);
  await until(async () => (await bodies(f, a.threadId)).some(t => t.includes("FINAL")));
  await settledBots(f, [a.id, b.id, c.id]);

  const room = (await f.api("/api/groups", { name: "Room", memberIds: [a.id, b.id], setup: { bulletin: "Brief.", defaultResponder: { kind: "member", botId: a.id } } })).group;
  f.plan[a.id] = { steps: [hand(b, "Check it")], ...gated(f, "room-a"), resumeReply: "ROOM-FINAL" };
  f.plan[b.id] = gated(f, "room-b"); f.save();
  await f.api(`/api/groups/${room.id}/messages`, { text: "please check", threadId: room.threadId });
  await until(() => ready(f, "room-a"));
  expect(await seen(f, ["room-a", "room-b"], 3_000)).toEqual(["room-a"]);
  go(f, "room-a"); go(f, "room-b");
  await until(async () => (await bodies(f, room.threadId)).some(t => t.includes("ROOM-FINAL")), 60_000);
  await settledBots(f, [a.id, b.id]);

  f.plan[a.id] = { steps: [hand(b, "Routine check")], ...gated(f, "routine-a"), resumeReply: "ROUTINE-FINAL" };
  f.plan[b.id] = gated(f, "routine-b"); f.save();
  const { routine } = await f.api("/api/routines", { name: "Digest", prompt: "Write it.", target: "bot", botId: a.id, enabled: true, schedule: { type: "daily", time: "23:00" } });
  const { run } = await f.api(`/api/routines/${routine.id}/run`, {});
  await until(() => ready(f, "routine-a"));
  expect(await seen(f, ["routine-a", "routine-b"], 3_000)).toEqual(["routine-a"]);
  go(f, "routine-a"); go(f, "routine-b");
  await until(async () => (await f.api("/api/routines", undefined, "GET")).runs.find((x: any) => x.id === run.id)?.status === "completed", 60_000);
  await settledBots(f, [a.id, b.id]);
}), 240_000);

it("a routine's run keeps its wait for a place out of its run limit, limit 1", () => withFixture(async f => {
  await cap(f, 1);
  const a = await mk(f, "Alpha"), b = await mk(f, "Bravo");
  f.plan[a.id] = gated(f, "a"); f.plan[b.id] = { reply: "Digest done" }; f.save();
  await send(f, a, "hold");
  await until(() => ready(f, "a"));
  const { routine } = await f.api("/api/routines", { name: "Digest", prompt: "Write it.", target: "bot", botId: b.id, enabled: true, timeoutMinutes: 5, schedule: { type: "daily", time: "23:00" } });
  const { run } = await f.api(`/api/routines/${routine.id}/run`, {});
  const now = async () => (await f.api("/api/routines", undefined, "GET")).runs.find((x: any) => x.id === run.id);
  await until(async () => (await now())?.placeWait?.since);
  await delay(1_000);
  go(f, "a");
  await until(async () => (await now())?.status === "completed");
  const { placeWait, startedAt } = await now();
  expect(placeWait).toEqual({ startedAt, ms: expect.any(Number) });
  expect(placeWait.ms).toBeGreaterThanOrEqual(1_000);
  await settledBots(f, [a.id, b.id]);
}), 120_000);
