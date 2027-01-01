// The runtime core over a scripted TurnRunner and a fake clock: dispatch,
// write-before-act, dedupe, typed refusals, budgets, the three clocks,
// restart reconciliation, cancel and stop, poll. checkInvariants runs after
// every scenario; the full scenario suite lives in scenarios.test.ts.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { addHeldSecretScrubber, HELD_SECRET_MASK } from "../../shared/redact.ts";

import { checkInvariants } from "./invariants.ts";
import { MAX_REQUESTS_PER_REQUESTER, MAX_REWORKS, Runtime, type BeginRequest } from "./runtime.ts";
import { openRuntimeStore, type RuntimeStore } from "./store.ts";
import { OUTWARD_UNVERIFIED } from "../../shared/restart-words.ts";
import { CUT_TWICE, INTERRUPTED_OUTWARD, loopStop, nextGuard, outwardDetail, restartNote } from "./tree.ts";
import type { Assignment, Clock, EnqueueRequest, Limits, RunInput, RunResult, TurnRunner } from "./types.ts";

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

interface FakeClock extends Clock { t: number; advance(ms: number): void }
const fakeClock = (start = 1_000_000): FakeClock => ({ t: start, now() { return this.t; }, monotonic() { return this.t; }, advance(ms) { this.t += ms; } });

type Script = (a: Assignment, input: RunInput) => RunResult | "hold" | undefined;

interface Fake extends TurnRunner {
  runs: Array<{ a: Assignment; input: RunInput; signal: AbortSignal }>;
  reports: Array<{ a: Assignment; parent?: Assignment }>;
  parks: Array<{ a: Assignment; question: string }>;
  changes: Assignment[][];
  held: Map<string, (result: RunResult) => void>;
  script: Script;
  canStartAnswer: true | false | string | (() => true | false | string);
  validateAnswer: string | undefined;
  reportThrows: number;
  release(id: string, result: RunResult): Promise<void>;
  live(): { running: Set<string>; parked: Set<string> };
}

function fakeRunner(script: Script = () => undefined): Fake {
  const fake: Fake = {
    runs: [], reports: [], parks: [], changes: [], held: new Map(), script, canStartAnswer: true, validateAnswer: undefined, reportThrows: 0,
    validate: () => fake.validateAnswer,
    canStart: () => typeof fake.canStartAnswer === "function" ? fake.canStartAnswer() : fake.canStartAnswer,
    run(a, input, signal) {
      fake.runs.push({ a, input, signal });
      const result = fake.script(a, input);
      if (result === "hold") return new Promise<RunResult>(resolve => fake.held.set(a.id, resolve));
      return Promise.resolve(result ?? { kind: "completed", text: `${a.assignee.botId} done` });
    },
    park: (a, question) => { fake.parks.push({ a, question }); },
    report(a, parent) {
      if (fake.reportThrows > 0) { fake.reportThrows -= 1; throw new Error("report failed"); }
      fake.reports.push({ a, ...(parent ? { parent } : {}) });
    },
    changed: rows => { fake.changes.push([...rows]); },
    names: a => ({ requester: a.requester.botId ?? "Milind", assignee: a.assignee.botId, person: "Milind" }),
    async release(id, result) {
      const resolve = fake.held.get(id);
      if (!resolve) throw new Error(`no held turn ${id}`);
      fake.held.delete(id);
      resolve(result);
      await flush();
    },
    live() {
      const running = new Set(fake.runs.filter(r => fake.held.has(r.a.id)).map(r => r.a.id));
      const parked = new Set(fake.parks.map(p => p.a.id));
      return { running, parked };
    },
  };
  return fake;
}

const chief = { botId: "chief", destination: { kind: "standing_thread" as const, threadId: "chief-chat" } };
const beginReq = (patch: Partial<BeginRequest> = {}): BeginRequest => ({
  origin: { kind: "person", source: "chat", quote: "Ship the CSV export" },
  requester: { kind: "person", threadId: "chief-chat", chief: true },
  assignee: chief, brief: "Ship the CSV export", level: "auto", ...patch,
});
const toBot = (botId: string, parentId: string, brief = `Build it, ${botId}`, patch: Partial<EnqueueRequest> = {}): EnqueueRequest => ({
  parentId, origin: { kind: "person", source: "chat" },
  requester: { kind: "bot_turn", botId: "chief", threadId: "chief-chat", chief: true },
  assignee: { botId, destination: { kind: "work_thread", threadId: `${botId}-work` } },
  brief, levels: { own: "ask", chief: "auto" }, driverKind: "claudeAgent", ...patch,
});

interface World { store: RuntimeStore; runner: Fake; clock: FakeClock; runtime: Runtime; logs: string[]; limits: Partial<Limits> }
function world(script?: Script, limits: Partial<Limits> = {}, store = openRuntimeStore(":memory:"), ports: Pick<TurnRunner, "outward"> = {}): World {
  const runner = fakeRunner(script);
  if (ports.outward) runner.outward = ports.outward;
  const clock = fakeClock();
  const logs: string[] = [];
  const runtime = new Runtime(store, runner, { clock, limits, log: line => logs.push(line) });
  runtime.open();
  return { store, runner, clock, runtime, logs, limits };
}
const ok = (a: EnqueueResult): Assignment => { if (!a.ok) throw new Error(a.reason); return a.assignment; };
type EnqueueResult = ReturnType<Runtime["enqueue"]>;
const invariants = (w: World) => expect(checkInvariants(w.store, w.runner.live())).toEqual([]);

