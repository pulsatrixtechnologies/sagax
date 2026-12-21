// The Approvals screen's routes with fake deps: who may read the list, what
// a bulk answer accepts, and that the server plans the bulk set again from
// the live cards (never what the client sent).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PersonSettingsStore } from "../people/person-settings.ts";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { inboxKey, type InboxApproval, type InboxLostAccess } from "../../shared/approvals-inbox.ts";
import { createLostEngineAccess, type LostEngineAccessBook } from "../engines/lost-engine-access.ts";
import { json, readBody } from "../harness/http.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { createApprovalsInboxRoutes, inboxSpecialCard, type ApprovalsInboxDeps } from "./approvals-inbox.ts";
import { PASS } from "./table.ts";
import { PersonSignalGate } from "../../shared/signal-levels.ts";

function entry(id: string, patch: Partial<InboxApproval> = {}): InboxApproval {
  return {
    key: inboxKey("t1", id), threadId: "t1", requestId: id, botId: "b1", botName: "Nova",
    scope: "mine", kind: "permission", at: 1, decidable: true, bulk: true, ...patch,
  };
}

let server: Server;
let base = "";
let settingsDir: string;
let pending: InboxApproval[] = [];
let person: string | null = "pr_ada";
let answered: Array<{ requestId: string; decision: string; rule?: string }> = [];
let historyCalls = 0;
let journalDaysAsked: number[] = [];
let testedDrafts: unknown[] = [];
let settledCalls: Array<{ messageId: string; how: string; answer?: string }> = [];
let gateNow = Date.UTC(2026, 10, 13, 3, 0);
let gate: PersonSignalGate;
/** #4438: a card whose matter was settled outside (its facts changed) */
let settledOutside: string | null = null;
/** #4438: each re-check, and whether the person opened the list */
let rechecks: boolean[] = [];
/** [D-20261211-016] the bots a refused engine access stopped */
let lostBook: LostEngineAccessBook;
/** #4438: the bot each re-check is scoped to (none: every bot) */
let recheckBots: Array<string | undefined> = [];

beforeEach(async () => {
  pending = [entry("r1"), entry("r2"), entry("q1", { kind: "question", bulk: "question" }), entry("k1", { needsKey: true, bulk: "needs-key" })];
  person = "pr_ada";
  answered = [];
  historyCalls = 0;
  journalDaysAsked = [];
  testedDrafts = [];
  settledCalls = [];
  settledOutside = null;
  rechecks = [];
  recheckBots = [];
  gateNow = Date.UTC(2026, 10, 13, 3, 0);
  gate = new PersonSignalGate(() => ({ budget: 0, quiet: null, timeZone: "UTC" }), () => gateNow);
  lostBook = createLostEngineAccess();
  settingsDir = mkdtempSync(join(tmpdir(), "today-settings-"));
  const deps: ApprovalsInboxDeps = {
    ignored: (viewer) => new PersonSettingsStore(settingsDir).get(viewer.principalId).ignoredApprovals ?? [],
    setIgnored: (viewer, key, ignored) => new PersonSettingsStore(settingsDir).setIgnoredApproval(viewer.principalId, key, ignored),
    pruneIgnored: (viewer, openKeys) => new PersonSettingsStore(settingsDir).dropAnsweredIgnored(viewer.principalId, new Set(openKeys)),
    held: (_auth, viewer) => gate.peekHeld(viewer.principalId).map((item) => ({ ...item, ...(item.botId ? { botName: "Nova" } : {}) })),
    readHeld: (_auth, viewer, upTo) => gate.clearHeldUpTo(viewer.principalId, upTo),
    settle: (_auth, _viewer, item, how) => { settledCalls.push({ messageId: item.messageId, how, ...(item.answer ? { answer: item.answer } : {}) }); return item.messageId !== "gone"; },
    viewer: () => (person ? { principalId: person } : null),
    lostAccess: (_auth, viewer): InboxLostAccess[] => lostBook.listFor(viewer.principalId, () => true)
      .map((row) => ({ botId: row.botId, botName: row.botId === "b2" ? "Scout" : "Nova", cause: row.cause, instanceId: row.engine, engine: "Engine A", at: row.at })),
    pending: () => pending,
    // the server's own cards read their facts again: one settled outside closes itself
    recheck: (_viewer, opened, botId) => { rechecks.push(opened); recheckBots.push(botId); if (settledOutside) pending = pending.filter((row) => row.requestId !== settledOutside); },
    history: () => {
      historyCalls++;
      return [{ at: "2026-10-19T12:00:00.000Z", decision: "allow", who: "Ada", botName: "Nova", threadId: "t1" }];
    },
    scopes: () => ({ org: false, team: false }),
    answer: async (_auth, item, decision, rule) => {
      answered.push({ requestId: item.requestId, decision, ...(rule ? { rule } : {}) });
      pending = pending.filter((row) => row.requestId !== item.requestId);
      return { ok: true };
    },
    journal: (_auth, viewer, days) => {
      journalDaysAsked.push(days);
      return { days, entries: [{ key: "r1", at: "2026-10-26T12:00:00.000Z", botId: "b1", botName: viewer.principalId === "pr_ada" ? "Nova" : "?", threadId: "t1", tool: "Bash", outcome: "allowed", decider: "full-access" }] };
    },
    testRule: (_auth, _viewer, draft) => {
      testedDrafts.push(draft);
      return { days: 7, scanned: 1, matched: 0, counts: { allowed: 0, asked: 0, denied: 0, cardStays: 0, changed: 0 }, hits: [] };
    },
  };
  const handler = createApprovalsInboxRoutes(deps);
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    void handler({ req, res, url, path: url.pathname, method: req.method ?? "GET", auth: { kind: "loopback" } as unknown as RequestAuth, json, readBody })
      .then((out) => { if (out === PASS && !res.headersSent) json(res, 404, { error: "pass" }); });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(settingsDir, { recursive: true, force: true });
});

