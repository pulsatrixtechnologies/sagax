import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";

import { AFTER_RESET_MS } from "../../shared/limit-failover.ts";
import { LimitFailoverStore, limitBackupAllowed, limitServingPool, MAX_RESENDS, modelsRefusedOnMessage, pickLimitBackup, ROUTINE_RESUME_COOLDOWN_MS, type LimitCandidate, type LimitFailover } from "./limit-failover.ts";

const claude = { instanceId: "claude", driverKind: "claudeAgent" };
const codex = { instanceId: "codex", driverKind: "codex" };
const engine = (instanceId: string, driverKind: string, models = ["m1", "m2"], defaultModel = "m1"): LimitCandidate =>
  ({ instanceId, driverKind, models, defaultModel });

describe("limitBackupAllowed", () => {
  it("allows another engine, never the same one", () => {
    expect(limitBackupAllowed(claude, codex)).toBe(true);
    expect(limitBackupAllowed(claude, claude)).toBe(false);
  });

  it("rotates to another account of the same provider, including a pay-per-use key (#2192)", () => {
    const second = { instanceId: "claude-2", driverKind: "claudeAgent" };
    expect(limitBackupAllowed(claude, second)).toBe(true);
    expect(limitBackupAllowed(claude, second, { access: "api" })).toBe(true);
    expect(limitBackupAllowed(claude, second, { environment: { ANTHROPIC_API_KEY: "set" } })).toBe(true);
    // Two OpenAI-compatible endpoints are separate bills.
    expect(limitBackupAllowed({ instanceId: "a", driverKind: "openaiCompatible" }, { instanceId: "b", driverKind: "openaiCompatible" })).toBe(true);
  });
});