describe("Runtime: one tree, one lane", () => {
  it("runs a child, reports it once, then wakes the root with the settled children in one resume turn", async () => {
    const w = world();
    const root = w.runtime.begin(beginReq());
    expect(root.status).toBe("running");
    expect(root.executions).toBe(1);
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    expect(child).toMatchObject({ status: "queued", depth: 1, rootId: root.id, parentId: root.id, level: "auto", levelSource: "chief" });
    expect(w.runtime.liveEdges()).toEqual([{ sourceBotId: "chief", targetBotId: "builder", state: "queued", threadId: "builder-work" }]);
    w.runtime.tick();
    expect(w.runner.runs).toHaveLength(1);
    expect(w.runner.runs[0]!.input).toMatchObject({ resumed: false, restartNote: "", level: "auto", mode: "work" });
    expect(w.runner.runs[0]!.input.envelope).toContain(child.id);
    expect(w.store.get(child.id)?.status).toBe("running");
    await flush();
    expect(w.store.get(child.id)).toMatchObject({ status: "completed", outcome: "done", result: "builder done" });
    expect(w.runner.reports).toHaveLength(1);
    expect(w.runner.reports[0]).toMatchObject({ a: { id: child.id }, parent: { id: root.id } });
    const inbox = w.store.inbox({ botId: "chief", threadId: "chief-chat" });
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ assignmentId: child.id, kind: "settled" });
    expect(inbox[0]?.deliveredAt).toBeUndefined();
    expect(w.runtime.outstanding({ threadId: "chief-chat" })).toEqual([]);
    // the requesting turn ends: it waits, the tick owes it a resume turn
    w.runtime.end(root.id, { ok: true, text: "Handed to builder" });
    expect(w.store.get(root.id)?.status).toBe("waiting");
    w.runtime.tick();
    expect(w.runner.runs).toHaveLength(2);
    const resume = w.runner.runs[1]!;
    expect(resume.a.id).toBe(root.id);
    expect(resume.input.resumed).toBe(true);
    expect(resume.input.settled?.map(s => s.id)).toEqual([child.id]);
    expect(w.store.inbox({ botId: "chief", threadId: "chief-chat" })[0]?.deliveredAt).toBe(w.clock.t);
    await flush();
    const done = w.store.get(root.id)!;
    expect(done).toMatchObject({ status: "completed", outcome: "done", result: "chief done", executions: 2 });
    // a root its own turn ended is not reported into itself, yet counts as reported; it writes no item of its own
    expect(w.runner.reports).toHaveLength(1);
    expect(done.reportedAt).toBeDefined();
    expect(w.store.inbox({ threadId: "chief-chat" }).map(i => i.assignmentId)).toEqual([child.id]);
    expect(w.store.events(root.id).map(e => e.kind)).toEqual(["enqueued", "started", "waiting", "resume_due", "admitted", "started", "settled", "reported"]);
    invariants(w);
  });

  it("writes running before it runs, and a failed write starts nothing", async () => {
    const inner = openRuntimeStore(":memory:");
    let failOnce = true;
    const flaky: RuntimeStore = { ...inner, update(a, event) {
      if (event?.kind === "started" && a.parentId && failOnce) { failOnce = false; throw new Error("disk full"); }
      inner.update(a, event);
    } };
    const w = world(undefined, {}, flaky);
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.tick();
    expect(w.runner.runs).toHaveLength(0);
    expect(w.logs.some(l => /not written, nothing started/.test(l))).toBe(true);
    const row = inner.get(child.id)!;
    expect(row).toMatchObject({ status: "queued", executions: 0 });
    expect(inner.events(child.id).map(e => e.kind)).toEqual(["enqueued"]);
    expect(inner.get(root.id)?.budgets?.executions).toBe(1);
    w.runtime.tick();
    expect(w.runner.runs).toHaveLength(1);
    // the row said running (with its event) before run() saw it
    expect(w.runner.runs[0]!.a.status).toBe("running");
    expect(inner.events(child.id).map(e => e.kind)).toEqual(["enqueued", "admitted", "started"]);
    await flush();
    invariants(w);
  });

  it("dedupes the same brief under one parent and runs it again only with rework", async () => {
    const w = world();
    const root = w.runtime.begin(beginReq());
    const first = ok(w.runtime.enqueue(toBot("builder", root.id)));
    const again = w.runtime.enqueue(toBot("builder", root.id));
    expect(again).toMatchObject({ ok: true, duplicate: true, assignment: { id: first.id } });
    expect(w.store.get(root.id)?.budgets?.requests).toBe(1);
    w.runtime.tick(); await flush();
    expect(w.store.get(first.id)?.status).toBe("completed");
    expect(w.runtime.enqueue(toBot("builder", root.id))).toMatchObject({ ok: true, duplicate: true, assignment: { id: first.id } });
    const rework = ok(w.runtime.enqueue(toBot("builder", root.id, undefined, { rework: true })));
    expect(rework.id).not.toBe(first.id);
    expect(rework.rework).toBe(true);
    // a different place for the same words is different work
    const elsewhere = ok(w.runtime.enqueue(toBot("builder", root.id, undefined,
      { assignee: { botId: "builder", destination: { kind: "room_thread", threadId: "room-1", groupId: "g1" } } })));
    expect(elsewhere.id).not.toBe(rework.id);
    w.runtime.tick(); await flush();
    invariants(w);
  });

  // 2026-11-01 (reported: "bots get lost in their reasoning and loop"): every
  // settlement renews the root's budgets, so a requester that reworks the
  // same brief after each report (an unmet done_when, a result it keeps
  // second-guessing) ran it forever. The same brief to the same teammate
  // under one requester now runs at most 1 + MAX_REWORKS times; the next
  // rework is a typed refusal the turn reads, never a throw.
  it("bounds a requester that keeps reworking the same brief: the loop ends in a typed refusal", async () => {
    let w!: World;
    const refusals: string[] = [];
    w = world((a) => {
      if (a.assignee.botId === "chief") {
        const again = w.runtime.enqueue(toBot("builder", a.id, undefined, { rework: true }));
        if (!again.ok) refusals.push(again.reason);
      }
      return undefined;
    });
    const root = w.runtime.begin(beginReq());
    ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.end(root.id, { ok: true, text: "Handed to builder" });
    for (let i = 0; i < 40; i += 1) { w.runtime.tick(); await flush(); }
    const builderRuns = w.runner.runs.filter(r => r.a.assignee.botId === "builder").length;
    expect(builderRuns).toBe(1 + MAX_REWORKS);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatch(/already ran 4 times/);
    expect(w.store.get(root.id)?.status).toBe("completed");
    invariants(w);
  });

  // 2026-11-01: the same loop with a new brief each round ("try approach
  // 2", "try approach 3"...). Each settlement renews the window budgets and
  // no brief repeats, so nothing ended a requester that re-planned after
  // every report: before this guard it handed out work for as long as the
  // ticks lasted (200 rounds here). It now hands out at most
  // MAX_REQUESTS_PER_REQUESTER pieces of work over its whole life, then
  // reads a typed refusal telling it to report instead.
  it("bounds a requester that re-plans after every report with a new brief: the loop converges on a typed refusal", async () => {
    let w!: World;
    const refusals: string[] = [];
    let round = 1;
    w = world((a) => {
      if (a.assignee.botId === "chief") {
        round += 1;
        const again = w.runtime.enqueue(toBot("builder", a.id, `Try approach ${round}`));
        if (!again.ok) refusals.push(again.reason);
      }
      return undefined;
    });
    const root = w.runtime.begin(beginReq());
    ok(w.runtime.enqueue(toBot("builder", root.id, "Try approach 1")));
    w.runtime.end(root.id, { ok: true, text: "Handed to builder" });
    for (let i = 0; i < 400; i += 1) { w.runtime.tick(); await flush(); }
    const builderRuns = w.runner.runs.filter(r => r.a.assignee.botId === "builder").length;
    expect(builderRuns).toBe(MAX_REQUESTS_PER_REQUESTER);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatch(/report/i);
    expect(w.store.get(root.id)?.status).toBe("completed");
    invariants(w);
  });

  it("refuses with typed reasons: a parent that is not running, an ancestor, depth, the request budget, the host", () => {
    const w = world(undefined, { depth: 2, requests: 3 });
    const root = w.runtime.begin(beginReq());
    expect(w.runtime.enqueue(toBot("builder", "nope"))).toMatchObject({ ok: false, outcome: "refused", reason: /no longer exists/ });
    expect(w.runtime.enqueue(toBot("chief", root.id))).toMatchObject({ ok: false, outcome: "refused", reason: /ancestor/ });
    const lead = ok(w.runtime.enqueue(toBot("lead", root.id)));
    expect(w.runtime.enqueue(toBot("builder", lead.id))).toMatchObject({ ok: false, outcome: "refused", reason: /not running/ });
    w.runtime.tick();
    expect(w.store.get(lead.id)?.status).toBe("running");
    const deep = ok(w.runtime.enqueue({ ...toBot("builder", lead.id), requester: { kind: "bot_turn", botId: "lead", threadId: "lead-work" } }));
    expect(deep.depth).toBe(2);
    expect(w.runtime.enqueue({ ...toBot("tester", deep.id), requester: { kind: "bot_turn", botId: "builder", threadId: "builder-work" } }))
      .toMatchObject({ ok: false, outcome: "refused", reason: /not running/ });
    w.runtime.tick();
    expect(w.runtime.enqueue({ ...toBot("tester", deep.id), requester: { kind: "bot_turn", botId: "builder", threadId: "builder-work" } }))
      .toMatchObject({ ok: false, outcome: "refused", reason: /depth/ });
    w.runner.validateAnswer = "No route to that bot";
    expect(w.runtime.enqueue(toBot("ops", root.id))).toMatchObject({ ok: false, outcome: "refused", reason: "No route to that bot" });
    w.runner.validateAnswer = undefined;
    expect(w.runtime.enqueue(toBot("reviewer", root.id)).ok).toBe(true);
    expect(w.runtime.enqueue(toBot("writer", root.id))).toMatchObject({ ok: false, outcome: "budget", reason: /Request budget/ });
    expect(w.store.events(root.id).some(e => e.kind === "budget")).toBe(true);
    expect(w.store.all()).toHaveLength(4);
  });

  it("renews the root's budgets on progress, and never refuses the owed resume turn", async () => {
    const w = world(undefined, { requests: 2, executions: 2 });
    const root = w.runtime.begin(beginReq());
    const a = ok(w.runtime.enqueue(toBot("a", root.id)));
    const b = ok(w.runtime.enqueue(toBot("b", root.id)));
    expect(w.runtime.enqueue(toBot("c", root.id))).toMatchObject({ ok: false, outcome: "budget" });
    w.runtime.tick();
    // executions: the root's own turn plus one child; the second child is over
    expect(w.store.get(a.id)?.status).toBe("running");
    expect(w.store.get(b.id)).toMatchObject({ status: "failed", outcome: "budget" });
    await flush();
    // a settlement renewed every window
    expect(w.store.get(root.id)?.budgets).toMatchObject({ requests: 0, executions: 0, wakes: 1 });
    expect(w.runtime.enqueue(toBot("c", root.id)).ok).toBe(true);
    w.runtime.end(root.id, { ok: true, text: "waiting" });
    w.runtime.tick(); await flush(); w.runtime.tick();
    expect(w.store.get(root.id)?.status).toBe("running");
    expect(w.runner.runs.at(-1)?.a.id).toBe(root.id);
    await flush();
    expect(w.store.get(root.id)?.status).toBe("completed");
    invariants(w);
  });

  it("expires a queue entry that never started and a question nobody answered, never as completed", async () => {
    const w = world(undefined, { queueMs: 1_000, inputWaitMs: 5_000 });
    const root = w.runtime.begin(beginReq());
    w.runner.canStartAnswer = "builder is busy on another thread";
    const stuck = ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.tick(); w.runtime.tick();
    expect(w.store.events(stuck.id).filter(e => e.kind === "admitted")).toHaveLength(1);
    expect(w.store.events(stuck.id).at(-1)?.detail).toBe("waiting: builder is busy on another thread");
    w.clock.advance(1_001);
    w.runtime.tick();
    expect(w.store.get(stuck.id)).toMatchObject({ status: "expired", outcome: "expired", outcomeDetail: "never started" });
    expect(w.runner.reports.map(r => r.a.id)).toEqual([stuck.id]);
    w.runner.canStartAnswer = true;
    w.runner.script = () => ({ kind: "needs_input", question: "Which bucket?" });
    const asks = ok(w.runtime.enqueue(toBot("ops", root.id)));
    w.runtime.tick(); await flush();
    expect(w.store.get(asks.id)).toMatchObject({ status: "needs_input", question: "Which bucket?" });
    expect(w.runner.parks).toEqual([{ a: expect.objectContaining({ id: asks.id }), question: "Which bucket?" }]);
    expect(w.store.inbox({ threadId: "chief-chat" }).map(i => [i.assignmentId, i.kind])).toEqual([[stuck.id, "settled"], [asks.id, "needs_input"]]);
    // parked time is charged to no stall window, only to the input wait
    w.clock.advance(4_999);
    w.runtime.tick();
    expect(w.store.get(asks.id)?.status).toBe("needs_input");
    w.clock.advance(2);
    w.runtime.tick();
    expect(w.store.get(asks.id)).toMatchObject({ status: "expired", outcome: "expired", outcomeDetail: "the person did not answer" });
    expect(w.runner.reports.map(r => r.a.id)).toEqual([stuck.id, asks.id]);
    w.runtime.end(root.id, { ok: true, text: "" });
    w.runtime.tick(); await flush();
    invariants(w);
  });

  it("masks a held secret, even one with spaces, before an over-long answer is clipped", async () => {
    const secret = "alpha bravo charlie";
    const removeScrubber = addHeldSecretScrubber((text) => text.replaceAll(secret, HELD_SECRET_MASK));
    try {
      const w = world();
      w.runner.script = a => a.assignee.botId === "lead" && a.executions === 1 ? { kind: "needs_input", question: "Done?" } : undefined;
      const root = w.runtime.begin(beginReq());
      const lead = ok(w.runtime.enqueue(toBot("lead", root.id)));
      w.runtime.tick(); await flush();
      const leadIn = "x".repeat(11_990);
      expect(w.runtime.answer(lead.id, `${leadIn}${secret} and more`)).toBe(true);
      const stored = w.store.get(lead.id)?.answer ?? "";
      expect(stored.length).toBeLessThanOrEqual(12_000);
      expect(stored).not.toContain("alpha");
      expect(stored).toContain(HELD_SECRET_MASK);
      expect(w.runtime.answer(lead.id, "short")).toBe(false);
    } finally {
      removeScrubber();
    }
  });

  it("clips the masked form of an over-long parked answer at any position relative to a held secret", async () => {
    const limit = 12_000;
    const secret = fc.array(fc.constantFrom("a", "7", " ", "é", "🙂"), { minLength: 2, maxLength: 30 })
      .map(parts => parts.join(""));
    const answerParts = secret.chain(value => fc.record({
      secret: fc.constant(value),
      // A positive offset puts the cut inside the original secret.
      offset: fc.integer({ min: -5, max: value.length + 5 }),
      suffixLength: fc.integer({ min: 6, max: 30 }),
    }));

    await fc.assert(fc.asyncProperty(answerParts, async ({ secret, offset, suffixLength }) => {
      const prefix = "x".repeat(limit - offset);
      const suffix = "z".repeat(suffixLength);
      const removeScrubber = addHeldSecretScrubber(text => text.replaceAll(secret, HELD_SECRET_MASK));
      const w = world(() => ({ kind: "needs_input", question: "Done?" }));
      try {
        const root = w.runtime.begin(beginReq());
        const lead = ok(w.runtime.enqueue(toBot("lead", root.id)));
        w.runtime.tick();
        await flush();
        expect(w.runtime.answer(lead.id, prefix + secret + suffix)).toBe(true);
        const answer = w.store.get(lead.id)?.answer;
        expect(answer === (prefix + HELD_SECRET_MASK + suffix).slice(0, limit)).toBe(true);
      } finally {
        removeScrubber();
        w.runtime.close();
        w.store.close();
      }
    }), { seed: 6153, numRuns: 60 });
  });

  it("answers a parked question and the results that settled meanwhile in one resume", async () => {
    const w = world();
    let helperId = "";
    // the lead's turn hands out work, then asks the person
    w.runner.script = a => {
      if (a.assignee.botId !== "lead" || a.executions > 1) return undefined;
      helperId = ok(w.runtime.enqueue({ ...toBot("helper", a.id), requester: { kind: "bot_turn", botId: "lead", threadId: "lead-work" } })).id;
      return { kind: "needs_input", question: "Prod or staging?" };
    };
    const root = w.runtime.begin(beginReq());
    const lead = ok(w.runtime.enqueue(toBot("lead", root.id)));
    w.runtime.tick(); await flush();
    expect(w.store.get(lead.id)?.status).toBe("needs_input");
    expect(w.runtime.answer("nope", "x")).toBe(false);
    // the lead's own teammate finishes while the lead is parked
    w.runtime.tick(); await flush();
    expect(w.store.get(helperId)?.status).toBe("completed");
    expect(w.store.get(lead.id)?.status).toBe("needs_input");
    expect(w.runtime.answer(lead.id, "Staging")).toBe(true);
    // the helper's result is still on the lane: the answer rides its resume
    expect(w.store.get(lead.id)).toMatchObject({ status: "resume", answer: "Staging" });
    expect(w.store.get(lead.id)?.question).toBeUndefined();
    w.runtime.tick();
    const turn = w.runner.runs.find(r => r.a.id === lead.id && r.input.answer === "Staging")!;
    expect(turn.input.turn).toBe("resume");
    expect(turn.input.envelope).toContain("Staging");
    expect(turn.input.settled?.map(s => s.id)).toEqual([helperId]);
    expect(w.store.inbox({ botId: "lead", threadId: "lead-work" }).map(i => i.deliveredAt !== undefined)).toEqual([true]);
    await flush();
    expect(w.store.get(lead.id)).toMatchObject({ status: "completed", executions: 2 });
    expect(w.store.get(lead.id)?.answer).toBeUndefined();
    invariants(w);
  });

  it("keeps a running assignment's lastActivityAt fresh on real progress", async () => {
    const w = world(() => "hold");
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.tick();
    const stamped = w.store.get(child.id)!.lastActivityAt;
    w.clock.advance(500);
    w.runtime.progress(child.id);
    expect(w.store.get(child.id)!.lastActivityAt).toBe(stamped);
    w.clock.advance(10_000);
    w.runtime.progress(child.id);
    expect(w.store.get(child.id)!.lastActivityAt).toBe(stamped + 10_500);
    expect(w.store.get(root.id)!.lastActivityAt).toBe(stamped + 10_500);
  });

  it("stalls a turn with no activity on the monotonic clock, and a tree with no progress, but never a parked tree", async () => {
    const w = world(() => "hold", { turnStallMs: 1_000, stallMs: 10_000 });
    const root = w.runtime.begin(beginReq());
    const a = ok(w.runtime.enqueue(toBot("a", root.id)));
    w.runtime.tick();
    const signal = w.runner.runs[0]!.signal;
    w.clock.advance(900);
    w.runtime.progress(a.id);
    w.clock.advance(900);
    w.runtime.tick();
    expect(w.store.get(a.id)?.status).toBe("running");
    w.clock.advance(200);
    w.runtime.tick();
    expect(w.store.get(a.id)).toMatchObject({ status: "failed", outcome: "stalled" });
    expect(signal.aborted).toBe(true);
    expect(w.store.inbox({ threadId: "chief-chat" }).map(i => i.kind)).toEqual(["stalled"]);
    // the late result of an aborted turn changes nothing
    await w.runner.release(a.id, { kind: "completed", text: "too late" });
    expect(w.store.get(a.id)?.result).not.toBe("too late");
    // a tree parked on the person never stalls; one with nothing happening does
    w.runner.script = a => a.assignee.botId === "b" ? { kind: "needs_input", question: "?" } : "hold";
    const b = ok(w.runtime.enqueue(toBot("b", root.id)));
    w.runtime.tick(); await flush();
    w.runtime.end(root.id, { ok: true, text: "" });
    // b's question resumes the root once; that turn hands out nothing
    w.runtime.tick();
    expect(w.runner.runs.at(-1)).toMatchObject({ a: { id: root.id }, input: { turn: "resume", asked: [expect.objectContaining({ id: b.id })] } });
    await w.runner.release(root.id, { kind: "completed", text: "told the person" });
    expect(w.store.get(root.id)?.status).toBe("waiting");
    w.clock.advance(10_001);
    w.runtime.tick();
    expect(w.store.get(root.id)?.status).toBe("waiting");
    w.runtime.answer(b.id, "yes");
    w.runner.canStartAnswer = false;
    w.clock.advance(10_001);
    w.runtime.tick();
    expect(w.store.get(root.id)).toMatchObject({ status: "failed", outcome: "stalled" });
    expect(w.store.get(b.id)).toMatchObject({ status: "failed", outcome: "stalled" });
    expect(w.store.events(root.id).some(e => e.kind === "stalled")).toBe(true);
    // the root ended alone: reported into its own conversation
    expect(w.runner.reports.map(r => r.a.id)).toEqual([a.id, b.id, root.id]);
    invariants(w);
  });

  it("reconciles a restart from stored data: rerun once, cut after handing out work, re-park, fail a rerun cut again", async () => {
    const store = openRuntimeStore(":memory:");
    const first = world(() => "hold", {}, store);
    const root = first.runtime.begin(beginReq());
    const solo = ok(first.runtime.enqueue(toBot("solo", root.id)));
    const lead = ok(first.runtime.enqueue(toBot("lead", root.id)));
    const asker = ok(first.runtime.enqueue(toBot("asker", root.id)));
    first.runtime.tick();
    expect(first.runner.runs).toHaveLength(3);
    // the lead handed out work before the cut; the asker is parked
    const helper = ok(first.runtime.enqueue({ ...toBot("helper", lead.id), requester: { kind: "bot_turn", botId: "lead", threadId: "lead-work" } }));
    await first.runner.release(asker.id, { kind: "needs_input", question: "Region?" });
    first.runtime.close();
    first.runtime.tick();
    // a failure during teardown is left for the next boot to find cut
    await first.runner.release(lead.id, { kind: "failed", outcome: "provider_error", text: "killed" });
    expect(store.get(lead.id)?.status).toBe("running");

    const second = world(undefined, {}, store);
    expect(store.get(solo.id)).toMatchObject({ status: "queued", restart: "rerun", restarts: 1 });
    expect(store.get(lead.id)).toMatchObject({ status: "waiting", restart: "cut", restarts: 0 });
    expect(store.get(asker.id)?.status).toBe("needs_input");
    expect(second.runner.parks).toEqual([{ a: expect.objectContaining({ id: asker.id }), question: "Region?" }]);
    // the host's own root turn was cut too, after handing out work
    expect(store.get(root.id)).toMatchObject({ status: "waiting", restart: "cut", restarts: 0 });
    expect(store.get(helper.id)?.status).toBe("queued");
    expect(store.events(solo.id).at(-1)).toMatchObject({ kind: "restart_reconciled", detail: "queued: rerun 1" });
    expect(store.events(lead.id).at(-1)).toMatchObject({ kind: "restart_reconciled", detail: expect.stringMatching(/^waiting: cut/) });
    second.runtime.tick();
    const rerun = second.runner.runs.find(r => r.a.id === solo.id)!;
    expect(rerun.input.resumed).toBe(true);
    expect(rerun.input.restartNote).toMatch(/restarted while your previous turn/);
    await flush();
    expect(store.get(solo.id)?.status).toBe("completed");
    expect(store.get(solo.id)?.restart).toBeUndefined();
    second.runtime.tick(); await flush();
    expect(store.get(helper.id)?.status).toBe("completed");
    second.runtime.tick();
    const leadResume = second.runner.runs.find(r => r.a.id === lead.id)!;
    expect(leadResume.input.restartNote).toMatch(/restarted before your previous turn here finished/);
    expect(leadResume.input.settled?.map(s => s.id)).toEqual([helper.id]);
    await flush();
    second.runtime.answer(asker.id, "eu");
    second.runtime.tick(); await flush();
    second.runtime.tick();
    // the parked asker's question resumed the root once, before anything settled
    const rootRuns = second.runner.runs.filter(r => r.a.id === root.id);
    expect(rootRuns.map(r => [r.input.asked?.map(a => a.id), r.input.settled?.map(s => s.id).length ?? 0]))
      .toEqual([[[asker.id], 0], [undefined, 3]]);
    expect(rootRuns[0]!.input.restartNote).toBe("");
    const rootResume = rootRuns[1]!;
    expect(rootResume.input.resumed).toBe(true);
    expect(rootResume.input.settled?.map(s => s.id)).toEqual([solo.id, lead.id, asker.id]);
    expect(rootResume.input.restartNote).toMatch(/restarted before your previous turn here finished.*A restart cut these teammates' turns: solo \(resumed once in place/);
    await flush();
    expect(store.get(root.id)?.status).toBe("completed");
    invariants(second);

    // a rerun cut a second time ends failed(interrupted) and is reported
    const third = world(() => "hold", {}, store);
    const root2 = third.runtime.begin(beginReq());
    const twice = ok(third.runtime.enqueue(toBot("twice", root2.id)));
    third.runtime.tick();
    third.runtime.close();
    const fourth = world(() => "hold", {}, store);
    expect(store.get(twice.id)).toMatchObject({ status: "queued", restarts: 1 });
    fourth.runtime.tick();
    fourth.runtime.close();
    const fifth = world(undefined, {}, store);
    expect(store.get(twice.id)).toMatchObject({ status: "failed", outcome: "interrupted", restarts: 1, result: CUT_TWICE });
    expect(fifth.runner.reports.map(r => r.a.id)).toEqual([twice.id]);
    // the host's root turn was cut after handing out work: its resume says so
    expect(store.get(root2.id)).toMatchObject({ status: "waiting", restart: "cut", restarts: 0 });
    fifth.runtime.tick();
    expect(fifth.runner.runs[0]!.input.restartNote).toMatch(/cut again while resuming/);
    await flush();
    expect(store.get(root2.id)?.status).toBe("completed");
    invariants(fifth);
    store.close();
  });

  it("charges the request budget once per fan-out, and still refuses the next call", () => {
    const w = world(() => "hold", { requests: 1 });
    const root = w.runtime.begin(beginReq());
    ok(w.runtime.enqueue({ ...toBot("builder", root.id), fanOut: "call-1" }));
    ok(w.runtime.enqueue({ ...toBot("tester", root.id), fanOut: "call-1" }));
    expect(w.store.get(root.id)?.budgets?.requests).toBe(1);
    expect(w.store.children(root.id).map(c => c.fanOut)).toEqual(["call-1", "call-1"]);
    expect(w.runtime.enqueue({ ...toBot("scout", root.id), fanOut: "call-2" })).toMatchObject({ ok: false, outcome: "budget" });
    expect(w.runtime.enqueue(toBot("scout", root.id))).toMatchObject({ ok: false, outcome: "budget" });
  });

  it("records an expired question's reason on the node that asked it, never on the work under it", async () => {
    const w = world(() => "hold", { inputWaitMs: 5_000 });
    const root = w.runtime.begin(beginReq());
    const lead = ok(w.runtime.enqueue(toBot("lead", root.id)));
    w.runtime.tick();
    const helper = ok(w.runtime.enqueue({ ...toBot("helper", lead.id), requester: { kind: "bot_turn", botId: "lead", threadId: "lead-work" } }));
    w.runtime.tick();
    await w.runner.release(lead.id, { kind: "needs_input", question: "Which bucket?" });
    expect(w.store.get(lead.id)?.status).toBe("needs_input");
    w.clock.advance(5_001);
    w.runtime.tick();
    expect(w.store.get(lead.id)).toMatchObject({ status: "expired", outcome: "expired", outcomeDetail: "the person did not answer" });
    expect(w.store.get(helper.id)).toMatchObject({ status: "expired", outcome: "expired", outcomeDetail: "Stopped with the request it was for" });
    expect(w.runner.reports.filter(r => r.a.outcomeDetail === "the person did not answer").map(r => r.a.id)).toEqual([lead.id]);
  });

  it("cancels down the tree, aborts running turns and reports each stop", async () => {
    const w = world(() => "hold");
    const root = w.runtime.begin(beginReq());
    const lead = ok(w.runtime.enqueue(toBot("lead", root.id)));
    w.runtime.tick();
    const helper = ok(w.runtime.enqueue({ ...toBot("helper", lead.id), requester: { kind: "bot_turn", botId: "lead", threadId: "lead-work" } }));
    w.runtime.tick();
    const signals = w.runner.runs.map(r => r.signal);
    w.runtime.cancel(lead.id);
    expect(w.store.get(helper.id)).toMatchObject({ status: "cancelled", outcome: "stopped", outcomeDetail: "Stopped with the request it was for" });
    expect(w.store.get(lead.id)).toMatchObject({ status: "cancelled", outcome: "stopped", outcomeDetail: "Stopped by user" });
    expect(signals.every(s => s.aborted)).toBe(true);
    expect(w.runner.reports.map(r => r.a.id)).toEqual([helper.id, lead.id]);
    expect(w.runtime.liveEdges()).toEqual([]);
    // a harness stop is a failure with its own cause, never the person's Stop
    const other = ok(w.runtime.enqueue(toBot("other", root.id)));
    w.runtime.cancel(other.id, "Provider reloaded", "failed");
    expect(w.store.get(other.id)).toMatchObject({ status: "failed", outcome: "interrupted", outcomeDetail: "Provider reloaded" });
    w.runtime.cancel(root.id);
    expect(w.store.get(root.id)?.status).toBe("cancelled");
    expect(w.runner.reports.at(-1)?.a.id).toBe(root.id);
    invariants(w);
  });

  it("stops awaiting: queued work is dropped, a teammate mid-turn keeps its process and still reports", async () => {
    const w = world(() => "hold");
    const root = w.runtime.begin(beginReq());
    const running = ok(w.runtime.enqueue(toBot("running", root.id)));
    w.runtime.tick();
    w.runner.canStartAnswer = false;
    const queued = ok(w.runtime.enqueue(toBot("queued", root.id)));
    w.runtime.tick();
    const left = w.runtime.stopRequester({ threadId: "chief-chat" });
    expect(left.map(a => a.id)).toEqual([running.id]);
    expect(w.store.get(queued.id)).toMatchObject({ status: "cancelled", outcomeDetail: "Stopped before it started" });
    expect(w.store.get(root.id)).toMatchObject({ status: "cancelled", outcome: "stopped" });
    expect(w.runner.runs[0]!.signal.aborted).toBe(false);
    await w.runner.release(running.id, { kind: "completed", text: "finished anyway" });
    expect(w.store.get(running.id)).toMatchObject({ status: "completed", result: "finished anyway" });
    expect(w.runner.reports.map(r => r.a.id)).toEqual([queued.id, root.id, running.id]);
    w.runtime.tick();
    expect(w.store.get(root.id)?.status).toBe("cancelled");
    expect(w.runner.runs).toHaveLength(1);
    expect(w.runtime.stopRequester({ threadId: "chief-chat" })).toEqual([]);
    invariants(w);
  });

  it("completes a poll root without a turn and hands its children's lane to poll()", async () => {
    const w = world();
    const ext = { kind: "external_runtime" as const, runId: "run-1" };
    const root = w.runtime.begin(beginReq({ requester: ext, origin: { kind: "outside", source: "external_runtime" }, reply: "poll" }));
    const a = ok(w.runtime.enqueue(toBot("a", root.id, "Do A", { requester: ext, reply: "poll" })));
    const b = ok(w.runtime.enqueue(toBot("b", root.id, "Do B", { requester: ext, reply: "poll" })));
    // outside lineage: the origin is copied down and nothing is inherited
    expect([a.origin.kind, b.level, b.levelSource]).toEqual(["outside", "ask", "own"]);
    expect(w.runtime.outstanding({ runId: "run-1" }).map(x => x.id)).toEqual([root.id]);
    w.runtime.end(root.id, { ok: true, text: "started two" });
    w.runtime.tick(); await flush(); w.runtime.tick();
    expect(w.store.get(root.id)).toMatchObject({ status: "completed", outcome: "done" });
    expect(w.runner.runs.map(r => r.a.id).sort()).toEqual([a.id, b.id].sort());
    // the root ended without a turn of its own: reported, like one a restart ended
    expect(w.runner.reports.map(r => r.a.id)).toEqual([a.id, b.id, root.id]);
    expect(w.runtime.outstanding({ runId: "run-1" })).toEqual([]);
    const polled = w.runtime.poll({ runId: "run-1" });
    expect(polled.items.map(i => [i.assignmentId, i.kind])).toEqual([[a.id, "settled"], [b.id, "settled"]]);
    expect(polled.assignments.map(x => x.id)).toEqual([a.id, b.id]);
    expect(w.runtime.poll({ runId: "run-1" }).items).toEqual([]);
    expect(w.runtime.status(root.id)?.inbox.map(i => i.deliveredAt !== undefined)).toEqual([true, true]);
    invariants(w);
  });

  it("reads a host that throws as not now, and reports exactly once after a report that failed", async () => {
    const w = world();
    const root = w.runtime.begin(beginReq());
    const a = ok(w.runtime.enqueue(toBot("a", root.id)));
    w.runner.canStartAnswer = () => { throw new Error("slots unavailable"); };
    w.runtime.tick();
    expect(w.store.get(a.id)?.status).toBe("queued");
    expect(w.logs.some(l => /canStart threw/.test(l))).toBe(true);
    w.runner.canStartAnswer = true;
    w.runner.reportThrows = 1;
    w.runtime.tick(); await flush();
    expect(w.store.get(a.id)?.status).toBe("completed");
    expect(w.store.get(a.id)?.reportedAt).toBeUndefined();
    expect(w.store.inbox({ threadId: "chief-chat" })).toEqual([]);
    w.runtime.tick();
    expect(w.runner.reports.map(r => r.a.id)).toEqual([a.id]);
    expect(w.store.get(a.id)?.reportedAt).toBeDefined();
    expect(w.store.inbox({ threadId: "chief-chat" })).toHaveLength(1);
    w.runtime.tick();
    expect(w.runner.reports).toHaveLength(1);
    // a run that throws is a failed turn, not a hang
    w.runner.script = () => { throw new Error("engine gone"); };
    const b = ok(w.runtime.enqueue(toBot("b", root.id)));
    w.runtime.tick(); await flush();
    expect(w.store.get(b.id)).toMatchObject({ status: "failed", outcome: "provider_error", result: "Error: engine gone" });
    w.runtime.end(root.id, { ok: true, text: "" });
    w.runner.script = () => undefined;
    w.runtime.tick(); await flush();
    invariants(w);
  });

  it("never overlaps turns in one conversation, waits on a running same-room speaker, and batches change notices per tick", async () => {
    const w = world(() => "hold");
    const root = w.runtime.begin(beginReq());
    const sameThread = { botId: "builder", destination: { kind: "work_thread" as const, threadId: "builder-work" } };
    const one = ok(w.runtime.enqueue(toBot("builder", root.id, "One", { assignee: sameThread })));
    const two = ok(w.runtime.enqueue(toBot("builder", root.id, "Two", { assignee: sameThread })));
    const notice = ok(w.runtime.enqueue(toBot("ops", root.id, "FYI", { mode: "notify" })));
    expect(notice.reply).toBe("none");
    const before = w.runner.changes.length;
    w.runtime.tick();
    expect(w.runner.changes.length - before).toBe(1);
    expect(w.runner.runs.map(r => r.a.id)).toEqual([one.id, notice.id]);
    await w.runner.release(one.id, { kind: "completed", text: "one" });
    w.runtime.tick();
    expect(w.runner.runs.map(r => r.a.id)).toEqual([one.id, notice.id, two.id]);
    // a one-way notice neither holds its requester nor comes back to it
    await w.runner.release(two.id, { kind: "completed", text: "two" });
    w.runtime.end(root.id, { ok: true, text: "" });
    w.runtime.tick();
    expect(w.store.get(root.id)?.status).toBe("running");
    expect(w.runner.runs.at(-1)?.input.settled?.map(s => s.id)).toEqual([one.id, two.id]);
    await w.runner.release(root.id, { kind: "completed", text: "synth" });
    expect(w.store.get(root.id)?.status).toBe("completed");
    await w.runner.release(notice.id, { kind: "completed", text: "noted" });
    expect(w.store.inbox({ botId: "chief", threadId: "chief-chat" }).map(i => i.assignmentId)).toEqual([one.id, two.id]);
    invariants(w);
  });
});