const get = async (path: string) => {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, body: await res.json() as any };
};
const post = async (body: unknown) => {
  const res = await fetch(`${base}/api/approvals/bulk`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() as any };
};

describe("GET /api/approvals", () => {
  it("lists the person's cards and reads the history only when asked", async () => {
    const plain = await get("/api/approvals");
    expect(plain.status).toBe(200);
    expect(plain.body.pending).toHaveLength(4);
    expect(plain.body.history).toEqual([]);
    expect(historyCalls).toBe(0);
    const withHistory = await get("/api/approvals?history=1");
    expect(withHistory.body.history).toHaveLength(1);
    expect(historyCalls).toBe(1);
  });

  it("a card whose matter was settled outside is gone from the list the moment it is read (#4438)", async () => {
    expect((await get("/api/approvals?waiting=1")).body.pending.map((row: InboxApproval) => row.requestId)).toContain("q1");
    settledOutside = "q1";
    const after = await get("/api/approvals?waiting=1");
    expect(after.body.pending.map((row: InboxApproval) => row.requestId)).not.toContain("q1");
    expect(after.body.waiting.map((item: { id: string }) => item.id)).not.toContain("q1");
  });

  it("only the screen's first read says the person opened it; its polls never do (#4438)", async () => {
    await get("/api/approvals?waiting=1&opened=1");
    await get("/api/approvals?waiting=1");
    await get("/api/approvals?waiting=1");
    expect(rechecks).toEqual([true, false, false]);
  });

  it("one bot's chat re-checks only that bot's cards; Today re-checks every bot (#4438)", async () => {
    await get("/api/approvals?waiting=1&botId=bot_a&opened=1");
    await get("/api/approvals?waiting=1&opened=1");
    await get("/api/approvals?waiting=1&botId=..%2Fx&opened=1");
    expect(recheckBots).toEqual(["bot_a", undefined, undefined]);
  });

  it("answers nothing to a caller that is no person", async () => {
    person = null;
    expect((await get("/api/approvals")).status).toBe(403);
    expect((await post({ decision: "allow", items: [{ threadId: "t1", requestId: "r1" }] })).status).toBe(403);
    expect(answered).toEqual([]);
  });

  it("passes other paths and methods on", async () => {
    expect((await get("/api/approvals/other")).body).toEqual({ error: "pass" });
    const res = await fetch(`${base}/api/approvals`, { method: "DELETE" });
    expect(await res.json()).toEqual({ error: "pass" });
  });
});