describe("pickLimitBackup", () => {
  const base = { from: claude, config: () => undefined };

  it("takes the bot's own backups first, in order, with their model", () => {
    const candidates = [engine("grok", "grokAgent"), engine("codex", "codex", ["gpt-a", "gpt-b"], "gpt-a")];
    expect(pickLimitBackup({ ...base, preferred: [{ instanceId: "codex", model: "gpt-b" }], candidates, blocked: () => false }))
      .toEqual({ instanceId: "codex", model: "gpt-b" });
  });

  it("falls back to the catalog order and the engine's default model", () => {
    const candidates = [engine("claude", "claudeAgent"), engine("grok", "grokAgent", ["grok-4.5", "grok-4"], "grok-4.5"), engine("codex", "codex")];
    expect(pickLimitBackup({ ...base, preferred: [], candidates, blocked: () => false })).toEqual({ instanceId: "grok", model: "grok-4.5" });
  });

  it("prefers another account of the same provider before another engine (#2192)", () => {
    const candidates = [
      engine("claude", "claudeAgent"),
      engine("grok", "grokAgent"),
      engine("claude-work", "claudeAgent", ["opus", "sonnet"], "opus"),
    ];
    expect(pickLimitBackup({ ...base, preferred: [], candidates, blocked: () => false }))
      .toEqual({ instanceId: "claude-work", model: "opus" });
    expect(pickLimitBackup({ ...base, preferred: [{ instanceId: "grok" }], candidates, blocked: () => false }))
      .toEqual({ instanceId: "claude-work", model: "opus" });
  });

  it("picks the same-provider account with more headroom (#2192)", () => {
    const candidates = [
      engine("claude-a", "claudeAgent"),
      engine("claude-b", "claudeAgent"),
      engine("claude-c", "claudeAgent"),
    ];
    expect(pickLimitBackup({
      from: claude, preferred: [], candidates, blocked: () => false, config: () => undefined,
      usedPercent: (id) => id === "claude-a" ? 95 : id === "claude-b" ? 40 : 70,
    })).toEqual({ instanceId: "claude-b", model: "m1" });
  });

  it("never takes an engine that is not a candidate (not allowed, not signed in)", () => {
    const candidates = [engine("codex", "codex")];
    expect(pickLimitBackup({ ...base, preferred: [{ instanceId: "forbidden", model: "x" }], candidates, blocked: () => false }))
      .toEqual({ instanceId: "codex", model: "m1" });
    expect(pickLimitBackup({ ...base, preferred: [{ instanceId: "forbidden" }], candidates: [], blocked: () => false })).toBeNull();
  });

  it("skips engines at their own limit, so two spent engines never trade a turn", () => {
    const candidates = [engine("codex", "codex"), engine("grok", "grokAgent")];
    expect(pickLimitBackup({ ...base, preferred: [], candidates, blocked: (id) => id === "codex" })).toEqual({ instanceId: "grok", model: "m1" });
    expect(pickLimitBackup({ ...base, preferred: [], candidates, blocked: () => true })).toBeNull();
  });

  it("keeps a preferred model the payer may not use off the pick", () => {
    const candidates = [engine("codex", "codex", ["gpt-a"], "gpt-a")];
    expect(pickLimitBackup({ ...base, preferred: [{ instanceId: "codex", model: "gpt-hidden" }], candidates, blocked: () => false }))
      .toEqual({ instanceId: "codex", model: "gpt-a" });
  });

  it("skips a pay-per-use catalog fallthrough unless the person chose it as a backup (3ed90a037)", () => {
    const candidates = [engine("api", "claudeAgent"), engine("grok", "grokAgent")];
    const config = (id: string) => id === "api" ? { access: "api" as const } : undefined;
    // Same-provider api key beats another engine when preferred; catalog fallthrough
    // still skips an unchosen pay-per-use key in favour of another provider.
    expect(pickLimitBackup({ from: claude, preferred: [], candidates, blocked: () => false, config }))
      .toEqual({ instanceId: "grok", model: "m1" });
    expect(pickLimitBackup({ from: claude, preferred: [{ instanceId: "api" }], candidates, blocked: () => false, config }))
      .toEqual({ instanceId: "api", model: "m1" });
  });

  // D-20261130-040: extra-usage — another model of the same account in order;
  // never the organization's default of another provider.
  it("for modelScope takes the next model of the same instance in catalog order", () => {
    const candidates = [
      engine("claude", "claudeAgent", ["opus", "sonnet", "haiku"], "sonnet"),
      engine("grok", "grokAgent"),
      engine("codex", "codex"),
    ];
    // Catalog order, not the engine default: opus refused → sonnet next.
    expect(pickLimitBackup({
      from: claude, preferred: [{ instanceId: "codex" }], candidates, blocked: () => false, config: () => undefined,
      modelScope: { refusedModel: "opus" },
    })).toEqual({ instanceId: "claude", model: "sonnet" });
    expect(pickLimitBackup({
      from: claude, preferred: [{ instanceId: "codex" }], candidates, blocked: () => false, config: () => undefined,
      modelScope: { refusedModel: "sonnet", alsoSkip: ["opus"] },
    })).toEqual({ instanceId: "claude", model: "haiku" });
    // Every model of the account already refused: never return to one.
    expect(pickLimitBackup({
      from: claude, preferred: [{ instanceId: "codex" }], candidates, blocked: () => false, config: () => undefined,
      modelScope: { refusedModel: "haiku", alsoSkip: ["opus", "sonnet"] },
    })).toBeNull();
  });

  it("for modelScope never takes another provider or the org default; only the person's own same-provider account", () => {
    const candidates = [
      { ...engine("claude", "claudeAgent", ["opus"], "opus"), via: "subscription" as const },
      { ...engine("codex", "codex", ["gpt"], "gpt"), via: "org-key" as const },
      { ...engine("claude-work", "claudeAgent", ["sonnet"], "sonnet"), via: "subscription" as const },
    ];
    // Org Codex is a candidate and preferred: still never wins for extra-usage.
    expect(pickLimitBackup({
      from: claude, preferred: [{ instanceId: "codex", model: "gpt" }], candidates, blocked: () => false,
      config: () => undefined, modelScope: { refusedModel: "opus" },
    })).toEqual({ instanceId: "claude-work", model: "sonnet" });
    // Preferred-only engine that is not a candidate never wins.
    expect(pickLimitBackup({
      from: claude, preferred: [{ instanceId: "org-only", model: "x" }],
      candidates: [engine("claude", "claudeAgent", ["opus"], "opus")], blocked: () => false,
      config: () => undefined, modelScope: { refusedModel: "opus" },
    })).toBeNull();
    // Without via, another engine cannot be told apart from the org's: credit line.
    expect(pickLimitBackup({
      from: claude, preferred: [{ instanceId: "codex", model: "gpt" }],
      candidates: [engine("claude", "claudeAgent", ["opus"], "opus"), engine("codex", "codex", ["gpt"], "gpt")],
      blocked: () => false, config: () => undefined, modelScope: { refusedModel: "opus" },
    })).toBeNull();
  });

  // #6015: two of the person's own accounts of one provider. A model this
  // message already met is skipped there too, so no resend goes onto it again.
  it("for modelScope skips a refused model on the person's other account as well", () => {
    const own = (instanceId: string, models: string[], defaultModel: string): LimitCandidate =>
      ({ ...engine(instanceId, "claudeAgent", models, defaultModel), via: "subscription" as const });
    const orgCodex = { ...engine("codex", "codex", ["gpt"], "gpt"), via: "org-key" as const };
    const candidates = [
      own("claude", ["opus", "sonnet"], "opus"),
      own("claude-work", ["opus", "sonnet", "haiku"], "opus"),
      orgCodex,
    ];
    // Both models of the account that refused are out: the person's other
    // Claude account takes its own un-refused model, never opus, its default.
    expect(pickLimitBackup({
      from: claude, preferred: [{ instanceId: "claude-work", model: "opus" }], candidates, blocked: () => false,
      config: () => undefined, modelScope: { refusedModel: "sonnet", alsoSkip: ["opus"] },
    })).toEqual({ instanceId: "claude-work", model: "haiku" });
    // Nothing un-refused left on either own account: the credit line, never a
    // third try on a model that already refused.
    expect(pickLimitBackup({
      from: claude, preferred: [],
      candidates: [own("claude", ["opus", "sonnet"], "opus"), own("claude-work", ["opus", "sonnet"], "opus"), orgCodex],
      blocked: () => false, config: () => undefined, modelScope: { refusedModel: "haiku", alsoSkip: ["opus", "sonnet"] },
    })).toBeNull();
    // The skip belongs to this refusal kind alone: an ordinary limit still
    // takes that account's default model.
    expect(pickLimitBackup({
      from: claude, preferred: [], candidates, blocked: () => false, config: () => undefined,
    })).toEqual({ instanceId: "claude-work", model: "opus" });
  });
});