describe("Runtime: host-named roots and request marks", () => {
  it("begins a root under the id the host names, or a fresh uuid", () => {
    const w = world();
    const named = w.runtime.begin(beginReq({ id: "gen-1" }));
    expect(named).toMatchObject({ id: "gen-1", rootId: "gen-1", status: "running" });
    expect(w.store.get("gen-1")?.id).toBe("gen-1");
    const fresh = w.runtime.begin(beginReq());
    expect(fresh.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(fresh.rootId).toBe(fresh.id);
  });

  it("copies approved and batchKey onto the row and keeps them through the store", async () => {
    const w = world();
    const root = w.runtime.begin(beginReq({ id: "gen-2" }));
    const marked = ok(w.runtime.enqueue(toBot("builder", root.id, undefined, { approved: true, batchKey: "batch-1" })));
    expect(marked).toMatchObject({ approved: true, batchKey: "batch-1" });
    expect(w.store.get(marked.id)).toMatchObject({ approved: true, batchKey: "batch-1" });
    const plain = ok(w.runtime.enqueue(toBot("tester", root.id)));
    expect(plain.approved).toBeUndefined();
    expect(plain.batchKey).toBeUndefined();
    expect("approved" in w.store.get(plain.id)!).toBe(false);
    w.runtime.tick(); await flush();
    expect(w.store.get(marked.id)).toMatchObject({ status: "completed", approved: true, batchKey: "batch-1" });
    invariants(w);
  });

  // port de l'amont
  it("ends a root the host's watchdog stopped as stalled, any other failed root as a provider error", () => {
    const w = world();
    w.runtime.begin(beginReq({ id: "gen-3" }));
    w.runtime.end("gen-3", { ok: false, text: "No activity for 20 minutes, so the turn was stopped.", stalled: true });
    expect(w.store.get("gen-3")).toMatchObject({ status: "failed", outcome: "stalled" });
    w.runtime.begin(beginReq({ id: "gen-4" }));
    w.runtime.end("gen-4", { ok: false, text: "The engine exited" });
    expect(w.store.get("gen-4")).toMatchObject({ status: "failed", outcome: "provider_error" });
    invariants(w);
  });
});

describe("access rechecked while work runs", () => {
  it("fails a running child whose route closes, drops its words, and the resume carries only the reason", async () => {
    const w = world(() => "hold");
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.tick();
    expect(w.store.get(child.id)?.status).toBe("running");
    const signal = w.runner.runs[0]!.signal;
    // The route closes under the running turn: only this child is refused.
    w.runner.validate = a => a.id === child.id ? "Room work cannot cross the sender's section boundary" : undefined;
    w.runtime.tick();
    expect(w.store.get(child.id)).toMatchObject({ status: "failed", outcome: "refused", result: "Room work cannot cross the sender's section boundary" });
    expect(signal.aborted).toBe(true);
    // The late reply of the aborted turn changes nothing.
    await w.runner.release(child.id, { kind: "completed", text: "PRIVATE_RESULT" });
    expect(w.store.get(child.id)?.result).not.toContain("PRIVATE");
    w.runtime.end(root.id, { ok: true, text: "handed out" });
    w.runtime.tick();
    const resume = w.runner.runs.find(r => r.a.id === root.id && r.input.resumed);
    expect(resume?.input.settled?.map(s => s.result)).toEqual(["Room work cannot cross the sender's section boundary"]);
    invariants(w);
  });

  it("drops a reply that lands after the route closed, before any tick could notice", async () => {
    const w = world(() => "hold");
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.tick();
    w.runner.validate = a => a.id === child.id ? "The recipient is not an allowed peer of the sender" : undefined;
    await w.runner.release(child.id, { kind: "completed", text: "PRIVATE_RESULT" });
    expect(w.store.get(child.id)).toMatchObject({ status: "failed", outcome: "refused", result: "The recipient is not an allowed peer of the sender" });
    expect(w.runner.reports.map(r => r.a.id)).toEqual([child.id]);
    invariants(w);
  });
});

describe("an answer shared between two trees", () => {
  it.each([[undefined, 1], ["Not for this room", 2]])("is given only where it may be read (%s)", async (problem, runs) => {
    const w = world(() => "hold");
    const [one, two] = ["a", "b"].map(at => w.runtime.begin(beginReq({ person: "ada",
      assignee: { botId: "chief", destination: { kind: "standing_thread", threadId: `chief-${at}` } } })));
    const first = ok(w.runtime.enqueue(toBot("builder", one!.id, "Same words")));
    const joined = ok(w.runtime.enqueue(toBot("builder", two!.id, "Same words",
      { assignee: { botId: "builder", destination: { kind: "work_thread", threadId: "builder-room" } } })));
    expect(joined.joins).toBe(first.id);
    w.runtime.tick();
    w.runner.validate = a => a.id === joined.id && a.status === "completed" ? problem : undefined;
    await w.runner.release(first.id, { kind: "completed", text: "PRIVATE_RESULT" });
    w.runtime.tick();
    expect(w.runner.runs.filter(r => r.a.assignee.botId === "builder")).toHaveLength(runs);
    expect(w.store.get(joined.id)).toMatchObject(problem ? { status: "running", result: "" } : { status: "completed", result: "PRIVATE_RESULT" });
  });
});

describe("a resume turn a restart cut", () => {
  it("runs again with the same settled results, as a rerun, not as a fresh resume", async () => {
    const store = openRuntimeStore(":memory:");
    const first = world(() => "hold", {}, store);
    const root = first.runtime.begin(beginReq());
    const child = ok(first.runtime.enqueue(toBot("builder", root.id)));
    first.runtime.tick();
    await first.runner.release(child.id, { kind: "completed", text: "built" });
    first.runtime.end(root.id, { ok: true, text: "handed out" });
    first.runtime.tick();
    const resume = first.runner.runs.find(r => r.a.id === root.id)!;
    expect(resume.input.turn).toBe("resume");
    expect(resume.input.settled?.map(s => s.id)).toEqual([child.id]);
    // The restart lands while the resume turn runs: it is run again, in
    // place, still returning the child's result, and marked as a rerun.
    first.runtime.close();
    const second = world(() => "hold", {}, store);
    expect(store.get(root.id)).toMatchObject({ status: "resume", restart: "rerun", restarts: 1 });
    second.runtime.tick();
    const rerun = second.runner.runs.find(r => r.a.id === root.id)!;
    expect(rerun.input.turn).toBe("resume");
    expect(rerun.input.settled?.map(s => s.id)).toEqual([child.id]);
    expect(rerun.input.restartNote).toContain("this turn continues it");
    await second.runner.release(root.id, { kind: "completed", text: "reviewed" });
    expect(store.get(root.id)).toMatchObject({ status: "completed", executions: 3 });
    invariants(second);
  });
});

describe("Runtime: a teammate's question reaches the requester waiting on it", () => {
  const asks: Script = (a, input) => a.assignee.botId === "builder" && input.answer === undefined ? { kind: "needs_input", question: "Which region?" }
    : a.assignee.botId === "tester" ? "hold" : undefined;
  const runsOf = (w: World, id: string) => w.runner.runs.filter(r => r.a.id === id);

  it("keeps the requester waiting when a teammate needs the person to act on a card", async () => {
    const w = world((a, input) => a.assignee.botId === "builder" && input.answer === undefined
      ? { kind: "needs_input", question: "Provide the key", cards: ["credential-card"] } : undefined);
    const root = w.runtime.begin(beginReq());
    const builder = ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.end(root.id, { ok: true, text: "Handed out" });
    w.runtime.tick(); await flush();
    expect(w.store.get(builder.id)?.cards).toEqual(["credential-card"]);
    w.runtime.tick(); await flush();
    expect(runsOf(w, root.id)).toHaveLength(0);
    expect(w.store.get(root.id)?.status).toBe("waiting");

    expect(w.runtime.answer(builder.id, "Key provided")).toBe(true);
    w.runtime.tick(); await flush();
    w.runtime.tick(); await flush();
    expect(runsOf(w, root.id)).toHaveLength(1);
    expect(runsOf(w, root.id)[0]!.input.settled?.map(child => child.id)).toEqual([builder.id]);
    invariants(w);
  });

  it("resumes the requester once with the question, keeps the sibling awaited, and resumes it again only when everything settled", async () => {
    const w = world(asks);
    const root = w.runtime.begin(beginReq());
    const builder = ok(w.runtime.enqueue(toBot("builder", root.id)));
    const tester = ok(w.runtime.enqueue(toBot("tester", root.id)));
    w.runtime.end(root.id, { ok: true, text: "Handed out" });
    w.runtime.tick(); await flush();
    expect(w.store.get(builder.id)).toMatchObject({ status: "needs_input", question: "Which region?" });
    expect(w.store.get(root.id)?.status).toBe("waiting");

    w.runtime.tick();
    expect(runsOf(w, root.id)).toHaveLength(1);
    const resume = runsOf(w, root.id)[0]!.input;
    expect(resume).toMatchObject({ turn: "resume", resumed: true });
    expect(resume.asked?.map(a => [a.id, a.question])).toEqual([[builder.id, "Which region?"]]);
    expect(resume.settled).toBeUndefined();
    expect(w.store.get(root.id)?.carrying).toEqual([builder.id]);
    expect(w.store.inbox({ threadId: "chief-chat" }, true)).toEqual([]);
    await flush();
    expect(w.store.get(root.id)?.status).toBe("waiting");
    expect(w.store.get(root.id)?.carrying).toBeUndefined();
    expect(w.store.get(tester.id)?.status).toBe("running");
    w.runtime.tick(); await flush(); w.runtime.tick(); await flush();
    expect(runsOf(w, root.id)).toHaveLength(1);

    expect(w.runtime.answer(builder.id, "eu-west")).toBe(true);
    w.runtime.tick(); await flush();
    expect(runsOf(w, builder.id).at(-1)?.input).toMatchObject({ turn: "answered", answer: "eu-west" });
    expect(w.store.get(builder.id)?.status).toBe("completed");
    w.runtime.tick(); await flush();
    expect(runsOf(w, root.id)).toHaveLength(1);
    expect(w.store.get(root.id)?.status).toBe("waiting");

    await w.runner.release(tester.id, { kind: "completed", text: "tested" });
    w.runtime.tick();
    const final = runsOf(w, root.id)[1]!.input;
    expect(final.settled?.map(a => a.id)).toEqual([builder.id, tester.id]);
    expect(final.asked).toBeUndefined();
    await flush();
    expect(w.store.get(root.id)?.status).toBe("completed");
    expect(w.store.events(root.id).filter(e => e.kind === "resume_due").map(e => e.detail)).toEqual(["resume: a teammate asks", "resume"]);
    invariants(w);
  });

  it("a question parked before a restart resumes the requester once after it, and not again after the next restart", async () => {
    const store = openRuntimeStore(":memory:");
    const first = world(asks, {}, store);
    const root = first.runtime.begin(beginReq());
    const builder = ok(first.runtime.enqueue(toBot("builder", root.id)));
    ok(first.runtime.enqueue(toBot("tester", root.id)));
    first.runtime.end(root.id, { ok: true, text: "Handed out" });
    first.runtime.tick(); await flush();
    expect(store.get(builder.id)?.status).toBe("needs_input");
    first.runtime.close();

    const second = world(asks, {}, store);
    second.runtime.tick();
    expect(runsOf(second, root.id).map(r => r.input.asked?.map(a => a.id))).toEqual([[builder.id]]);
    await flush();
    expect(store.get(root.id)?.status).toBe("waiting");
    second.runtime.close();

    const third = world(asks, {}, store);
    third.runtime.tick(); await flush(); third.runtime.tick(); await flush();
    expect(runsOf(third, root.id)).toEqual([]);
    expect(store.get(root.id)?.status).toBe("waiting");
    expect(store.get(builder.id)?.status).toBe("needs_input");
    expect(third.runner.parks.map(p => p.a.id)).toEqual([builder.id]);
    invariants(third);
  });

  it("an unanswered question still expires on its own clock, and the expiry resumes the requester with the results", async () => {
    const w = world((a, input) => a.assignee.botId === "builder" && input.answer === undefined ? { kind: "needs_input", question: "Which region?" } : undefined,
      { inputWaitMs: 60_000 });
    const root = w.runtime.begin(beginReq());
    const builder = ok(w.runtime.enqueue(toBot("builder", root.id)));
    const tester = ok(w.runtime.enqueue(toBot("tester", root.id)));
    w.runtime.end(root.id, { ok: true, text: "Handed out" });
    w.runtime.tick(); await flush();
    w.runtime.tick();
    expect(runsOf(w, root.id).map(r => [r.input.asked?.map(a => a.id), r.input.settled?.map(a => a.id)])).toEqual([[[builder.id], [tester.id]]]);
    await flush();
    w.clock.advance(60_000);
    w.runtime.tick();
    expect(w.store.get(builder.id)?.status).toBe("needs_input");
    w.clock.advance(1);
    w.runtime.tick();
    expect(w.store.get(builder.id)).toMatchObject({ status: "expired", outcome: "expired", outcomeDetail: "the person did not answer" });
    expect(runsOf(w, root.id)).toHaveLength(2);
    expect(runsOf(w, root.id)[1]!.input.settled?.map(a => a.id)).toEqual([builder.id, tester.id]);
    await flush();
    expect(w.store.get(root.id)?.status).toBe("completed");
    invariants(w);
  });

  it("a question answered while the requester's thread was busy does not resume it with nothing to review", async () => {
    const w = world(asks);
    const root = w.runtime.begin(beginReq());
    const builder = ok(w.runtime.enqueue(toBot("builder", root.id)));
    ok(w.runtime.enqueue(toBot("tester", root.id)));
    w.runtime.end(root.id, { ok: true, text: "Handed out" });
    w.runtime.tick(); await flush();
    w.runner.canStartAnswer = false;
    w.runtime.tick();
    expect(w.store.get(root.id)?.status).toBe("resume");
    w.runtime.answer(builder.id, "eu-west");
    w.runtime.tick();
    expect(w.store.get(root.id)?.status).toBe("waiting");
    expect(w.store.events(root.id).at(-1)).toMatchObject({ kind: "waiting", detail: "waiting: nothing left to resume for" });
    w.runner.canStartAnswer = true;
    w.runtime.tick(); await flush(); w.runtime.tick(); await flush();
    expect(w.store.get(builder.id)?.status).toBe("completed");
    expect(runsOf(w, root.id)).toEqual([]);
    expect(w.store.get(root.id)?.status).toBe("waiting");
    invariants(w);
  });

  it("results that settle while the requester's question turn runs reach it in one final resume", async () => {
    const w = world((a, input) => a.assignee.botId === "chief" && input.asked ? "hold" : asks(a, input));
    const root = w.runtime.begin(beginReq());
    const builder = ok(w.runtime.enqueue(toBot("builder", root.id)));
    const tester = ok(w.runtime.enqueue(toBot("tester", root.id)));
    w.runtime.end(root.id, { ok: true, text: "Handed out" });
    w.runtime.tick(); await flush();
    w.runtime.tick(); await flush();
    expect(runsOf(w, root.id).map(r => r.input.asked?.map(a => a.id))).toEqual([[builder.id]]);
    expect(w.store.get(root.id)?.status).toBe("running");

    // everything the root waits on settles while its question turn runs
    w.runtime.answer(builder.id, "eu-west");
    w.runtime.tick(); await flush();
    expect(w.store.get(builder.id)?.status).toBe("completed");
    await w.runner.release(tester.id, { kind: "completed", text: "tested" });
    w.runtime.tick(); await flush();
    expect(runsOf(w, root.id)).toHaveLength(1);
    await w.runner.release(root.id, { kind: "completed", text: "Passed the question on" });
    // that turn read none of it: the root waits for its real resume, not settles
    expect(w.store.get(root.id)?.status).toBe("waiting");

    w.runtime.tick();
    const final = runsOf(w, root.id)[1]?.input;
    expect(final).toMatchObject({ turn: "resume", resumed: true });
    expect(final?.settled?.map(a => a.id)).toEqual([builder.id, tester.id]);
    expect(final?.asked).toBeUndefined();
    expect(w.store.inbox({ threadId: "chief-chat" }, true)).toEqual([]);
    await flush();
    expect(w.store.get(root.id)?.status).toBe("completed");
    expect(runsOf(w, root.id)).toHaveLength(2);
    invariants(w);
  });

  it("a restart during the question turn reruns it once with the question, and no later turn carries it again", async () => {
    const store = openRuntimeStore(":memory:");
    const first = world((a, input) => a.assignee.botId === "chief" && input.asked ? "hold" : asks(a, input), {}, store);
    const root = first.runtime.begin(beginReq());
    const builder = ok(first.runtime.enqueue(toBot("builder", root.id)));
    const tester = ok(first.runtime.enqueue(toBot("tester", root.id)));
    first.runtime.end(root.id, { ok: true, text: "Handed out" });
    first.runtime.tick(); await flush();
    first.runtime.tick(); await flush();
    expect(runsOf(first, root.id).map(r => r.input.asked?.map(a => a.id))).toEqual([[builder.id]]);
    expect(store.get(root.id)?.carrying).toEqual([builder.id]);
    first.runtime.close();

    const second = world(asks, {}, store);
    second.runtime.tick(); await flush();
    second.runtime.tick(); await flush(); second.runtime.tick(); await flush();
    const reruns = runsOf(second, root.id);
    expect(reruns.map(r => [r.input.turn, r.input.asked?.map(a => a.id)])).toEqual([["resume", [builder.id]]]);
    expect(reruns[0]!.input.restartNote).toMatch(/restarted while your previous turn here was running and cut it off; this turn continues it/);
    expect(store.get(root.id)).toMatchObject({ status: "waiting", restarts: 1 });
    expect(store.get(root.id)?.carrying).toBeUndefined();

    second.runtime.answer(builder.id, "eu-west");
    second.runtime.tick(); await flush();
    await second.runner.release(tester.id, { kind: "completed", text: "tested" });
    second.runtime.tick(); await flush();
    const after = runsOf(second, root.id).slice(1);
    expect(after.map(r => [r.input.turn, r.input.asked, r.input.settled?.map(a => a.id)])).toEqual([["resume", undefined, [builder.id, tester.id]]]);
    expect(store.get(root.id)?.status).toBe("completed");
    invariants(second);
  });

  it("the requester's own later turns do not carry a question its question turn already passed on", async () => {
    const w = world((a, input) => a.assignee.botId === "chief" && input.asked ? { kind: "needs_input", question: "Which region for builder?" } : asks(a, input));
    const root = w.runtime.begin(beginReq());
    const builder = ok(w.runtime.enqueue(toBot("builder", root.id)));
    ok(w.runtime.enqueue(toBot("tester", root.id)));
    w.runtime.end(root.id, { ok: true, text: "Handed out" });
    w.runtime.tick(); await flush();
    w.runtime.tick(); await flush();
    expect(runsOf(w, root.id).map(r => r.input.asked?.map(a => a.id))).toEqual([[builder.id]]);
    expect(w.store.get(root.id)?.status).toBe("needs_input");

    expect(w.runtime.answer(root.id, "eu-west")).toBe(true);
    w.runtime.tick(); await flush();
    const answered = runsOf(w, root.id)[1]?.input;
    expect(answered).toMatchObject({ turn: "answered", answer: "eu-west" });
    expect(answered?.asked).toBeUndefined();
    expect(w.store.get(builder.id)?.status).toBe("needs_input");
    expect(w.store.get(root.id)?.status).toBe("waiting");
    w.runtime.tick(); await flush();
    expect(runsOf(w, root.id)).toHaveLength(2);
    invariants(w);
  });
});

describe("Runtime: a requester that asked the person while its teammates worked", () => {
  const lead = (parentId: string) => toBot("lead", parentId);
  const fromLead = (parentId: string): EnqueueRequest => ({ ...toBot("helper", parentId), requester: { kind: "bot_turn", botId: "lead", threadId: "lead-work" } });
  const runsOf = (w: World, id: string) => w.runner.runs.filter(r => r.a.id === id);

  it("a result that settles during the answered turn resumes the requester once, with that result", async () => {
    let helperId = "";
    const w = world((a, input) => {
      if (a.assignee.botId === "helper") return "hold";
      if (a.assignee.botId !== "lead") return undefined;
      if (input.turn === "first") {
        helperId = ok(w.runtime.enqueue(fromLead(a.id))).id;
        return { kind: "needs_input", question: "Prod or staging?" };
      }
      return input.turn === "answered" ? "hold" : undefined;
    });
    const root = w.runtime.begin(beginReq());
    const l = ok(w.runtime.enqueue(lead(root.id)));
    w.runtime.tick(); await flush();
    w.runtime.tick(); await flush();
    expect(w.store.get(l.id)?.status).toBe("needs_input");
    expect(w.store.get(helperId)?.status).toBe("running");
    // the helper is still out: the answer runs as the lead's answered turn
    expect(w.runtime.answer(l.id, "Staging")).toBe(true);
    expect(w.store.get(l.id)?.status).toBe("queued");
    w.runtime.tick();
    expect(runsOf(w, l.id).at(-1)?.input).toMatchObject({ turn: "answered", answer: "Staging" });
    expect(runsOf(w, l.id).at(-1)?.input.settled).toBeUndefined();
    // the helper finishes while that turn runs
    await w.runner.release(helperId, { kind: "completed", text: "deployed to staging" });
    expect(w.store.inbox({ botId: "lead", threadId: "lead-work" }, true).map(i => i.kind)).toEqual(["settled"]);
    await w.runner.release(l.id, { kind: "completed", text: "Going with staging" });
    expect(w.store.get(l.id)?.status).toBe("waiting");
    w.runtime.tick(); await flush();
    const leadRuns = runsOf(w, l.id);
    expect(leadRuns.map(r => r.input.turn)).toEqual(["first", "answered", "resume"]);
    expect(leadRuns.filter(r => r.input.settled?.some(s => s.id === helperId))).toHaveLength(1);
    expect(w.store.get(l.id)).toMatchObject({ status: "completed", executions: 3 });
    invariants(w);
  });

  it("a result its earlier resume already read does not resume it again after an answer", async () => {
    let helperId = "";
    const w = world((a, input) => {
      if (a.assignee.botId !== "lead") return undefined;
      if (input.turn === "first") { helperId = ok(w.runtime.enqueue(fromLead(a.id))).id; return { kind: "completed", text: "handed out" }; }
      if (input.turn === "resume") return { kind: "needs_input", question: "Ship it?" };
      return undefined;
    });
    const root = w.runtime.begin(beginReq());
    const l = ok(w.runtime.enqueue(lead(root.id)));
    for (let i = 0; i < 4; i++) { w.runtime.tick(); await flush(); }
    expect(w.store.get(l.id)?.status).toBe("needs_input");
    expect(runsOf(w, l.id).map(r => r.input.turn)).toEqual(["first", "resume"]);
    expect(w.runtime.answer(l.id, "yes")).toBe(true);
    expect(w.store.get(l.id)?.status).toBe("queued");
    w.runtime.tick(); await flush();
    expect(runsOf(w, l.id).map(r => r.input.turn)).toEqual(["first", "resume", "answered"]);
    expect(w.store.get(l.id)?.status).toBe("completed");
    expect(runsOf(w, l.id).filter(r => r.input.settled?.some(s => s.id === helperId))).toHaveLength(1);
    invariants(w);
  });

  // ── #1818: ack-as-done and busy-hub decision cards ─────────────────

  it("does not settle completed on a progress-only acknowledgement (#1818)", async () => {
    const w = world(() => ({ kind: "completed", text: "Je lis le plan, les dry-runs et le checklist…" }));
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("harrie", root.id, "Reply PASS or FAIL with evidence.")));
    w.runtime.tick();
    await flush();
    expect(w.store.get(child.id)).toMatchObject({
      status: "failed",
      outcome: "incomplete",
      outcomeDetail: expect.stringMatching(/progress acknowledgement only/),
    });
    expect(w.runner.reports).toHaveLength(1);
    invariants(w);
  });

  it("settles failed(incomplete) when done_when first_line is unmet (#1818)", async () => {
    const w = world(() => ({ kind: "completed", text: "Je relis les payloads…" }));
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("harrie", root.id, "Verify the dry-runs.", {
      doneWhen: "first_line:PASS|FAIL",
    })));
    expect(child.doneWhen).toBe("first_line:PASS|FAIL");
    w.runtime.tick();
    await flush();
    expect(w.store.get(child.id)).toMatchObject({
      status: "failed",
      outcome: "incomplete",
      outcomeDetail: expect.stringMatching(/first line must be PASS\|FAIL/),
    });
    invariants(w);
  });

  it("settles completed when done_when first_line and required tool are met (#1818)", async () => {
    const w = world(() => ({
      kind: "completed",
      text: "PASS\nDry-run matches the plan.",
      evidence: { toolCalls: 1, tools: ["ask_choice"] },
    }));
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("wren", root.id, "Pose the GO card.", {
      doneWhen: "first_line:PASS|FAIL; tool:ask_choice",
    })));
    w.runtime.tick();
    await flush();
    expect(w.store.get(child.id)).toMatchObject({ status: "completed", outcome: "done" });
    invariants(w);
  });

  it("expires decision-card work queued behind a busy hub within decisionCardQueueMs (#1818)", async () => {
    const w = world(undefined, { decisionCardQueueMs: 1_000, queueMs: 1e9 });
    w.runner.canStartAnswer = false;
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("wren", root.id, "Pose a GO card to AB.", {
      doneWhen: "tool:ask_choice",
    })));
    w.runtime.tick();
    expect(w.store.get(child.id)?.status).toBe("queued");
    w.clock.advance(1_001);
    w.runtime.tick();
    expect(w.store.get(child.id)).toMatchObject({
      status: "expired",
      outcome: "expired",
      outcomeDetail: expect.stringMatching(/decision card never started while hub was busy/),
    });
    invariants(w);
  });
});