describe("POST /api/approvals/bulk", () => {
  it("answers the plain permissions once and leaves the rest, with the reason", async () => {
    const out = await post({ decision: "allow", items: ["r1", "r2", "q1", "k1", "gone"].map((requestId) => ({ threadId: "t1", requestId })) });
    expect(out.status).toBe(200);
    expect(out.body.answered).toBe(2);
    expect(answered).toEqual([{ requestId: "r1", decision: "allow" }, { requestId: "r2", decision: "allow" }]);
    const codes = Object.fromEntries(out.body.results.map((row: any) => [row.key, row.ok ? "ok" : row.code]));
    expect(codes).toEqual({ "t1:r1": "ok", "t1:r2": "ok", "t1:q1": "question", "t1:k1": "needs-key", "t1:gone": "gone" });
  });

  it("denies a card that needs a key for an Allow: a Deny never needs one", async () => {
    const out = await post({ decision: "deny", items: [{ threadId: "t1", requestId: "k1" }] });
    expect(out.body.answered).toBe(1);
    expect(answered).toEqual([{ requestId: "k1", decision: "deny" }]);
  });

  it("refuses anything that would remember a grant, whole, but each card's own Always allow", async () => {
    for (const extra of [{ always: true }, { rule: "deny" }, { rememberCommand: true }, { alwaysAllow: { botId: "b1", key: "Bash" } }, { stepUp: "x" }]) {
      const out = await post({ decision: "allow", items: [{ threadId: "t1", requestId: "r1" }], ...extra });
      expect(out.status).toBe(400);
      expect(out.body.code).toBe("bulk_once_only");
    }
    expect(answered).toEqual([]);
  });

  it("2026-10-19: a bulk Always allow passes rule allow to each card's answer, never with a Deny", async () => {
    const denied = await post({ decision: "deny", items: [{ threadId: "t1", requestId: "r1" }], rule: "allow" });
    expect(denied.status).toBe(400);
    expect(answered).toEqual([]);
    // 2026-10-20: one kind of rule only (same action, same type of target)
    pending = pending.map((row) => ({ ...row, alwaysRule: "x", alwaysKind: row.requestId === "r2" ? "mcp__cw__delete|id||" : "mcp__cw__update|id||" }));
    const mixed = await post({ decision: "allow", items: [{ threadId: "t1", requestId: "r1" }, { threadId: "t1", requestId: "r2" }], rule: "allow" });
    expect(mixed.status).toBe(409);
    expect(answered).toEqual([]);
    pending = pending.map((row) => ({ ...row, alwaysKind: "mcp__cw__update|id||" }));
    const out = await post({ decision: "allow", items: [{ threadId: "t1", requestId: "r1" }, { threadId: "t1", requestId: "r2" }], rule: "allow" });
    expect(out.status).toBe(200);
    expect(answered).toEqual([{ requestId: "r1", decision: "allow", rule: "allow" }, { requestId: "r2", decision: "allow", rule: "allow" }]);
  });

  it("refuses a malformed or oversized request", async () => {
    expect((await post({ decision: "maybe", items: [{ threadId: "t1", requestId: "r1" }] })).status).toBe(400);
    expect((await post({ decision: "allow", items: [] })).status).toBe(400);
    expect((await post({ decision: "allow", items: [{ threadId: "../x", requestId: "r1" }] })).status).toBe(400);
    expect((await post({ decision: "allow", items: Array.from({ length: 51 }, (_, i) => ({ threadId: "t1", requestId: `r${i}` })) })).status).toBe(400);
    expect(answered).toEqual([]);
  });

  it("plans from the live cards: a card the server no longer lists is not answered", async () => {
    pending = pending.map((row) => (row.requestId === "r2" ? { ...row, decidable: false, bulk: "not-yours" as const } : row));
    const out = await post({ decision: "allow", items: [{ threadId: "t1", requestId: "r2" }, { threadId: "t1", requestId: "r1" }, { threadId: "t1", requestId: "r1" }] });
    expect(answered).toEqual([{ requestId: "r1", decision: "allow" }]);
    expect(out.body.results).toHaveLength(2);
    expect(out.body.results.find((row: any) => row.key === "t1:r2").code).toBe("not-yours");
  });
});

describe("inboxSpecialCard", () => {
  const plain = { requestId: "r1", tool: "Bash", options: [] } as never;
  it("keeps a plain tool card bulk-answerable", () => {
    expect(inboxSpecialCard({ ...(plain as object), title: "Run" } as never)).toBe(false);
  });
  it("never lets a send in the person's name, an admin's card or a team memory into a bulk answer", () => {
    expect(inboxSpecialCard({ ...(plain as object), outboundRequest: { tool: "send_email", app: null } } as never)).toBe(true);
    expect(inboxSpecialCard({ ...(plain as object), adminApproval: true } as never)).toBe(true);
    expect(inboxSpecialCard({ ...(plain as object), teamMemoryRequest: { section: "s", entryId: "e" } } as never)).toBe(true);
  });
});