describe("model-scope refusals across accounts", () => {
  it("tries the first unrefused model on the current account, then on an eligible personal backup", () => {
    const modelIds = fc.uniqueArray(fc.nat({ max: 999 }), { minLength: 4, maxLength: 8 })
      .map(ids => ids.map(id => "nimbus-" + id));
    const setup = modelIds.chain(models => fc.record({
      refused: fc.constant(models.slice(0, 2)),
      catalogs: fc.tuple(
        fc.shuffledSubarray(models),
        fc.shuffledSubarray(models),
        fc.shuffledSubarray(models),
      ),
      blocked: fc.tuple(fc.boolean(), fc.boolean(), fc.boolean()),
      decoyModel: fc.constant(models[2]!),
    }));
    fc.assert(fc.property(setup, ({ refused, catalogs, blocked, decoyModel }) => {
      const provider = "nimbus";
      const accounts = catalogs.map((models, index): LimitCandidate => ({
        ...engine("account-" + index, provider, models, models[0]),
        via: "subscription",
      }));
      const from = accounts[0]!;
      const foreign = { ...engine("foreign-account", "cirrus", [decoyModel]), via: "subscription" as const };
      const organization = { ...engine("org-account", provider, [decoyModel]), via: "org-key" as const };
      const preferred = [foreign, organization, ...accounts.slice(1)]
        .map(({ instanceId }) => ({ instanceId, model: refused[0] }));
      const unavailable = new Set(accounts.filter((_account, index) => blocked[index]).map(account => account.instanceId));
      const expected = accounts.flatMap(({ instanceId, models }) =>
        unavailable.has(instanceId) ? [] : models.filter(model => !refused.includes(model)).map(model => ({ instanceId, model })),
      ).at(0) ?? null;

      expect(pickLimitBackup({
        from,
        preferred,
        candidates: [foreign, organization, ...accounts],
        blocked: id => unavailable.has(id),
        config: () => undefined,
        modelScope: { refusedModel: refused[0]!, alsoSkip: refused.slice(1) },
      })).toEqual(expected);
    }), { seed: 6153, numRuns: 85 });
  });

  it("remembers every refused model through a generated sequence of account moves", () => {
    const modelIds = fc.uniqueArray(fc.nat({ max: 999 }), { minLength: 2, maxLength: 8 });
    fc.assert(fc.property(modelIds, ids => {
      const models = ids.map(id => "nimbus-" + id);
      const selections = models.map((model, index) => ({ instanceId: "account-" + (index % 3), model }));
      const store = new LimitFailoverStore({ file: null, now: () => 0 });
      const botId = "fixture-bot";
      const threadId = "fixture-thread";
      for (let index = 1; index < selections.length; index += 1) {
        const from = selections[index - 1]!;
        const to = selections[index]!;
        store.record({ botId, threadId, from, to, at: index, resetsAt: index + 100, modelOnly: true });
        expect(modelsRefusedOnMessage(store.failover(botId, threadId), to)).toEqual(models.slice(0, index));
      }
    }), { seed: 6153, numRuns: 60 });
  });
});