// Lot 3 of the Grok convergence (docs/plans/grok-convergence-runtime-evidence.md):
// a requesting turn that failed on a provider limit after handing work out is
// taken again by the host on another engine. The same request continues as
// the same root: one child, one result, one resume (invariant I11).
describe("Runtime: one request, one root, across a provider limit", () => {
  const failRoot = (w: World, rootId: string) => w.runtime.end(rootId, { ok: false, text: "usage limit" });

  it("continues the failed root: a repeated request lands on the same child, and it resumes once", async () => {
    const w = world(a => a.assignee.botId === "builder" ? "hold" : undefined);
    const root = w.runtime.begin(beginReq({ request: "message-1" }));
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.tick();
    failRoot(w, root.id);
    expect(w.store.get(root.id)?.status).toBe("waiting");
    expect(w.runtime.continueHost(root.id, "backup", true)).toBe("continued");
    expect(w.store.get(root.id)?.status).toBe("waiting");
    expect(w.runtime.continueHost(root.id, "backup")).toBe("continued");
    expect(w.store.get(root.id)).toMatchObject({ status: "running", executions: 1 });
    // The backup turn asks for the same work again: the same request.
    const again = ok(w.runtime.enqueue(toBot("builder", root.id)));
    expect(again.id).toBe(child.id);
    w.runtime.end(root.id, { ok: true, text: "Assigned" });
    expect(w.store.get(root.id)?.status).toBe("waiting");
    await w.runner.release(child.id, { kind: "completed", text: "built" });
    w.runtime.tick();
    await flush();
    const resumes = w.runner.runs.filter(r => r.a.id === root.id);
    expect(resumes).toHaveLength(1);
    expect(resumes[0]!.input.settled?.map(s => s.id)).toEqual([child.id]);
    expect(w.store.get(root.id)).toMatchObject({ status: "completed", executions: 2 });
    expect(w.runner.runs.filter(r => r.a.id === child.id)).toHaveLength(1);
    expect(w.store.events(root.id).map(e => e.kind)).toContain("continued");
    invariants(w);
  });

  it("keeps a result that settled before the backup turn: the root still resumes once with it", async () => {
    const w = world();
    const root = w.runtime.begin(beginReq({ request: "message-1" }));
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    failRoot(w, root.id);
    // the child runs and settles before the host continues; no tick resumes the root yet
    w.runtime.tick();
    await flush();
    expect(w.store.get(child.id)?.status).toBe("completed");
    expect(w.runtime.continueHost(root.id, "backup")).toBe("continued");
    w.runtime.end(root.id, { ok: true, text: "Done on the backup" });
    expect(w.store.get(root.id)?.status).toBe("waiting");
    w.runtime.tick();
    await flush();
    const resumes = w.runner.runs.filter(r => r.a.id === root.id);
    expect(resumes).toHaveLength(1);
    expect(resumes[0]!.input.settled?.map(s => s.id)).toEqual([child.id]);
    invariants(w);
  });

  it("says the request is answered once the root's own resume runs or completed", async () => {
    const w = world(a => a.assignee.botId === "chief" ? "hold" : undefined);
    const root = w.runtime.begin(beginReq({ request: "message-1" }));
    ok(w.runtime.enqueue(toBot("builder", root.id)));
    failRoot(w, root.id);
    w.runtime.tick();
    await flush();
    w.runtime.tick();
    // the root's resume is running: the request has its answer
    expect(w.runner.held.has(root.id)).toBe(true);
    expect(w.runtime.continueHost(root.id, "backup", true)).toBe("answered");
    await w.runner.release(root.id, { kind: "completed", text: "summary" });
    expect(w.runtime.continueHost(root.id, "backup")).toBe("answered");
    expect(w.runtime.continueHost("no-such-root", "backup")).toBe("none");
    invariants(w);
  });

  it("runs the root's failed resume again with the same results instead of the request (the limit again)", async () => {
    let chiefTurns = 0;
    const w = world(a => a.assignee.botId === "chief" && ++chiefTurns === 1 ? { kind: "failed", outcome: "provider_error", text: "limit" } : undefined);
    const root = w.runtime.begin(beginReq({ request: "message-1" }));
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    failRoot(w, root.id);
    w.runtime.tick();
    await flush();
    w.runtime.tick();
    await flush();
    expect(w.store.get(root.id)?.status).toBe("failed");
    // Sending the request again would dispatch its work again: the resume runs again.
    expect(w.runtime.continueHost(root.id, "backup", true)).toBe("resumed");
    expect(w.store.get(root.id)?.status).toBe("failed");
    expect(w.runtime.continueHost(root.id, "backup")).toBe("resumed");
    expect(w.store.get(root.id)?.status).toBe("resume");
    w.runtime.tick();
    await flush();
    const resumes = w.runner.runs.filter(r => r.a.id === root.id);
    expect(resumes).toHaveLength(2);
    expect(resumes[1]!.input.settled?.map(s => s.id)).toEqual([child.id]);
    expect(w.store.get(root.id)).toMatchObject({ status: "completed", outcome: "done" });
    expect(w.runner.runs.filter(r => r.a.id === child.id)).toHaveLength(1);
    expect(w.store.events(root.id).map(e => e.kind)).toContain("reopened");
    // A completed resume answered it: nothing runs again.
    expect(w.runtime.continueHost(root.id, "backup")).toBe("answered");
    invariants(w);
  });

  it("does not reopen a root that the person stopped or that failed on its own first turn", async () => {
    const w = world(() => "hold");
    const stopped = w.runtime.begin(beginReq({ request: "message-1" }));
    ok(w.runtime.enqueue(toBot("builder", stopped.id)));
    w.runtime.cancel(stopped.id, "Stopped by user", "stopped");
    expect(w.runtime.continueHost(stopped.id, "backup")).toBe("none");
    const alone = w.runtime.begin(beginReq({ request: "message-2" }));
    failRoot(w, alone.id);
    expect(w.store.get(alone.id)?.status).toBe("failed");
    expect(w.runtime.continueHost(alone.id, "backup")).toBe("none");
  });

  it("I11 names two trees answering one request", () => {
    const w = world(() => "hold");
    for (const _ of [1, 2]) {
      const root = w.runtime.begin(beginReq({ request: "message-1" }));
      ok(w.runtime.enqueue(toBot(_ === 1 ? "builder" : "tester", root.id)));
    }
    expect(checkInvariants(w.store, w.runner.live()).some(p => p.startsWith("I11 "))).toBe(true);
  });
});

