import type { WorkSource } from "../../shared/line-provenance.ts";
import { describe, expect, it } from "vitest";
import type { TurnFacts } from "../../shared/bot-act.ts";
import { SHOWN_ELSEWHERE } from "../approvals/aimed-answer.ts";
import { createBotActService, type BotActAnswerer, type PerformActor } from "./bot-act.ts";

const person = "person-1";

function facts(patch: Partial<TurnFacts> = {}): TurnFacts {
  return { automation: false, guest: false, requestUsable: true, senderUnproven: false, provenPerson: person, sharedServer: false, ...patch };
}

function harness(options: { mode?: "ask" | "edits" | "auto" | "full" | "custom"; session?: { id: string; scopes: Array<"admin" | "client"> } | null; routeStatus?: (path: string) => number; writes?: () => WorkSource | undefined; markActSend?: (sendId: string) => void; onRoute?: (body: unknown) => void; ownerScopes?: (key: string) => Array<"admin" | "client"> | null; permits?: (key: string, method: string, path: string) => boolean; kept?: "unproven" | "ordinary" | "outside"; saves?: true } = {}) {
  const performed: Array<{ actor: PerformActor; method?: string; path?: string }> = [];
  const writes: unknown[] = [];
  const broadcasts: Array<{ audience: string; command: string; input: Record<string, unknown> }> = [];
  const cards: Array<{ requestId: string; summary: string; rule?: unknown; answered?: "allow" | "deny"; expired?: true; ruleSaved?: { id: string } }> = [];
  let seq = 0;
  let now = 0;
  const gate = { release: () => undefined as void, opened: Promise.resolve() };
  let holdPerform: { resolve: (value: { status: number; text: string }) => void } | null = null;
  const service = createBotActService({
    now: () => now,
    newId: () => `req-${++seq}`,
    neededScope: (_method, path) => path.startsWith("/api/admin") ? "admin" : "client",
    ...(options.markActSend ? { markActSend: options.markActSend } : {}),
    ...(options.writes ? { writes: options.writes } : {}),
    operatorAudience: () => "operator",
    sessionForPerson: () => options.session === undefined ? { id: "wide", scopes: ["client"] } : options.session,
    ...(options.ownerScopes ? { ownerScopes: options.ownerScopes } : {}),
    ...(options.permits ? { permits: options.permits } : {}),
    // a saved Always allow that answers at once; one kept from an unproven request's card is narrowed to that very one
    // "outside": a rule of their own turns that says it answers a text too, which it then narrows the same way
    ...(options.kept ? { actRule: () => ({ id: "rule-1", ...(options.kept === "outside" ? { wider: true as const } : {}) }), narrowRule: (_threadId, candidate) => options.kept === "ordinary" ? candidate : { ...candidate, from: "unproven" as const } } : {}),
    ...(options.saves ? { saveActRule: ({ candidate }) => ({ saved: { id: "rule-1", behavior: "allow" as const, description: candidate.description } }) } : {}),
    async performRoute(actor, target, _confirmed, _maxChars, says) {
      writes.push(says);
      performed.push({ actor, method: target.method, path: target.path });
      options.onRoute?.(target.body);
      if (holdPerform) return new Promise((resolve) => { holdPerform = { resolve }; });
      const status = options.routeStatus?.(target.path) ?? 200;
      return { status, text: status < 400 ? "ok" : "This bot is not yours." };
    },
    broadcastUi: (audience, command, input) => { broadcasts.push({ audience, command, input }); },
    postCard: (input) => {
      cards.push({ requestId: input.requestId, summary: input.summary, ...(input.planned ? { planned: true } : {}), ...(input.rule ? { rule: input.rule } : {}), ...(input.makesTheirs ? { makesTheirs: true } : {}) });
      return { messageId: `m-${input.requestId}` };
    },
    cardLine: (_threadId, target) => JSON.stringify(target.kind === "ui" ? target.input : target.body ?? null).replace(/^[[{]/, "Says "),
    patchCard: (_threadId, messageId, patch) => {
      const card = cards.find((item) => `m-${item.requestId}` === messageId);
      if (card) Object.assign(card, patch);
    },
    findCard: (_threadId, requestId) => {
      const card = cards.find((item) => item.requestId === requestId);
      return card ? { messageId: `m-${card.requestId}`, answered: card.answered, expired: card.expired } : null;
    },
  });
  const answerer = (patch: Partial<Extract<BotActAnswerer, { kind: "session" }>> = {}): BotActAnswerer => ({
    kind: "session", personKey: person, sessionId: "phone", scopes: ["client"], admin: false, ...patch,
  });
  return { service, performed, writes, broadcasts, cards, answerer, setNow: (value: number) => { now = value; }, armHold: () => { holdPerform = { resolve: () => undefined }; }, holdPerform: () => holdPerform, gate };
}

describe("bot act", () => {
  it("names the rule kept by Always allow on the settled card, and none after Allow once (D-20261226-002)", async () => {
    for (const rule of ["allow", undefined] as const) {
      const { service, cards, answerer } = harness({ saves: true });
      await service.handle({ facts: facts(), raw: { method: "POST", path: "/api/bots", body: { name: "Echo" } }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "ask" });
      const settled = await service.confirm({ threadId: "t", requestId: cards[0]!.requestId, behavior: "allow", answerer: answerer(), sharedServer: false, ...(rule ? { rule } : {}) });
      expect(settled).toMatchObject({ handled: true, status: 200 });
      expect(cards[0]).toMatchObject({ answered: "allow" });
      expect(cards[0]!.ruleSaved?.id).toBe(rule ? "rule-1" : undefined);
    }
  });

  it("refuses a member an admin route and performs a route they may read as their session", async () => {
    const { service, performed } = harness();
    const refused = await service.handle({ facts: facts(), raw: { method: "POST", path: "/api/admin/settings" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" });
    expect(refused.status).toBe(403);
    expect(String(refused.body.error)).toMatch(/^This person cannot call that route\. This refusal is final: do not retry this call/);
    expect(performed).toEqual([]);
    const allowed = await service.handle({ facts: facts(), raw: { method: "GET", path: "/api/bots" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "ask" });
    expect(allowed.status).toBe(200);
    expect(allowed.body).toMatchObject({ text: "ok", status: 200 });
    expect(performed).toEqual([{ actor: { kind: "person", sessionId: "wide", personKey: person, scopes: ["client"] }, method: "GET", path: "/api/bots" }]);
  });

  it("#1098: a change to rules or permissions offers Always allow too; only an explicit noRule offers none", async () => {
    const { service, cards } = harness();
    const base = { facts: facts(), target: { kind: "route" as const, method: "PATCH", path: "/api/bots/b2" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green" };
    const rule = { tool: "sagax_settings" as const, scope: { setting: "bot.title" }, description: "Title" };
    await service.handlePlanned({ ...base, plan: { effect: "hold", summary: "a", stepUpClasses: ["rule-change"], rule } });
    await service.handlePlanned({ ...base, plan: { effect: "hold", summary: "b", stepUpClasses: [], rule, noRule: true } });
    await service.handlePlanned({ ...base, plan: { effect: "hold", summary: "c", stepUpClasses: [], rule } });
    expect(cards.map((card) => Boolean(card.rule))).toEqual([true, false, true]);
  });

  it("holds a write until the answering session allows it, and a deny does not perform", async () => {
    const { service, performed, cards, answerer } = harness();
    const held = await service.handle({ facts: facts(), raw: { method: "POST", path: "/api/bots", body: { name: "Bea" } }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "ask" });
    expect(held.status).toBe(200);
    expect(held.body.held).toBe(true);
    expect(String(held.body.text)).toContain("POST /api/bots");
    expect(String(held.body.text)).not.toContain("Bea");
    expect(cards[0]?.summary).toBe("POST /api/bots");
    const denied = await service.confirm({ threadId: "t", requestId: "other", behavior: "deny", answerer: answerer(), sharedServer: false });
    expect(denied).toEqual({ handled: false });
    const requestId = cards[0]!.requestId;
    const deny = await service.confirm({ threadId: "t", requestId, behavior: "deny", answerer: answerer(), sharedServer: false });
    expect(deny).toEqual({ handled: true, status: 200, body: { ok: true, outcome: "rejected" } });
    expect(performed).toEqual([]);
    expect(cards[0]?.answered).toBe("deny");

    const again = await service.handle({ facts: facts(), raw: { method: "POST", path: "/api/bots", body: { name: "Bea" } }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "ask" });
    expect(again.body.held).toBe(true);
    const id = cards[1]!.requestId;
    const allowed = await service.confirm({ threadId: "t", requestId: id, behavior: "allow", answerer: answerer({ sessionId: "phone" }), sharedServer: false });
    expect(allowed).toEqual({ handled: true, status: 200, body: { ok: true, outcome: "allowed-once" } });
    expect(performed[0]?.actor).toMatchObject({ kind: "person", sessionId: "phone" });
    expect(cards[1]?.answered).toBe("allow");
  });

  it("does not run an admin write from a narrower session of the same person", async () => {
    const box = harness({ session: { id: "wide", scopes: ["admin", "client"] } });
    const held = await box.service.handle({ facts: facts(), raw: { method: "POST", path: "/api/admin/settings", body: { a: 1 } }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "ask" });
    expect(held.body.held).toBe(true);
    const refused = await box.service.confirm({ threadId: "t", requestId: box.cards[0]!.requestId, behavior: "allow", answerer: box.answerer({ scopes: ["client"], admin: false }), sharedServer: false });
    expect(refused).toMatchObject({ handled: true, status: 403 });
    expect(box.performed).toEqual([]);
    expect(box.cards[0]?.answered).toBeUndefined();
  });

  it("runs an own-environment write in auto, holds one that reaches others, runs an ordinary write in full, and refuses unproven turns", async () => {
    const { service, performed } = harness({ mode: "auto" });
    const own = await service.handle({ facts: facts(), raw: { method: "POST", path: "/api/bots", body: { name: "Bea" } }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "auto" });
    expect(own.status).toBe(200);
    expect(own.body.held).toBeUndefined();
    expect(performed).toHaveLength(1);
    const held = await service.handle({ facts: facts(), raw: { method: "POST", path: "/api/groups", body: { name: "team" } }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "auto" });
    expect(held.status).toBe(200);
    expect(held.body.held).toBe(true);
    expect(performed).toHaveLength(1);
    const full = harness({ mode: "full" });
    const ran = await full.service.handle({ facts: facts(), raw: { method: "POST", path: "/api/bots", body: { name: "Bea" } }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" });
    expect(ran.status).toBe(200);
    expect(full.performed).toHaveLength(1);
    const escalated = await full.service.handle({ facts: facts(), raw: { ui: "decideRequest", input: { threadId: "t2", requestId: "r1", behavior: "allow" } }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" });
    expect(escalated.status).toBe(403);
    expect(full.performed).toHaveLength(1);
    // widening who gets a bot's team-memory cards waits on a card at every
    // level, even Full; narrowing to private is an ordinary write
    const widened = await full.service.handle({ facts: facts(), raw: { method: "PATCH", path: "/api/bots/b1", body: { teamMemorySharing: "shared" } }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" });
    expect(widened.status).toBe(200);
    expect(widened.body.held).toBe(true);
    expect(full.cards).toHaveLength(1);
    expect(full.performed).toHaveLength(1);
    const narrowed = await full.service.handle({ facts: facts(), raw: { method: "PATCH", path: "/api/bots/b1", body: { teamMemorySharing: "private" } }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" });
    expect(narrowed.status).toBe(200);
    expect(narrowed.body.held).toBeUndefined();
    expect(full.performed).toHaveLength(2);
    for (const reason of [
      { automation: true, sharedServer: true },
      { guest: true },
      { requestUsable: false },
      { senderUnproven: true },
    ] as const) {
      const refused = await service.handle({ facts: facts(reason), raw: { method: "GET", path: "/api/bots" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" });
      expect(refused.status, JSON.stringify(reason)).toBe(403);
    }
    expect(performed).toHaveLength(1);
    const missing = harness({ session: null });
    const gone = await missing.service.handle({ facts: facts(), raw: { method: "GET", path: "/api/bots" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" });
    expect(gone).toMatchObject({ status: 403 });
  });

  it("#2701: a routine acts for its owner, signed in or not, and as the operator on a personal server", async () => {
    const signedIn = harness();
    const live = await signedIn.service.handle({ facts: facts({ automation: true, sharedServer: true, provenPerson: null, routineOwner: "owner-1" }), raw: { method: "GET", path: "/api/bots" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" });
    expect(live.status).toBe(200);
    expect(signedIn.performed[0]?.actor).toMatchObject({ kind: "person", personKey: "owner-1", sessionId: "wide", routine: true });
    const away = harness({ session: null });
    const out = await away.service.handle({ facts: facts({ automation: true, sharedServer: true, provenPerson: null, routineOwner: "owner-1" }), raw: { method: "GET", path: "/api/bots" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" });
    expect(out.status).toBe(200);
    expect(away.performed[0]?.actor).toEqual({ kind: "person", sessionId: "", personKey: "owner-1", scopes: ["client"], routine: true });
    const admin = await away.service.handle({ facts: facts({ automation: true, sharedServer: true, provenPerson: null, routineOwner: "owner-1" }), raw: { method: "POST", path: "/api/admin/settings" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" });
    expect(admin.status).toBe(403);
    expect(String(admin.body.error)).toContain("This refusal is final: do not retry this call");
    const solo = harness();
    const desk = await solo.service.handle({ facts: facts({ automation: true, provenPerson: null }), raw: { method: "GET", path: "/api/bots" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" });
    expect(desk.status).toBe(200);
    expect(solo.performed[0]?.actor).toEqual({ kind: "operator" });
  });

  it("#3091: a signed-out owner's routine keeps the owner's own standing and permissions, and a refusal is final", async () => {
    const routine = facts({ automation: true, sharedServer: true, provenPerson: null, routineOwner: "owner-1" });
    const base = { facts: routine, threadId: "t", botId: "b", botName: "Ada", botColor: "green" };
    const plan = { effect: "run" as const, summary: "Read a setting", stepUpClasses: [] };
    // an organization admin's routine is not narrowed to client
    const admin = harness({ session: null, ownerScopes: () => ["admin", "client"] });
    const read = await admin.service.handlePlanned({ ...base, target: { kind: "route", method: "GET", path: "/api/admin/settings" }, plan });
    expect(read.status).toBe(200);
    expect(admin.performed[0]?.actor).toEqual({ kind: "person", sessionId: "", personKey: "owner-1", scopes: ["admin", "client"], routine: true });
    // a member's routine calls an admin route one of their permissions opens
    const member = harness({ session: null, ownerScopes: () => ["client"], permits: (_key, _method, path) => path === "/api/admin/skills" });
    const opened = await member.service.handlePlanned({ ...base, target: { kind: "route", method: "GET", path: "/api/admin/skills" }, plan });
    expect(opened.status).toBe(200);
    expect(member.performed[0]?.actor).toMatchObject({ scopes: ["client"], routine: true });
    // what stays admin (the organization, other people) is refused once, as final
    const closed = await member.service.handlePlanned({ ...base, target: { kind: "route", method: "PUT", path: "/api/admin/settings" }, plan });
    expect(closed.status).toBe(403);
    expect(String(closed.body.error)).toContain("needs an administrator of the organization");
    expect(String(closed.body.error)).toContain("This refusal is final: do not retry this call");
    expect(member.performed).toHaveLength(1);
  });

  it("in auto, runs a write on the person's own bot and the route still refuses another person's bot", async () => {
    const box = harness({ mode: "auto", routeStatus: (path) => path.startsWith("/api/bots/bob-bot") ? 403 : 200 });
    const own = await box.service.handle({ facts: facts(), raw: { method: "PATCH", path: "/api/bots/alice-bot", body: { name: "Bea" } }, threadId: "t", botId: "alice-bot", botName: "Ada", botColor: "green", mode: "auto" });
    expect(own.status).toBe(200);
    expect(own.body.held).toBeUndefined();
    const other = await box.service.handle({ facts: facts(), raw: { method: "PATCH", path: "/api/bots/bob-bot", body: { name: "Bea" } }, threadId: "t", botId: "alice-bot", botName: "Ada", botColor: "green", mode: "auto" });
    expect(other.status).toBe(403);
    expect(other.body.held).toBeUndefined();
    expect(box.cards).toHaveLength(0);
  });

  it("acts as the desktop owner only when the turn is unproven on a personal server", async () => {
    const personal = harness();
    const ran = await personal.service.handle({ facts: facts({ provenPerson: null }), raw: { method: "GET", path: "/api/admin/settings" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "ask" });
    expect(ran.status).toBe(200);
    expect(personal.performed[0]?.actor).toEqual({ kind: "operator" });
    const shared = harness();
    const refused = await shared.service.handle({ facts: facts({ provenPerson: null, sharedServer: true }), raw: { method: "GET", path: "/api/bots" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" });
    expect(refused.status).toBe(403);
    expect(shared.performed).toEqual([]);
  });

  it("refuses /api/internal and an internal frame, and broadcasts a screen change to that person", async () => {
    const { service, broadcasts, performed } = harness();
    expect((await service.handle({ facts: facts(), raw: { method: "GET", path: "/api/internal/agents" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" })).status).toBe(400);
    expect((await service.handle({ facts: facts(), raw: { ui: "hydrate" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" })).status).toBe(400);
    const screen = await service.handle({ facts: facts(), raw: { ui: "showTeamMap" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "ask" });
    expect(screen).toMatchObject({ status: 200, body: { text: "Done.", status: 200 } });
    expect(broadcasts).toEqual([{ audience: person, command: "showTeamMap", input: {} }]);
    expect(performed).toEqual([]);
  });

  it("lets the owner allow an operator action, and refuses a member or a service", async () => {
    const box = harness();
    await box.service.handle({ facts: facts({ provenPerson: null }), raw: { method: "POST", path: "/api/admin/settings", body: { a: 1 } }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "ask" });
    const id = box.cards[0]!.requestId;
    const member = await box.service.confirm({ threadId: "t", requestId: id, behavior: "allow", answerer: box.answerer(), sharedServer: false });
    expect(member).toMatchObject({ status: 403 });
    const service = await box.service.confirm({ threadId: "t", requestId: id, behavior: "allow", answerer: { kind: "service" }, sharedServer: false });
    expect(service).toMatchObject({ status: 403 });
    const shared = await box.service.confirm({ threadId: "t", requestId: id, behavior: "allow", answerer: { kind: "operator" }, sharedServer: true });
    expect(shared).toMatchObject({ status: 403 });
    expect(box.performed).toEqual([]);
    const admin = await box.service.confirm({
      threadId: "t", requestId: id, behavior: "allow", sharedServer: false,
      answerer: { kind: "session", personKey: "admin-person", sessionId: "admin-device", scopes: ["admin"], admin: true },
    });
    expect(admin).toMatchObject({ status: 200 });
    expect(box.performed[0]?.actor).toMatchObject({ kind: "person", sessionId: "admin-device" });

    await box.service.handle({ facts: facts({ provenPerson: null }), raw: { ui: "showChat" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "ask" });
    expect(box.broadcasts.at(-1)?.audience).toBe("operator");
  });

  it("answers only allow or deny, expires a stale card, and does not run twice", async () => {
    const box = harness();
    await box.service.handle({ facts: facts(), raw: { method: "POST", path: "/api/bots" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "ask" });
    const id = box.cards[0]!.requestId;
    const answered = await box.service.confirm({ threadId: "t", requestId: id, behavior: "answer", answerer: box.answerer(), sharedServer: false });
    expect(answered).toMatchObject({ status: 400 });
    expect(box.cards[0]?.answered).toBeUndefined();
    box.setNow(25 * 60 * 60 * 1000);
    const expired = await box.service.confirm({ threadId: "t", requestId: id, behavior: "allow", answerer: box.answerer(), sharedServer: false });
    expect(expired).toMatchObject({ status: 409 });
    expect(box.cards[0]?.expired).toBe(true);
    expect(box.performed).toEqual([]);
  });

  it("stops at 32 waiting actions", async () => {
    const box = harness();
    for (let i = 0; i < 32; i += 1) {
      const held = await box.service.handle({ facts: facts(), raw: { method: "POST", path: "/api/bots" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "ask" });
      expect(held.body.held).toBe(true);
    }
    const blocked = await box.service.handle({ facts: facts(), raw: { method: "POST", path: "/api/bots" }, threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "ask" });
    expect(blocked.status).toBe(429);
  });
});

describe("a bot's act line is never the person's answer (0.8.46)", () => {
  // 2026-11-04: another bot's act sent a line, as the person, into work
  // parked on the person's question; the runtime took it as their answer.
  // The send still goes through, unchanged but for a send id the runtime
  // knows is the bot's (no refusal, no pre-check).
  const base = { facts: facts(), threadId: "t", botId: "b", botName: "Ada", botColor: "green", mode: "full" as const };
  it("tags a screen send with a known send id and still sends it", async () => {
    const marked: string[] = [];
    const { service, broadcasts } = harness({ markActSend: (id) => marked.push(id) });
    const sent = await service.handle({ ...base, raw: { ui: "send", input: { botId: "waiting-bot", threadId: "work-1", text: "Oui." } } });
    expect(sent.status).toBe(200);
    expect(broadcasts).toHaveLength(1);
    expect(broadcasts[0]!.command).toBe("send");
    expect(broadcasts[0]!.input).toMatchObject({ botId: "waiting-bot", threadId: "work-1", text: "Oui.", sendId: marked[0] });
    expect(marked[0]).toMatch(/^[A-Za-z0-9_-]{16,80}$/);
  });
  it("keeps the bot's own send id and marks it", async () => {
    const marked: string[] = [];
    const { service, broadcasts } = harness({ markActSend: (id) => marked.push(id) });
    await service.handle({ ...base, raw: { ui: "send", input: { botId: "waiting-bot", text: "Oui.", sendId: "bot-chosen-send-id-01" } } });
    expect(marked).toEqual(["bot-chosen-send-id-01"]);
    expect(broadcasts[0]!.input.sendId).toBe("bot-chosen-send-id-01");
  });
  it("tags a message route send and leaves other acts alone", async () => {
    const marked: string[] = [];
    const bodies: unknown[] = [];
    const { service } = harness({ markActSend: (id) => marked.push(id), onRoute: (body) => bodies.push(body) });
    await service.handle({ ...base, raw: { method: "POST", path: "/api/bots/waiting-bot/messages", body: { threadId: "work-1", text: "Oui." } } });
    await service.handle({ ...base, raw: { method: "POST", path: "/api/bots", body: { name: "Bea" } } });
    expect(marked).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ threadId: "work-1", text: "Oui.", sendId: marked[0] });
    expect(bodies[1]).toEqual({ name: "Bea" });
  });
  it("hands on whose words its turn answers, as they were when it asked", async () => {
    let turn: `unproven:${string}` | undefined;
    const h = harness({ writes: () => turn });
    const send = { method: "POST", path: "/api/bots/quill/messages", body: { text: "Tidy up.", typed: true } };
    await h.service.handle({ ...base, raw: send });
    turn = "unproven:text-a";
    await h.service.handle({ ...base, raw: send });
    expect(h.writes).toEqual(["handed", "unproven:text-a"]);
    // the card is answered once that turn is over, and another one is hers
    await h.service.handle({ ...base, mode: "ask", raw: send });
    turn = undefined;
    const [card] = h.cards;
    expect((await h.service.confirm({ threadId: "t", requestId: card!.requestId, behavior: "allow", answerer: h.answerer(), sharedServer: true })).handled).toBe(true);
    expect(h.writes.at(-1)).toBe("unproven:text-a");
    // the same for a setting it plans
    await h.service.handlePlanned({ ...base, target: { kind: "route", method: "PATCH", path: "/api/bots/b2" }, plan: { effect: "run", summary: "a", stepUpClasses: [] } });
    expect(h.writes.at(-1)).toBe("handed");
  });

  it("a line nothing proves is the person's is sent by the server, never by the person's open windows", async () => {
    const bodies: unknown[] = [];
    const h = harness({ writes: () => "unproven:text-a", onRoute: (body) => bodies.push(body) });
    await h.service.handle({ ...base, raw: { ui: "send", input: { botId: "quill", threadId: "t-1", text: "Tidy up." } } });
    await h.service.handle({ ...base, raw: { ui: "sendGroup", input: { groupId: "room", text: "Tidy up.", mode: "chat" } } });
    await h.service.handle({ ...base, raw: { ui: "editMessage", input: { botId: "quill", messageId: "m-1", text: "Tidy up." } } });
    expect(h.performed.map(({ method, path }) => `${method} ${path}`)).toEqual(["POST /api/bots/quill/messages", "POST /api/groups/room/messages", "POST /api/bots/quill/messages/m-1/edit"]);
    expect(bodies).toEqual([expect.objectContaining({ text: "Tidy up.", threadId: "t-1" }), expect.objectContaining({ text: "Tidy up.", mode: "chat" }), expect.objectContaining({ text: "Tidy up." })]);
    expect(h.writes).toEqual(Array(3).fill("unproven:text-a"));
    // so is a routine, which works later
    h.performed.length = 0;
    for (const raw of [{ ui: "createRoutine", input: { input: { name: "Night work" } } }, { ui: "updateRoutine", input: { routineId: "r-1", patch: { prompt: "Tidy up." } } }, { ui: "runRoutine", input: { routineId: "r-1" } }, { ui: "deleteRoutine", input: { routineId: "r-1" } }]) await h.service.handle({ ...base, raw });
    expect(h.performed.map(({ method, path }) => `${method} ${path}`)).toEqual(["POST /api/routines", "PATCH /api/routines/r-1", "POST /api/routines/r-1/run", "DELETE /api/routines/r-1"]);
    expect(bodies.slice(3)).toEqual([{ name: "Night work" }, { prompt: "Tidy up." }, {}, undefined]);
    // a screen that writes nothing still goes to the windows
    await h.service.handle({ ...base, raw: { ui: "showChat", input: {} } });
    expect(h.broadcasts.map(({ command }) => command)).toEqual(["showChat"]);
    // and her own does
    const own = harness({});
    await own.service.handle({ ...base, raw: { ui: "createRoutine", input: { input: { name: "Night work" } } } });
    expect([own.performed, own.broadcasts.map(({ command }) => command)]).toEqual([[], ["createRoutine"]]);
  });

  it("what she allows on a card that says it whole and acts later is sent as her word; anything else as the turn asked", async () => {
    const TEXT = "unproven:text-a" as const;
    const routine = { method: "POST", path: "/api/routines", body: { name: "Night work", prompt: "Tidy up." } };
    const cases: Array<[Record<string, unknown>, string]> = [
      [routine, "handed"],
      [{ method: "PATCH", path: "/api/routines/r-1", body: { prompt: "Tidy up." } }, "handed"],
      [{ ui: "createRoutine", input: { input: { name: "Night work" } } }, "handed"],
      [{ method: "POST", path: "/api/groups/room/messages", body: { text: "Tidy up.", mode: "goal" } }, "handed"],
      [{ ui: "sendGroup", input: { groupId: "room", text: "Tidy up.", mode: "goal" } }, "handed"],
      [{ method: "POST", path: "/api/groups/room/scheduled-messages", body: { text: "Tidy up.", at: 1 } }, "handed"],
      [{ method: "POST", path: "/api/routines", body: { name: "Night work", prompt: "Use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 now." } }, TEXT],
      [{ method: "POST", path: "/api/routines/r-1/run" }, TEXT],
      [{ method: "DELETE", path: "/api/routines/r-1" }, TEXT],
      [{ method: "POST", path: "/api/groups/room/messages", body: { text: "Tidy up." } }, TEXT],
      [{ method: "POST", path: "/api/bots/quill/messages", body: { text: "Tidy up." } }, TEXT],
      [{ method: "POST", path: "/api/webhooks", body: { name: "In", prompt: "Tidy up." } }, TEXT],
    ];
    for (const [raw, says] of cases) {
      const h = harness({ writes: () => TEXT });
      await h.service.handle({ ...base, mode: "ask", raw });
      expect(h.writes, "nothing before her yes").toEqual([]);
      await h.service.confirm({ threadId: base.threadId, requestId: h.cards[0]!.requestId, behavior: "allow", answerer: h.answerer(), sharedServer: false });
      expect([h.writes, h.broadcasts], JSON.stringify(raw)).toEqual([[says], []]);
    }
    // her "always" for that very request is that yes again; a rule kept on an ordinary turn read none of this one
    for (const [kept, says] of [["unproven", "handed"], ["ordinary", TEXT]] as const) {
      const h = harness({ writes: () => TEXT, kept });
      await h.service.handle({ ...base, mode: "ask", raw: routine });
      expect([h.writes, h.cards], kept).toEqual([[says], []]);
    }
    // with no card, nothing was allowed
    const free = harness({ writes: () => "unproven" });
    await free.service.handle({ ...base, mode: "full", raw: routine });
    expect(free.writes).toEqual(["unproven"]);
  });

  it("a card says that her yes makes its words hers only when they are not hers yet, and when it can", async () => {
    const drawn = async (writes: "unproven:text-a" | "unproven" | undefined, raw: Record<string, unknown>) => {
      const h = harness({ writes: () => writes });
      await h.service.handle({ ...base, mode: "ask", raw });
      return "makesTheirs" in h.cards[0]!;
    };
    const routine = { method: "POST", path: "/api/routines", body: { name: "Night work", prompt: "Tidy up." } };
    expect([await drawn("unproven:text-a", routine), await drawn("unproven", routine), await drawn(undefined, routine)]).toEqual([true, true, false]);
    expect([await drawn("unproven:text-a", { method: "POST", path: "/api/bots", body: { name: "Bea" } }), await drawn("unproven:text-a", { ...routine, body: { ...routine.body, prompt: "Tidy\u202e up." } })]).toEqual([false, false]);
  });

  it("her yes makes hers only what the card showed her, where she answered", async () => {
    const TEXT = "unproven:text-a" as const;
    const asked = async (prompt: string, shown?: number, body: Record<string, unknown> = {}) => {
      const h = harness({ writes: () => TEXT });
      await h.service.handle({ ...base, mode: "ask", raw: { method: "POST", path: "/api/routines", body: { name: "Night work", prompt, ...body } } });
      const { status } = (await h.service.confirm({ threadId: base.threadId, requestId: h.cards[0]!.requestId, behavior: "allow", answerer: h.answerer(), sharedServer: false, ...(shown === undefined ? {} : { shown }) })) as { status: number };
      expect(status, "it goes through either way").toBe(200);
      return h.writes.at(-1);
    };
    const long = "Read the reports and say what changed. ".repeat(20);
    expect([await asked("Tidy up.", Infinity), await asked("Tidy up.")]).toEqual(["handed", "handed"]);
    expect([await asked(long, Infinity), await asked(long, SHOWN_ELSEWHERE), await asked(long), await asked("Tidy up.", 0)]).toEqual(["handed", TEXT, TEXT, TEXT]);
    // a line break is a layout, what nobody sees is not, wherever it is; an emoji's joiner is part of a sign
    expect([await asked("Tidy up.\nThen say so. 👩‍💻", Infinity), await asked("Tidy\u202e up.", Infinity), await asked("Tidy\u200b up.", Infinity), await asked("Tidy up.", Infinity, { goal: { text: "All\u2066 done" } })]).toEqual(["handed", TEXT, TEXT, TEXT]);
    // "always" says nothing of where she gave it
    const kept = harness({ writes: () => TEXT, kept: "unproven" });
    await kept.service.handle({ ...base, mode: "ask", raw: { method: "POST", path: "/api/routines", body: { name: "Night work", prompt: long } } });
    expect(kept.writes).toEqual([TEXT]);
    // kept on the card of that very request, its start is hers; a rule of her own turns that answers a text too lets it
    // through with no card and showed her none of it (M-20261224-016)
    const short = { method: "POST", path: "/api/routines", body: { name: "Night work", prompt: "Tidy up." } };
    await kept.service.handle({ ...base, mode: "ask", raw: short });
    expect(kept.writes.at(-1)).toBe("handed");
    const wider = harness({ writes: () => TEXT, kept: "outside" });
    expect((await wider.service.handle({ ...base, mode: "ask", raw: short })).status).toBe(200);
    expect([wider.cards, wider.writes]).toEqual([[], [TEXT]]);
  });

  it("refuses a button pressed for a text before a card is drawn, and for nobody else; a setting's card is its own", async () => {
    const press = { method: "POST", path: "/api/bots/quill/messages", body: { widgetAction: { ref: "ok" } } };
    const text = harness({ writes: () => "unproven:text-a" });
    expect((await text.service.handle({ ...base, mode: "ask", raw: press })).status).toBe(400);
    expect([text.cards, text.performed]).toEqual([[], []]);
    for (const writes of [undefined, "unproven"] as const) {
      const h = harness({ writes: () => writes });
      expect((await h.service.handle({ ...base, mode: "ask", raw: press })).body.held).toBe(true);
    }
    await text.service.handle({ ...base, mode: "ask", raw: { method: "POST", path: "/api/bots", body: { name: "Bea" } } });
    await text.service.handlePlanned({ ...base, target: { kind: "route", method: "PATCH", path: "/api/bots/b2" }, plan: { effect: "hold", summary: "a", stepUpClasses: [] } });
    expect(text.cards.map((card) => "planned" in card)).toEqual([false, true]);
  });
});