// #6015: the list the move carries, read from the thread's failover row.
describe("modelsRefusedOnMessage", () => {
  const moved = (model: string): LimitFailover => ({
    botId: "bot", threadId: "thread", at: 0, resetsAt: 0,
    from: { instanceId: "claude", model: "opus" }, to: { instanceId: "claude-work", model },
  });
  const running = (model: string) => ({ instanceId: "claude-work", model });

  it("names the model the message moved off, never the one it runs on", () => {
    expect(modelsRefusedOnMessage(moved("sonnet"), running("sonnet"))).toEqual(["opus"]);
  });

  it("keeps every model refused along the way, on either account, once each", () => {
    expect(modelsRefusedOnMessage({ ...moved("haiku"), skippedModels: ["sonnet", "opus"] }, running("haiku")))
      .toEqual(["sonnet", "opus"]);
  });

  it("has nothing before the first move", () => {
    expect(modelsRefusedOnMessage(null, running("opus"))).toEqual([]);
  });
});

describe("limitServingPool (#5406)", () => {
  const candidates = [engine("claude", "claudeAgent"), engine("claude-2", "claudeAgent"), engine("codex", "codex"), engine("key", "codex"), engine("empty", "grokAgent", [])];
  const config = (instanceId: string) => (instanceId === "key" ? { access: "api" } : undefined);

  it("lists every engine a limit may move the turn to, the serving one included, whatever is held", () => {
    expect(limitServingPool({ preferred: [], candidates, config })).toEqual(["claude", "claude-2", "codex"]);
  });

  it("keeps a pay-per-use engine only when the person chose it as a backup", () => {
    expect(limitServingPool({ preferred: [{ instanceId: "key" }], candidates, config })).toEqual(["claude", "claude-2", "codex", "key"]);
  });

  it("holds every engine pickLimitBackup may pick: one rule, never two", () => {
    for (const preferred of [[], [{ instanceId: "key" }]]) {
      const pool = limitServingPool({ preferred, candidates, config });
      for (const blocked of [[], ["claude-2"], ["claude-2", "codex"], ["claude-2", "codex", "key"]]) {
        const pick = pickLimitBackup({ from: claude, preferred, candidates, config, blocked: (id) => blocked.includes(id) });
        if (pick) expect(pool).toContain(pick.instanceId);
      }
    }
  });
});