describe("Runtime: successive attempts and retry (DEL-02)", () => {
  it("opens attempt 1 on the first launch and closes it when the job settles", async () => {
    const w = world();
    const root = w.runtime.begin(beginReq());
    expect(w.store.attempts(root.id)).toEqual([
      expect.objectContaining({ number: 1, outcome: "running", assignmentId: root.id }),
    ]);
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.tick();
    await flush();
    expect(w.store.attempts(child.id)).toEqual([
      expect.objectContaining({ number: 1, outcome: "completed", finishedAt: expect.any(Number) }),
    ]);
    invariants(w);
  });

  it("retries a failed job in place: new attempt, same id, redelivers only undelivered inbox", async () => {
    const w = world((a) => {
      if (a.assignee.botId === "builder" && a.executions <= 1) {
        return { kind: "failed", outcome: "provider_error", text: "model down" };
      }
      return undefined;
    });
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    // A sibling result that arrives while the builder runs stays undelivered
    // on the root's lane until a resume; seed one as undelivered input for the
    // builder's own lane to prove redelivery of delivered_at IS NULL only.
    w.store.addInbox({
      id: "undelivered-input",
      ownerBotId: "builder",
      ownerThreadId: "builder-work",
      assignmentId: "peer-notice",
      kind: "settled",
      createdAt: w.clock.t,
    });
    w.store.addInbox({
      id: "already-delivered",
      ownerBotId: "builder",
      ownerThreadId: "builder-work",
      assignmentId: "old-peer",
      kind: "settled",
      createdAt: w.clock.t - 1,
      deliveredAt: w.clock.t - 1,
    });
    w.runtime.tick();
    await flush();
    expect(w.store.get(child.id)).toMatchObject({ status: "failed", outcome: "provider_error" });
    expect(w.store.attempts(child.id)[0]?.outcome).toBe("failed");

    const retried = w.runtime.retry(child.id);
    expect(retried.ok).toBe(true);
    if (!retried.ok) throw new Error(retried.reason);
    expect(retried.assignment.id).toBe(child.id);
    expect(retried.assignment.status).toBe("queued");
    expect(retried.attempt.number).toBe(2);
    // Attempt 1 already closed as failed on settle; retry opens attempt 2.
    expect(w.store.attempts(child.id).map(a => [a.number, a.outcome])).toEqual([
      [1, "failed"],
      [2, "running"],
    ]);
    // Same destination (session / branch).
    expect(w.store.get(child.id)?.assignee.destination.threadId).toBe("builder-work");
    // Undelivered stays; delivered stays delivered (never reset).
    expect(w.store.inbox({ botId: "builder", threadId: "builder-work" }, true).map(i => i.id))
      .toEqual(["undelivered-input"]);
    expect(w.store.inbox({ botId: "builder", threadId: "builder-work" })
      .find(i => i.id === "already-delivered")?.deliveredAt).toBeDefined();
    // Prior wake about the failed child is gone so the new attempt can wake once.
    expect(w.store.inbox({ threadId: "chief-chat" }).filter(i => i.assignmentId === child.id)).toEqual([]);

    w.runtime.tick();
    await flush();
    expect(w.store.get(child.id)).toMatchObject({ status: "completed", outcome: "done" });
    expect(w.store.attempts(child.id).map(a => [a.number, a.outcome])).toEqual([
      [1, "failed"],
      [2, "completed"],
    ]);
    invariants(w);
  });

  it("refuses retry on a live or completed assignment", async () => {
    const w = world(() => "hold");
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.tick();
    expect(w.runtime.retry(child.id)).toMatchObject({ ok: false });
    await w.runner.release(child.id, { kind: "completed", text: "done" });
    expect(w.store.get(child.id)?.status).toBe("completed");
    expect(w.runtime.retry(child.id)).toMatchObject({ ok: false, reason: expect.stringMatching(/failed/i) });
    expect(w.runtime.retry("missing")).toMatchObject({ ok: false });
    invariants(w);
  });

  it("at open, resumes a reported job only when an undelivered entry arrived after the report", async () => {
    const w = world();
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.end(root.id, { ok: true, text: "Assigned" });
    w.runtime.tick();
    await flush();
    w.runtime.tick();
    await flush();
    expect(w.store.get(root.id)).toMatchObject({ status: "completed", reportedAt: expect.any(Number) });
    const reportedAt = w.store.get(root.id)!.reportedAt!;

    // Simulate a late undelivered wake after the report: replace the delivered
    // item with one created later (still one result per assignment for I3).
    w.store.removeInboxForAssignment(child.id);
    w.clock.advance(5_000);
    w.store.addInbox({
      id: "late-result",
      ownerBotId: "chief",
      ownerThreadId: "chief-chat",
      assignmentId: child.id,
      kind: "settled",
      createdAt: w.clock.t,
    });
    expect(w.clock.t).toBeGreaterThan(reportedAt);

    w.runtime.close();
    const again = new Runtime(w.store, w.runner, { clock: w.clock, limits: w.limits, log: line => w.logs.push(line) });
    again.open();
    expect(w.store.get(root.id)?.status).toBe("resume");
    expect(w.store.events(root.id).map(e => e.kind)).toContain("reopened");
    expect(w.store.attempts(root.id).at(-1)).toMatchObject({ outcome: "running" });
    again.tick();
    await flush();
    expect(w.store.get(root.id)?.status).toBe("completed");
    invariants({ ...w, runtime: again });
  });

  it("admits the oldest queued job before a newer one when slots free", async () => {
    const order: string[] = [];
    const w = world((a) => {
      if (a.assignee.botId.startsWith("worker")) {
        order.push(a.assignee.botId);
        return "hold";
      }
      return undefined;
    });
    w.runner.canStartAnswer = () => {
      const running = [...w.runner.held.keys()].length;
      return running < 1 ? true : "waiting for a free slot";
    };
    const root = w.runtime.begin(beginReq());
    const early = ok(w.runtime.enqueue(toBot("worker-early", root.id, "early work", {
      assignee: { botId: "worker-early", destination: { kind: "work_thread", threadId: "early-work" } },
    })));
    w.clock.advance(1_000);
    const late = ok(w.runtime.enqueue(toBot("worker-late", root.id, "late work", {
      assignee: { botId: "worker-late", destination: { kind: "work_thread", threadId: "late-work" } },
    })));
    expect(early.createdAt).toBeLessThan(late.createdAt);
    w.runtime.tick();
    expect(order).toEqual(["worker-early"]);
    expect(w.store.get(late.id)?.status).toBe("queued");
    await w.runner.release(early.id, { kind: "completed", text: "early done" });
    w.runtime.tick();
    expect(order).toEqual(["worker-early", "worker-late"]);
    await w.runner.release(late.id, { kind: "completed", text: "late done" });
    invariants(w);
  });
});