describe("the Journal and Tester cette règle (2026-10-26)", () => {
  it("reads the person's journal over 7 or 30 days, 7 by default", async () => {
    expect((await get("/api/approvals/journal")).body.days).toBe(7);
    expect((await get("/api/approvals/journal?days=30")).body.days).toBe(30);
    expect((await get("/api/approvals/journal?days=999")).body.days).toBe(7);
    expect(journalDaysAsked).toEqual([7, 30, 7]);
    person = null;
    expect((await get("/api/approvals/journal")).status).toBe(403);
  });

  it("tests a draft rule, saving nothing, and refuses a malformed one", async () => {
    const test = async (body: unknown) => {
      const res = await fetch(`${base}/api/approvals/journal/test`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: res.status, body: await res.json() as any };
    };
    const ok = await test({ rule: { when: "supprimer des fichiers", behavior: "deny", botId: null, riskScope: [] } });
    expect(ok.status).toBe(200);
    expect(testedDrafts).toEqual([{ when: "supprimer des fichiers", behavior: "deny", botId: null, riskScope: [] }]);
    expect((await test({ rule: { when: "", behavior: "deny" } })).status).toBe(400);
    expect((await test({ rule: { when: "x", behavior: "maybe" } })).status).toBe(400);
    expect((await test({ rule: { when: "x", behavior: "allow", riskScope: ["everything"] } })).status).toBe(400);
    expect((await test({ rule: { when: "x", behavior: "allow", botId: "../etc" } })).status).toBe(400);
    expect(testedDrafts).toHaveLength(1);
  });
});

// #3471: a question in words (an input request, a hand-off's or a routine
// run's card) is skipped through the same route, never marked answered.
describe("POST /api/approvals/handled with skip", () => {
  const handled = async (body: unknown) => {
    const res = await fetch(`${base}/api/approvals/handled`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() as any };
  };
  it("skips the card instead of marking it handled", async () => {
    const reply = await handled({ botId: "b1", threadId: "t1", messageId: "m1", skip: true });
    expect(reply).toEqual({ status: 200, body: { ok: true, outcome: "skipped" } });
    expect(settledCalls).toEqual([{ messageId: "m1", how: "skipped" }]);
  });
  it("says gone for a card already closed", async () => {
    expect((await handled({ botId: "b1", threadId: "t1", messageId: "gone", skip: true })).status).toBe(404);
  });
  it("marks handled without skip, through the same settle (#3543)", async () => {
    expect(await handled({ botId: "b1", threadId: "t1", messageId: "m2" })).toEqual({ status: 200, body: { ok: true, outcome: "handled" } });
    expect(settledCalls).toEqual([{ messageId: "m2", how: "handled" }]);
  });
  it("settles as answered once the person's words went to the work", async () => {
    expect((await handled({ botId: "b1", threadId: "t1", messageId: "m3", answered: true })).body).toEqual({ ok: true, outcome: "answered" });
    expect(settledCalls).toEqual([{ messageId: "m3", how: "answered" }]);
  });
  // #4440: a routine run's form answered in words from the pinned card is
  // drawn answered with those words
  it("carries the person's words with an answer, never with a skip", async () => {
    expect((await handled({ botId: "b1", threadId: "t1", messageId: "m4", answered: true, answer: "  Post the first one  " })).body).toEqual({ ok: true, outcome: "answered" });
    expect((await handled({ botId: "b1", threadId: "t1", messageId: "m5", skip: true, answer: "ignored" })).body).toEqual({ ok: true, outcome: "skipped" });
    expect(settledCalls).toEqual([{ messageId: "m4", how: "answered", answer: "Post the first one" }, { messageId: "m5", how: "skipped" }]);
  });
});