describe("LimitFailoverStore", () => {
  let dir = "";
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });
  const at = { now: 1_000_000 };
  const make = (file: string | null = null) => new LimitFailoverStore({ file, now: () => at.now });

  it("keeps a delegated request's resend for the reset when another turn succeeds", () => {
    const at = { now: 1_000_000 };
    const store = new LimitFailoverStore({
      file: null, now: () => at.now,
      awaitingTeammates: (thread, message) => thread === "team" && message === "request",
    });
    const reset = at.now + 3_600_000;
    for (const threadId of ["team", "other"]) {
      store.schedule({ kind: "message", botId: "bot", threadId, messageId: threadId === "team" ? "request" : "independent", engine: "engine", at: reset + store.afterResetMs });
    }
    expect(store.recoverHold("engine", reset)).toBe(1);
    expect(store.takeDue().map(row => row.kind === "message" && row.threadId)).toEqual(["other"]);
    at.now = reset + store.afterResetMs;
    expect(store.takeDue().map(row => row.kind === "message" && row.threadId)).toEqual(["team"]);
    expect(store.takeDue()).toEqual([]);
  });

  it("blocks an engine per payer until its reset, a later reset winning", () => {
    at.now = 1_000_000;
    const store = make();
    store.block("alice", "claude", at.now + 10_000);
    store.block("alice", "claude", at.now + 5_000);
    expect(store.blockedUntil("alice", "claude")).toBe(at.now + 10_000);
    expect(store.blockedUntil("bob", "claude")).toBeNull();
    at.now += 10_000;
    expect(store.blockedUntil("alice", "claude")).toBeNull();
  });

  it("keeps the engine a thread started on across a second move, and is due after the reset plus the buffer", () => {
    at.now = 1_000_000;
    const store = make();
    const a = { instanceId: "claude", model: "opus" }, b = { instanceId: "codex", model: "gpt" }, c = { instanceId: "grok", model: "grok-4.5" };
    store.record({ botId: "bot", threadId: "t", from: a, to: b, resetsAt: at.now + 1_000, at: at.now });
    const kept = store.record({ botId: "bot", threadId: "t", from: b, to: c, resetsAt: at.now + 500, at: at.now });
    expect(kept).toMatchObject({ from: a, to: c, resetsAt: at.now + 1_000 });
    expect(store.due(kept)).toBe(false);
    at.now += 1_000 + AFTER_RESET_MS;
    expect(store.due(kept)).toBe(true);
    store.forget("t");
    expect(store.failover("bot", "t")).toBeUndefined();
  });

  // An engine can name a reset further out than the window that refused it.
  // When fresh usage shows that hold over, what was waiting on the named time
  // goes back now instead of sitting it out.
  it("moves a waiting failover and its resume when fresh usage ended that reset early", () => {
    at.now = 1_000_000;
    const store = make();
    const home = { instanceId: "codex", model: "gpt" }, back = { instanceId: "grok", model: "grok-4.5" };
    const reset = at.now + 23 * 3_600_000;
    store.record({ botId: "a", threadId: "a", from: home, to: back, resetsAt: reset, at: at.now });
    store.record({ botId: "b", threadId: "b", from: home, to: back, resetsAt: reset, at: at.now, modelOnly: true });
    store.record({ botId: "c", threadId: "c", from: { instanceId: "claude", model: "opus" }, to: back, resetsAt: reset, at: at.now });
    store.record({ botId: "d", threadId: "d", from: home, to: back, resetsAt: at.now + 2 * 3_600_000, at: at.now });
    store.schedule({ kind: "message", botId: "a", threadId: "a", messageId: "m-a", engine: "codex", at: reset + store.afterResetMs });
    store.schedule({ kind: "message", botId: "d", threadId: "d", messageId: "m-d", engine: "codex", at: at.now + 2 * 3_600_000 + store.afterResetMs });

    // another engine's hold, and a reset of another one: nothing moves
    expect(store.recoverHold("grok", reset)).toBe(0);
    expect(store.recoverHold("codex", at.now + 9 * 3_600_000)).toBe(0);
    // the hold that named this reset, read 30 s off: its row and its resume
    expect(store.recoverHold("codex", reset + 30_000)).toBe(2);

    // The row's reset lands a full buffer in the past: a hold only releases
    // once the reset and the buffer have passed, so anything less would keep
    // the conversation on the backup for another minute.
    const movedRow = store.failover("a", "a");
    expect(movedRow?.resetsAt).toBe(1_000_000 - store.afterResetMs);
    expect(store.due(movedRow!), "the recovered hold is due at once").toBe(true);
    expect(store.failover("b", "b")?.resetsAt, "a model-only limit still holds to its own reset").toBe(reset);
    expect(store.failover("c", "c")?.resetsAt, "another engine's row waits its own reset").toBe(reset);
    expect(store.failover("d", "d")?.resetsAt, "another reset waits").toBe(at.now + 2 * 3_600_000);
    at.now += 1_000;
    const due = store.takeDue().flatMap((row) => (row.kind === "message" ? [row.messageId] : []));
    expect(due, "the waiting message goes again now").toEqual(["m-a"]);
    expect(store.nextResumeAt()).toBe(1_000_000 + 2 * 3_600_000 + store.afterResetMs);
  });

  // 2026-11-02 (review of the final pass): what held the engine the thread started on stays that engine's, whatever
  // moved the thread on since: a limit bound only to its model still holds until its reset, whoever refused after.
  // A second move keeps the clock of the engine the thread started on. The
  // stand-in's payer and scope are the clock that refused this turn, and
  // storing them would send the return to the wrong plan.
  it("keeps the clock of the engine a thread started on across a second move", () => {
    at.now = 1_000_000;
    const store = make();
    const a = { instanceId: "claude", model: "opus" }, b = { instanceId: "codex", model: "gpt" }, c = { instanceId: "grok", model: "grok-4.5" };
    store.record({ botId: "bot", threadId: "t", from: a, to: b, resetsAt: at.now + 2_000, at: at.now, payer: "ada", scope: "server" });
    const kept = store.record({ botId: "bot", threadId: "t", from: b, to: c, resetsAt: at.now + 500, at: at.now, payer: "nimbus", scope: "person:ada" });
    expect(kept).toMatchObject({ from: a, to: c, resetsAt: at.now + 2_000, payer: "ada", scope: "server" });
    store.forget("t");
    store.record({ botId: "bot", threadId: "t", from: a, to: b, resetsAt: at.now + 2_000, at: at.now, payer: "ada", scope: "server" });
    const omitted = store.record({ botId: "bot", threadId: "t", from: b, to: c, resetsAt: at.now + 500, at: at.now });
    expect(omitted).toMatchObject({ from: a, payer: "ada", scope: "server" });
  });

  it("keeps whether the thread's own limit bound only its model across a second move, and only from the first", () => {
    at.now = 1_000_000;
    const store = make();
    const a = { instanceId: "claude", model: "opus" }, b = { instanceId: "codex", model: "gpt" }, c = { instanceId: "grok", model: "grok-4.5" };
    store.record({ botId: "bot", threadId: "t", from: a, to: b, resetsAt: at.now + 1_000, at: at.now, modelOnly: true });
    expect(store.record({ botId: "bot", threadId: "t", from: b, to: c, resetsAt: at.now + 1_000, at: at.now })).toMatchObject({ from: a, to: c, modelOnly: true });
    store.forget("t");
    store.record({ botId: "bot", threadId: "t", from: a, to: b, resetsAt: at.now + 1_000, at: at.now });
    expect(store.record({ botId: "bot", threadId: "t", from: b, to: c, resetsAt: at.now + 1_000, at: at.now, modelOnly: true })).not.toHaveProperty("modelOnly");
  });

  it("lets a backup take one message over at most MAX_RESENDS times", () => {
    const store = make();
    for (let index = 0; index < MAX_RESENDS; index++) expect(store.takeResend("m")).toBe(true);
    expect(store.takeResend("m")).toBe(false);
  });

  it("starts a message again once per reset, never twice", () => {
    at.now = 1_000_000;
    const store = make();
    const resume = { kind: "message" as const, botId: "bot", threadId: "t", messageId: "m", engine: "claude", at: at.now + 100 };
    expect(store.schedule(resume)).toBe(true);
    expect(store.nextResumeAt()).toBe(at.now + 100);
    expect(store.takeDue()).toEqual([]);
    at.now += 100;
    expect(store.takeDue()).toEqual([resume]);
    expect(store.schedule({ ...resume, at: at.now + 100 })).toBe(false);
    // The one retry of a resume that met a busy thread still goes.
    expect(store.schedule({ ...resume, at: at.now + 100, retry: true })).toBe(true);
  });

  it("waits for a routine's reset at most once in the cooldown", () => {
    at.now = 1_000_000;
    const store = make();
    const resume = { kind: "routine" as const, routineId: "r", engine: "claude", at: at.now };
    expect(store.schedule(resume)).toBe(true);
    expect(store.takeDue()).toHaveLength(1);
    expect(store.schedule({ ...resume, at: at.now + 10 })).toBe(false);
    at.now += ROUTINE_RESUME_COOLDOWN_MS;
    expect(store.schedule({ ...resume, at: at.now + 10 })).toBe(true);
  });

  it("survives a restart through its file, and ignores a broken one", () => {
    dir = mkdtempSync(join(tmpdir(), "limit-failover-"));
    const file = join(dir, "limit-failovers.json");
    at.now = 1_000_000;
    const store = make(file);
    store.block("server", "claude", at.now + 60_000);
    store.record({ botId: "bot", threadId: "t", from: { instanceId: "claude", model: "a" }, to: { instanceId: "codex", model: "b" }, resetsAt: at.now + 60_000, at: at.now });
    store.schedule({ kind: "routine", routineId: "r", engine: "claude", at: at.now + 60_000 });
    const again = make(file);
    expect(again.blockedUntil("server", "claude")).toBe(at.now + 60_000);
    expect(again.failover("bot", "t")?.to.instanceId).toBe("codex");
    expect(again.resumes()).toHaveLength(1);
    const broken = new LimitFailoverStore({ file: join(dir, "missing.json"), now: () => at.now });
    expect(broken.resumes()).toEqual([]);
  });
});