describe("Runtime: what the host relies on for the new modes and openers", () => {
  it("status(root) carries its children's inbox items in the resume lane too; status(child) shows its own", async () => {
    const w = world();
    const root = w.runtime.begin(beginReq());
    const a = ok(w.runtime.enqueue(toBot("a", root.id)));
    const b = ok(w.runtime.enqueue(toBot("b", root.id)));
    w.runtime.tick(); await flush();
    expect(w.runtime.status(root.id)?.inbox.map(i => [i.assignmentId, i.kind, i.deliveredAt])).toEqual([[a.id, "settled", undefined], [b.id, "settled", undefined]]);
    expect(w.runtime.status(root.id)?.children.map(c => c.id)).toEqual([a.id, b.id]);
    expect(w.runtime.status(a.id)).toMatchObject({ assignment: { id: a.id, status: "completed" }, children: [], inbox: [expect.objectContaining({ assignmentId: a.id })] });
    expect(w.runtime.status("nope")).toBeUndefined();
    w.runtime.end(root.id, { ok: true, text: "" });
    w.runtime.tick(); await flush();
    invariants(w);
  });

  it("poll and stopRequester work by run id alone, for a root whose requester has nothing else", async () => {
    const w = world(() => "hold");
    const ext = { kind: "external_runtime" as const, runId: "run-9" };
    const root = w.runtime.begin(beginReq({ requester: ext, origin: { kind: "outside", source: "external_runtime" }, reply: "poll" }));
    const a = ok(w.runtime.enqueue(toBot("a", root.id, "Do A", { requester: { kind: "bot_turn", botId: "chief", threadId: "chief-chat", runId: "run-9" }, reply: "poll" })));
    const b = ok(w.runtime.enqueue(toBot("b", root.id, "Do B", { requester: { kind: "bot_turn", botId: "chief", threadId: "chief-chat", runId: "run-9" }, reply: "poll" })));
    w.runner.canStartAnswer = () => w.runner.runs.length === 0;
    w.runtime.tick();
    expect(w.runner.runs.map(r => r.a.id)).toEqual([a.id]);
    await w.runner.release(a.id, { kind: "completed", text: "A done" });
    // the result is in the run's lane, and in the thread's: both owners read it
    expect(w.runtime.poll({ runId: "run-9" }).items.map(i => i.assignmentId)).toEqual([a.id]);
    expect(w.runtime.poll({ runId: "run-9" }).items).toEqual([]);
    expect(w.store.inbox({ threadId: "chief-chat" }).map(i => i.assignmentId)).toEqual([a.id]);
    expect(w.runtime.outstanding({ runId: "run-9" }).map(x => x.id)).toEqual([root.id]);
    // the external runtime stops: what never started is dropped, the root is cancelled
    expect(w.runtime.stopRequester({ runId: "run-9" })).toEqual([]);
    expect(w.store.get(b.id)).toMatchObject({ status: "cancelled", outcomeDetail: "Stopped before it started" });
    expect(w.store.get(root.id)).toMatchObject({ status: "cancelled", outcome: "stopped" });
    expect(w.runtime.outstanding({ runId: "run-9" })).toEqual([]);
    invariants(w);
  });

  it("a notify child never holds its parent: waiting → resume → completed while the notice still runs, and it writes no inbox item", async () => {
    const w = world(a => a.mode === "notify" ? "hold" : undefined);
    const root = w.runtime.begin(beginReq());
    w.runner.canStartAnswer = false;
    const work = ok(w.runtime.enqueue(toBot("builder", root.id)));
    const notice = ok(w.runtime.enqueue(toBot("ops", root.id, "FYI", { mode: "notify" })));
    expect(notice).toMatchObject({ mode: "notify", reply: "none" });
    expect(w.runtime.outstanding({ threadId: "chief-chat" }).map(x => x.id)).toEqual([work.id]);
    w.runtime.end(root.id, { ok: true, text: "handed out" });
    expect(w.store.get(root.id)?.status).toBe("waiting");
    w.runner.canStartAnswer = true;
    w.runtime.tick(); await flush();
    expect(w.store.get(work.id)?.status).toBe("completed");
    expect(w.store.get(notice.id)?.status).toBe("running");
    w.runtime.tick();
    expect(w.store.get(root.id)).toMatchObject({ status: "running", executions: 2 });
    expect(w.runner.runs.at(-1)?.input.settled?.map(s => s.id)).toEqual([work.id]);
    await flush();
    expect(w.store.get(root.id)?.status).toBe("completed");
    await w.runner.release(notice.id, { kind: "completed", text: "noted" });
    expect(w.store.get(notice.id)).toMatchObject({ status: "completed", reportedAt: expect.any(Number) });
    expect(w.store.inbox({ threadId: "chief-chat" }).map(i => i.assignmentId)).toEqual([work.id]);
    expect(w.store.events(notice.id).some(e => e.kind === "woken")).toBe(false);
    invariants(w);
  });

  it("an external poll root whose only children are notices completes at end()", async () => {
    const w = world(() => "hold");
    const ext = { kind: "external_runtime" as const, runId: "run-3" };
    const root = w.runtime.begin(beginReq({ requester: ext, origin: { kind: "outside", source: "external_runtime" }, reply: "poll" }));
    const notice = ok(w.runtime.enqueue(toBot("ops", root.id, "FYI", { mode: "notify", requester: { kind: "bot_turn", botId: "chief", threadId: "chief-chat", runId: "run-3" } })));
    expect(notice.reply).toBe("none");
    w.runtime.end(root.id, { ok: true, text: "sent a notice" });
    expect(w.store.get(root.id)).toMatchObject({ status: "completed", outcome: "done", reportedAt: expect.any(Number) });
    expect(w.runtime.outstanding({ runId: "run-3" })).toEqual([]);
    w.runtime.tick();
    expect(w.store.get(notice.id)?.status).toBe("running");
    await w.runner.release(notice.id, { kind: "completed", text: "noted" });
    expect(w.runtime.poll({ runId: "run-3" }).items).toEqual([]);
    invariants(w);
  });

  it("the same words as work and as a consultation are two requests", async () => {
    const w = world();
    const root = w.runtime.begin(beginReq());
    const work = ok(w.runtime.enqueue(toBot("builder", root.id, "Is the export done?")));
    const consult = ok(w.runtime.enqueue(toBot("builder", root.id, "Is the export done?", { mode: "consult" })));
    expect(consult.id).not.toBe(work.id);
    expect(consult).toMatchObject({ mode: "consult", reply: "resume" });
    expect(w.runtime.enqueue(toBot("builder", root.id, "Is the export done?", { mode: "consult" }))).toMatchObject({ ok: true, duplicate: true, assignment: { id: consult.id } });
    w.runtime.tick(); await flush(); w.runtime.tick(); await flush();
    w.runtime.end(root.id, { ok: true, text: "" });
    w.runtime.tick(); await flush();
    invariants(w);
  });
});