// #4233 (Q5): what the signal gate held reaches Today even with no brief,
// as one group, cleared once the person has read it.
describe("held signals on Today (#4233)", () => {
  const read = async (body: unknown) => {
    const res = await fetch(`${base}/api/approvals/held/read`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() as any };
  };
  it("serves what waited with the Today list, the person's own only", async () => {
    gate.decide({ personId: "pr_ada", kind: "routine", title: "Backup", body: "Two jobs failed", botId: "b1", threadId: "t1" });
    gate.decide({ personId: "pr_bob", kind: "routine", title: "Not Ada's" });
    const { body } = await get("/api/approvals");
    expect(body.held).toEqual([expect.objectContaining({ title: "Backup", body: "Two jobs failed", botId: "b1", botName: "Nova", threadId: "t1" })]);
    // reading the list again does not clear it: the person has not seen it yet
    expect((await get("/api/approvals")).body.held).toHaveLength(1);
  });
  it("clears what was read, keeps what came after, and leaves nothing for the brief to repeat", async () => {
    gate.decide({ personId: "pr_ada", kind: "routine", title: "First" });
    const shown = (await get("/api/approvals")).body.held as Array<{ at: number }>;
    gateNow += 10_000;
    gate.decide({ personId: "pr_ada", kind: "routine", title: "Second" });
    expect(await read({ upTo: shown[shown.length - 1]!.at })).toEqual({ status: 200, body: { ok: true, cleared: 1 } });
    expect(((await get("/api/approvals")).body.held as Array<{ title: string }>).map((item) => item.title)).toEqual(["Second"]);
    expect(gate.takeHeld("pr_ada").map((item) => item.title)).toEqual(["Second"]);
  });
  it("refuses a read without a time, and a caller that is no person", async () => {
    expect((await read({})).status).toBe(400);
    person = null;
    expect((await read({ upTo: 1 })).status).toBe(403);
  });
});

it("ignores an eligible team request for one person and restores it without settling it", async () => {
  pending = [entry("team-request", { scope: "team" })];
  const setIgnored = async (ignored: boolean, requestId = "team-request") => (await fetch(`${base}/api/approvals/ignored`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ threadId: "t1", requestId, ignored }),
  })).status;
  expect(await setIgnored(true, "foreign-request")).toBe(404);
  expect(await setIgnored(true)).toBe(200);
  expect(await setIgnored(true)).toBe(200);
  expect((await get("/api/approvals?count=1")).body).toEqual({ count: 0 });
  expect((await get("/api/approvals?waiting=1")).body).toMatchObject({ pending: [], waiting: [] });
  expect((await get("/api/approvals")).body).not.toHaveProperty("ignored");
  expect((await get("/api/approvals?ignored=1")).body.ignored).toEqual(pending);
  person = "pr_beck";
  expect((await get("/api/approvals?count=1")).body).toEqual({ count: 1 });
  expect((await get("/api/approvals?ignored=1")).body).toMatchObject({ pending, ignored: [] });
  person = "pr_ada";
  expect(await setIgnored(false)).toBe(200);
  expect((await get("/api/approvals?count=1")).body).toEqual({ count: 1 });
  expect((await get("/api/approvals?ignored=1")).body).toMatchObject({ pending, ignored: [] });
  expect(answered).toEqual([]);
});

it("drops an ignored key once the request is no longer open", async () => {
  const store = new PersonSettingsStore(settingsDir);
  const gone = inboxKey("t1", "answered");
  const open = inboxKey("t1", "r1");
  store.setIgnoredApproval("pr_ada", gone, true);
  store.setIgnoredApproval("pr_ada", open, true);
  const body = (await get("/api/approvals?ignored=1")).body;
  expect(body.ignored.map((row: { key: string }) => row.key)).toEqual([open]);
  expect(store.get("pr_ada").ignoredApprovals).toEqual([open]);
});

// [D-20261211-016] a bot's refused engine access comes with the Inbox's own
// reads (the count the bell polls, the list), for the person whose access it
// is and for nobody else
describe("a bot's lost engine access with the Inbox's reads (D-20261211-016)", () => {
  const refused = (at: number) => ({ botId: "b2", cause: "plan_access" as const, engine: "engine-a", account: "acct", person: "pr_ada", at });
  const notice = { botId: "b2", botName: "Scout", cause: "plan_access", instanceId: "engine-a", engine: "Engine A", at: 10 };

  it("one refusal said three times is one notice, for the bot really stopped, with the count and with the list", async () => {
    pending = [];
    for (const at of [10, 20, 30]) lostBook.note(refused(at));
    expect((await get("/api/approvals?count=1")).body).toEqual({ count: 0, lostAccess: [notice] });
    expect((await get("/api/approvals")).body.lostAccess).toEqual([notice]);
  });

  it("another person never reads it", async () => {
    lostBook.note(refused(10));
    person = "pr_bob";
    expect((await get("/api/approvals?count=1")).body).not.toHaveProperty("lostAccess");
    expect((await get("/api/approvals")).body).not.toHaveProperty("lostAccess");
    person = null;
    expect((await get("/api/approvals?count=1")).status).toBe(403);
  });

  it("it leaves the reads when the access works again", async () => {
    lostBook.note(refused(10));
    lostBook.worksAgain("engine-a", "acct");
    expect((await get("/api/approvals?count=1")).body).not.toHaveProperty("lostAccess");
  });
});