describe("Runtime: a root's later executions (every turn a root)", () => {
  const cards = { question: "Connect GitHub", cards: ["msg-1", "msg-2"] };

  it("end() with needsInput parks the root with its cards through the store; answer() queues the answered turn; dispatch clears the cards", async () => {
    const w = world();
    const root = w.runtime.begin(beginReq());
    w.runtime.end(root.id, { ok: true, text: "Connect it.", needsInput: cards });
    expect(w.store.get(root.id)).toMatchObject({ status: "needs_input", question: "Connect GitHub", cards: ["msg-1", "msg-2"], executions: 1 });
    expect(w.runner.parks).toEqual([{ a: expect.objectContaining({ id: root.id, cards: ["msg-1", "msg-2"] }), question: "Connect GitHub" }]);
    expect(w.store.inbox({ threadId: "chief-chat" })).toEqual([]);
    w.runtime.tick();
    expect(w.runner.runs).toHaveLength(0);
    expect(w.runtime.answer(root.id, "The user connected GitHub.")).toBe(true);
    expect(w.store.get(root.id)).toMatchObject({ status: "queued", answer: "The user connected GitHub.", cards: ["msg-1", "msg-2"] });
    expect(w.store.get(root.id)?.question).toBeUndefined();
    w.runtime.tick();
    expect(w.runner.runs).toHaveLength(1);
    expect(w.runner.runs[0]!.input).toMatchObject({ turn: "answered", resumed: true, restartNote: "", answer: "The user connected GitHub.", level: "auto", mode: "work" });
    expect(w.runner.runs[0]!.a.cards).toBeUndefined();
    expect(w.store.get(root.id)?.cards).toBeUndefined();
    await flush();
    expect(w.store.get(root.id)).toMatchObject({ status: "completed", result: "chief done", executions: 2 });
    expect(w.runner.reports).toEqual([]);
    expect(w.store.events(root.id).map(e => e.kind)).toEqual(["enqueued", "started", "parked", "answered", "admitted", "started", "settled", "reported"]);
    invariants(w);
  });

  it("end() with continue queues the continued turn; the count survives the dispatch that consumed the continuation and the budget is not renewed", async () => {
    const w = world((_a, input) => input.turn === "continued" && input.continuation?.note === "Cap 1."
      ? { kind: "continue", text: "second half", note: "Cap 2.", handoffPath: "/h/2.md" } : undefined, { executions: 10 });
    const root = w.runtime.begin(beginReq());
    expect(w.store.get(root.id)?.budgets?.executions).toBe(1);
    w.runtime.end(root.id, { ok: true, text: "first half", continue: { note: "Cap 1.", handoffPath: "/h/1.md" }, evidence: { commands: 2 } });
    expect(w.store.get(root.id)).toMatchObject({ status: "queued", result: "first half", evidence: { commands: 2 },
      continuation: { note: "Cap 1.", handoffPath: "/h/1.md", count: 1 }, budgets: { executions: 1 } });
    w.runtime.tick();
    expect(w.runner.runs[0]!.input).toMatchObject({ turn: "continued", resumed: true, continuation: { note: "Cap 1.", handoffPath: "/h/1.md" } });
    expect(w.runner.runs[0]!.a.continuation).toBeUndefined();
    expect(w.store.get(root.id)?.budgets?.executions).toBe(2);
    await flush();
    // the second continue counts on from the first, though the row no longer carried it
    expect(w.store.get(root.id)).toMatchObject({ status: "queued", result: "second half", continuation: { note: "Cap 2.", handoffPath: "/h/2.md", count: 2 }, budgets: { executions: 2 } });
    w.runtime.tick();
    expect(w.runner.runs[1]!.input).toMatchObject({ turn: "continued", continuation: { note: "Cap 2.", handoffPath: "/h/2.md" } });
    await flush();
    expect(w.store.get(root.id)).toMatchObject({ status: "completed", executions: 3, budgets: { executions: 3 } });
    expect(w.store.events(root.id).filter(e => e.kind === "continued").map(e => e.detail)).toEqual(["queued: Cap 1.", "queued: Cap 2."]);
    invariants(w);
  });

  it("a host that ends a runtime-dispatched root turn through end() is heard once: the run() result that follows is ignored and never settles the next execution", async () => {
    const w = world(() => "hold");
    const root = w.runtime.begin(beginReq());
    w.runtime.end(root.id, { ok: true, text: "", needsInput: cards });
    w.runtime.answer(root.id, "connected");
    w.runtime.tick();
    expect(w.runner.held.has(root.id)).toBe(true);
    const first = w.runner.runs[0]!;
    // the host ends that execution itself, with a continue: no abort reaches the turn
    w.runtime.end(root.id, { ok: true, text: "half", continue: { note: "Cap." } });
    expect(first.signal.aborted).toBe(false);
    expect(w.store.get(root.id)).toMatchObject({ status: "queued", executions: 2, continuation: { note: "Cap.", count: 1 } });
    const staleResolve = w.runner.held.get(root.id)!;
    // the next execution starts before the first run() promise resolves
    w.runtime.tick();
    expect(w.runner.runs).toHaveLength(2);
    expect(w.store.get(root.id)).toMatchObject({ status: "running", executions: 3 });
    const second = w.runner.runs[1]!;
    // the stale result lands: the newer execution is untouched
    staleResolve({ kind: "completed", text: "stale" });
    await flush();
    expect(w.store.get(root.id)).toMatchObject({ status: "running", executions: 3 });
    expect(second.signal.aborted).toBe(false);
    // the newer execution settles on its own result
    await w.runner.release(root.id, { kind: "completed", text: "fresh" });
    expect(w.store.get(root.id)).toMatchObject({ status: "completed", result: "fresh", executions: 3 });
    invariants(w);
  });

  it("end() is for roots only and never throws: a child, an unknown id and a settled root are logged and left as they are", async () => {
    const w = world(() => "hold");
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.tick();
    expect(w.store.get(child.id)?.status).toBe("running");
    expect(() => w.runtime.end(child.id, { ok: true, text: "done" })).not.toThrow();
    expect(w.store.get(child.id)?.status).toBe("running");
    expect(() => w.runtime.end("ghost", { ok: true, text: "" })).not.toThrow();
    w.runtime.end(root.id, { ok: true, text: "" });
    expect(w.store.get(root.id)?.status).toBe("waiting");
    expect(() => w.runtime.end(root.id, { ok: false, text: "twice" })).not.toThrow();
    expect(w.store.get(root.id)).toMatchObject({ status: "waiting", result: "" });
    expect(w.logs.filter(line => /not a running root/.test(line))).toHaveLength(3);
    invariants(w);
  });

  it("a root parked on cards never expires; a child's question does; a non-finite inputWaitMs never expires anything", async () => {
    const w = world((a) => a.assignee.botId === "builder" ? { kind: "needs_input", question: "Region?" } : undefined, { inputWaitMs: 1_000 });
    const root = w.runtime.begin(beginReq());
    const child = ok(w.runtime.enqueue(toBot("builder", root.id)));
    w.runtime.tick(); await flush();
    w.runtime.end(root.id, { ok: true, text: "", needsInput: cards });
    expect(w.store.get(child.id)?.status).toBe("needs_input");
    w.clock.advance(30 * 24 * 60 * 60_000);
    w.runtime.tick();
    expect(w.store.get(child.id)).toMatchObject({ status: "expired", outcome: "expired" });
    expect(w.store.get(root.id)).toMatchObject({ status: "needs_input", cards: ["msg-1", "msg-2"] });
    invariants(w);

    const v = world((a) => a.assignee.botId === "builder" ? { kind: "needs_input", question: "Region?" } : undefined, { inputWaitMs: Number.POSITIVE_INFINITY });
    const root2 = v.runtime.begin(beginReq());
    const child2 = ok(v.runtime.enqueue(toBot("builder", root2.id)));
    v.runtime.tick(); await flush();
    v.runtime.end(root2.id, { ok: true, text: "" });
    v.clock.advance(400 * 24 * 60 * 60_000);
    v.runtime.tick();
    expect(v.store.get(child2.id)?.status).toBe("needs_input");
    // Root stays non-terminal while the child is still parked (waiting, or
    // resumed/running to hear the child's question); it must not expire.
    expect(["waiting", "resume", "running", "needs_input"]).toContain(v.store.get(root2.id)?.status);
    expect(v.store.get(root2.id)?.outcome).toBeUndefined();
    invariants(v);
  });

  it("open() re-parks a root on its cards without a new item, and reruns a cut root once before failing it interrupted", async () => {
    const store = openRuntimeStore(":memory:");
    const first = world(undefined, {}, store);
    const parked = first.runtime.begin(beginReq({ id: "root-parked" }));
    first.runtime.end(parked.id, { ok: true, text: "", needsInput: cards });
    const cut = first.runtime.begin(beginReq({ id: "root-cut", assignee: { botId: "chief", destination: { kind: "standing_thread", threadId: "other-chat" } } }));
    first.runtime.close();

    const second = world(() => "hold", {}, store);
    expect(second.runner.parks).toEqual([{ a: expect.objectContaining({ id: "root-parked", cards: ["msg-1", "msg-2"] }), question: "Connect GitHub" }]);
    expect(store.get("root-parked")).toMatchObject({ status: "needs_input", restarts: 0 });
    expect(store.get("root-cut")).toMatchObject({ status: "queued", restart: "rerun", restarts: 1, executions: 1 });
    expect(store.inbox({ threadId: "chief-chat" })).toEqual([]);
    second.runtime.tick();
    expect(second.runner.runs.map(r => r.a.id)).toEqual(["root-cut"]);
    expect(second.runner.runs[0]!.input).toMatchObject({ turn: "rerun", resumed: true, restartNote: expect.stringMatching(/^Sagax restarted while your previous turn here was running/) });
    expect(store.get("root-cut")).toMatchObject({ status: "running", executions: 2 });
    second.runtime.close();

    const third = world(undefined, {}, store);
    expect(store.get("root-cut")).toMatchObject({ status: "failed", outcome: "interrupted", restarts: 1, result: CUT_TWICE });
    expect(store.get("root-cut")?.restart).toBeUndefined();
    expect(third.runner.reports.map(r => [r.a.id, r.parent])).toEqual([["root-cut", undefined]]);
    expect(store.get("root-parked")?.status).toBe("needs_input");
    expect(third.runner.parks.map(p => p.a.id)).toEqual(["root-parked"]);
    third.runtime.tick();
    expect(third.runner.runs).toEqual([]);
    invariants(third);
    expect(cut.id).toBe("root-cut");
    store.close();
  });

  it("prune() removes terminal trees older than before and leaves a parked root's tree alone", async () => {
    const w = world();
    const old = w.runtime.begin(beginReq({ id: "old" }));
    w.runtime.end(old.id, { ok: true, text: "done" });
    const parked = w.runtime.begin(beginReq({ id: "parked", assignee: { botId: "chief", destination: { kind: "standing_thread", threadId: "other-chat" } } }));
    w.runtime.end(parked.id, { ok: true, text: "", needsInput: cards });
    w.clock.advance(1_000);
    expect(w.runtime.prune(w.clock.t)).toBe(1);
    expect(w.store.get("old")).toBeUndefined();
    expect(w.store.get("parked")).toMatchObject({ status: "needs_input", cards: ["msg-1", "msg-2"] });
    expect(w.runtime.prune(w.clock.t)).toBe(0);
    invariants(w);
  });
});

describe("Runtime: a cut turn that already acted outward (contract §5)", () => {
  // #10558: an unreadable record of outward actions must not read as none.
  it("blocks an interrupted assignment when prior actions cannot be verified", async () => {
    const store = openRuntimeStore(":memory:");
    const first = world(() => "hold", {}, store);
    const root = first.runtime.begin(beginReq());
    const child = ok(first.runtime.enqueue(toBot("sender", root.id)));
    first.runtime.tick();
    await flush();
    first.runtime.end(root.id, { ok: true, text: "assigned" });
    first.runtime.close();
    expect(store.get(child.id)?.status).toBe("running");
    const second = world(undefined, {}, store, { outward: () => { throw new Error("locked"); } });
    expect(store.get(child.id)).toMatchObject({ status: "failed", outcome: "interrupted", restarts: 0,
      outcomeDetail: expect.stringContaining("could not verify") });
    second.runtime.close();
  });
  it("open() asks the host once per cut node, resumes one that acted outward once with those steps named, and the requester hears both resumes", async () => {
    const store = openRuntimeStore(":memory:");
    const first = world(() => "hold", {}, store);
    const root = first.runtime.begin(beginReq());
    const sender = ok(first.runtime.enqueue(toBot("sender", root.id)));
    const quiet = ok(first.runtime.enqueue(toBot("quiet", root.id)));
    first.runtime.tick();
    expect(first.runner.runs).toHaveLength(2);
    first.runtime.end(root.id, { ok: true, text: "handed out" });
    first.runtime.close();

    const asked: string[] = [];
    const second = world(undefined, {}, store, { outward: a => { asked.push(a.assignee.botId); return a.assignee.botId === "sender" ? ["GMAIL_SEND_EMAIL"] : []; } });
    expect(asked.sort()).toEqual(["quiet", "sender"]);
    expect(store.get(sender.id)).toMatchObject({ status: "queued", restart: "rerun", restarts: 1, executions: 1, evidence: { outward: ["GMAIL_SEND_EMAIL"] } });
    expect(store.get(sender.id)?.outcome).toBeUndefined();
    expect(store.events(sender.id).find(e => e.kind === "restart_reconciled")?.detail).toBe("queued: rerun 1");
    expect(store.get(quiet.id)).toMatchObject({ status: "queued", restart: "rerun", restarts: 1 });
    expect(second.runner.reports).toEqual([]);
    expect(store.get(root.id)).toMatchObject({ status: "waiting", restart: "teammates" });
    invariants(second);

    second.runtime.tick(); await flush();
    expect(store.get(sender.id)).toMatchObject({ status: "completed", restarts: 1 });
    expect(store.get(quiet.id)).toMatchObject({ status: "completed", restarts: 1 });
    const senderRun = second.runner.runs.find(r => r.a.id === sender.id)!;
    expect(senderRun.input.restartNote).toContain("GMAIL_SEND_EMAIL");
    expect(senderRun.input.restartNote).toContain("do not run them again");
    second.runtime.tick();
    const resume = second.runner.runs.find(r => r.a.id === root.id)!;
    expect(resume.input.turn).toBe("resume");
    expect(resume.input.settled?.map(s => [s.id, s.outcome])).toEqual([[sender.id, "done"], [quiet.id, "done"]]);
    expect(resume.input.restartNote).toBe("A restart cut these teammates' turns: sender (resumed once in place and told to check what it had already done); quiet (resumed once in place and told to check what it had already done). Check their results as usual.\n");
    await flush();
    expect(store.get(root.id)?.status).toBe("completed");
    invariants(second);
    store.close();
  });

  // #10724: the one-rerun policy of a root holds even when the record cannot
  // be read; only a delegated turn stops for review on an unreadable record.
  it("a root cut during its own turn keeps its one rerun when the outward record cannot be read", async () => {
    const store = openRuntimeStore(":memory:");
    const first = world(undefined, {}, store);
    const root = first.runtime.begin(beginReq());
    first.runtime.close();
    const second = world(undefined, {}, store, { outward: () => { throw new Error("locked"); } });
    expect(store.get(root.id)).toMatchObject({ status: "queued", restart: "rerun", restarts: 1, executions: 1 });
    expect(store.get(root.id)?.outcome).toBeUndefined();
    second.runtime.tick(); await flush();
    expect(second.runner.runs).toHaveLength(1);
    expect(store.get(root.id)).toMatchObject({ status: "completed", restarts: 1, executions: 2 });
    invariants(second);
    store.close();
  });

  it("a root cut during its own turn that acted outward resumes once, naming the push, and is run", async () => {
    const store = openRuntimeStore(":memory:");
    const first = world(undefined, {}, store);
    const root = first.runtime.begin(beginReq());
    first.runtime.close();
    const second = world(undefined, {}, store, { outward: () => ["git push"] });
    expect(store.get(root.id)).toMatchObject({ status: "queued", restart: "rerun", restarts: 1, executions: 1, evidence: { outward: ["git push"] } });
    expect(store.get(root.id)?.outcome).toBeUndefined();
    second.runtime.tick(); await flush();
    expect(second.runner.runs).toHaveLength(1);
    expect(second.runner.runs[0]!.input.restartNote).toContain("git push");
    expect(second.runner.runs[0]!.input.restartNote).toContain("do not run them again");
    expect(store.get(root.id)).toMatchObject({ status: "completed", restarts: 1, executions: 2 });
    invariants(second);
    store.close();
  });

  it("a follow-up the host names still ends the cut turn, so the newer message is not handed to a model again", async () => {
    const store = openRuntimeStore(":memory:");
    const first = world(undefined, {}, store);
    const root = first.runtime.begin(beginReq());
    first.runtime.close();
    const second = world(undefined, {}, store, { outward: () => ["queued follow-up waiting"] });
    expect(store.get(root.id)).toMatchObject({ status: "failed", outcome: "interrupted", restarts: 0, executions: 1 });
    expect(store.get(root.id)?.outcomeDetail).toContain("queued follow-up waiting");
    expect(store.events(root.id).find(e => e.kind === "restart_reconciled")?.detail).toBe("failed: outward action done");
    second.runtime.tick(); await flush();
    expect(second.runner.runs).toEqual([]);
    invariants(second);
    store.close();
  });
});

describe("tree.ts: the outward wording and the loop guard", () => {
  // #10724: a teammate a restart stopped unverified is listed among the
  // turns the restart cut, so the requester's next turn hears of it.
  it("restartNote lists a teammate a restart stopped unverified", () => {
    const stopped = { id: "a-unverified", restarts: 0, status: "failed", outcome: "interrupted", outcomeDetail: OUTWARD_UNVERIFIED } as unknown as Assignment;
    const note = restartNote({ restart: "teammates" } as unknown as Assignment, [stopped], () => "Dev");
    expect(note).toBe("A restart cut these teammates' turns: Dev (stopped after a restart with its outward actions unverified: see its result). Check their results as usual.\n");
  });

  it("outwardDetail dedupes, trims and clips the labels, names at most four as verb phrases, and keeps the exact prefix and close", () => {
    expect(outwardDetail(["git push", "git push", "  GMAIL_SEND_EMAIL  "]))
      .toBe("Interrupted by a Sagax restart after it already pushed (git push), sent an email (GMAIL_SEND_EMAIL); not resumed, so nothing is done twice.");
    expect(outwardDetail(["git commit", "STRIPE_CREATE_REFUND", "SLACK_SEND_MESSAGE", "TWITTER_CREATION_OF_A_POST", "COMPOSIO_PROXY_EXECUTE", "x"]))
      .toBe(`${INTERRUPTED_OUTWARD} committed (git commit), made a payment (STRIPE_CREATE_REFUND), sent a message (SLACK_SEND_MESSAGE), posted (TWITTER_CREATION_OF_A_POST) and 2 more; not resumed, so nothing is done twice.`);
    expect(outwardDetail(["COMPOSIO_PROXY_EXECUTE"])).toContain("completed an outward action (COMPOSIO_PROXY_EXECUTE)");
    const long = outwardDetail([`git push ${"origin/".repeat(20)}`, "", "   "]);
    expect(long).toMatch(/^Interrupted by a Sagax restart after it already pushed \(git push [^)]{0,40}\); not resumed, so nothing is done twice\.$/);
    expect(long.length).toBeLessThan(200);
    expect(outwardDetail(["a\nb\tc"])).toContain("(a b c)");
  });

  it("nextGuard counts consecutive no-progress continuations, resets on progress, leaves unknown evidence alone, and keeps the last three errors clipped", () => {
    expect(nextGuard(undefined, undefined)).toEqual({ stale: 0, errors: [] });
    expect(nextGuard(undefined, { okToolCalls: 0 })).toEqual({ stale: 1, errors: [] });
    expect(nextGuard({ stale: 1, errors: [] }, { okToolCalls: 0 })).toEqual({ stale: 2, errors: [] });
    expect(nextGuard({ stale: 1, errors: ["E"] }, { okToolCalls: 2 })).toEqual({ stale: 0, errors: ["E"] });
    expect(nextGuard({ stale: 1, errors: ["E"] }, { commands: 3 })).toEqual({ stale: 1, errors: ["E"] });
    expect(nextGuard({ stale: 1, errors: ["E"] }, undefined)).toEqual({ stale: 1, errors: ["E"] });
    expect(nextGuard({ stale: 0, errors: ["A", "B"] }, { errors: ["C", "D"] })).toEqual({ stale: 0, errors: ["B", "C", "D"] });
    expect(nextGuard(undefined, { errors: ["", "  ", " E "] })).toEqual({ stale: 0, errors: ["E"] });
    expect(nextGuard(undefined, { errors: ["x".repeat(300)] }).errors[0]).toHaveLength(200);
  });

  it("loopStop stops on two stale continuations or three identical errors, with the reason for the event and the detail for the outcome", () => {
    expect(loopStop({ stale: 0, errors: [] }, "x")).toBeUndefined();
    expect(loopStop({ stale: 1, errors: ["E", "E"] }, "x")).toBeUndefined();
    expect(loopStop({ stale: 0, errors: ["E", "F", "E"] }, "x")).toBeUndefined();
    expect(loopStop({ stale: 2, errors: [] }, ` still going ${"y".repeat(400)}`))
      .toEqual({ reason: "2 continuations without a successful tool call", detail: `Stopped after 2 continuations without progress: ${`still going ${"y".repeat(400)}`.slice(0, 300)}` });
    expect(loopStop({ stale: 3, errors: [] }, "x")?.detail).toBe("Stopped after 3 continuations without progress: x");
    expect(loopStop({ stale: 0, errors: ["E", "E", "E"] }, "x")).toEqual({ reason: "the same error 3 times", detail: "Stopped after 3 identical errors: E" });
    // the stale rule is read first when both hold
    expect(loopStop({ stale: 2, errors: ["E", "E", "E"] }, "x")?.reason).toBe("2 continuations without a successful tool call");
  });
});
