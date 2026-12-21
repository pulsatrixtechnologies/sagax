// The owner's own text keeps the saved secrets on the fallback path, for the
// run it started and for that run alone: the real relay route, the real
// trigger queue (WebhookManager), the real run queue (RoutineManager), the
// wiring of `ingest` and the real secrets verdict. The turn's admission
// (start-turn-prepare-claim.ts) is stood in by the run queue's startTurn,
// which records the run with the conversation's request the same way.
// Fake values only.
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { ConsoleAssertion } from "../auth/oidc-rp.ts";
import { botmailSecretsConfined, createBotmailConfined } from "../index-leaves/botmailConfined.ts";
import { continuedConversation } from "../routines/routine-same-conversation.ts";
import type { RoutineRun } from "../routines/routine-run-types.ts";
import { RoutineManager } from "../routines/routines.ts";
import { WebhookManager } from "../triggers/webhooks.ts";
import { requestRoutineRun, turnRoutineRun } from "../turns/turn-routine-run.ts";
import { TELEPHONY_PATH, createBotInboundTelephonyRoute, provedOwnerSender, type TelephonyRouteDeps } from "./bot-inbound-telephony.ts";

const ORIGIN = "https://sagax.example";
const OWNER = "pr_owner";
const assertions = new Map<string, ConsoleAssertion>();
function token(sub: string, body: string): string {
  const id = `tok${assertions.size + 1}`;
  assertions.set(id, {
    iss: "https://px.example.test", sub, jti: `jti-${String(assertions.size).padStart(12, "0")}`, iat: 0, exp: Math.floor(Date.now() / 1000) + 60,
    serverId: "srv", role: "employee", teams: [], actor: "perspicax-voice", bodySha256: createHash("sha256").update(body).digest("hex"),
  });
  return id;
}

let dir = "";
let routines: RoutineManager;
let hooks: WebhookManager;
let botOwner = OWNER;
let secretsOf = OWNER;
let awaiting: string | null = null;
let busy = false;
let tasks = 0;
let events = 0;
/** The conversation's current request, as the turn's admission records it. */
let requests: Map<string, { messageId: string; routineRunId?: string }>;
let host: Record<string, any>;

/** A fresh turn the run queue starts: its request carries its run. */
function admitRunTurn(threadId: string, run: RoutineRun | undefined): void {
  const routineRunId = requestRoutineRun({ started: run?.id, continues: false, previous: requests.get(threadId)?.routineRunId });
  requests.set(threadId, { messageId: `m-${++events}`, ...(routineRunId ? { routineRunId } : {}) });
}
/** A card answer: the turn continues the request the card belongs to. */
function admitCardAnswer(threadId: string, cardRequest: string): void {
  const previous = requests.get(threadId);
  const routineRunId = requestRoutineRun({ continues: previous?.messageId === cardRequest, previous: previous?.routineRunId });
  requests.set(threadId, { messageId: cardRequest, ...(routineRunId ? { routineRunId } : {}) });
}

function build(): void {
  dir = mkdtempSync(join(tmpdir(), "owner-text-secrets-"));
  botOwner = OWNER; secretsOf = OWNER; awaiting = null; busy = false; tasks = 0;
  requests = new Map();
  routines = new RoutineManager({
    file: join(dir, "routines.json"), emit: () => {}, botState: () => "ready",
    createTask: () => ({ threadId: `thread-${++tasks}` }),
    startTurn: async (_botId: string, threadId: string, _prompt: string, _runOn: string, _trigger: string, _fail: unknown, run?: RoutineRun) => admitRunTurn(threadId, run),
    interruptTurn: async () => {},
    joinConversation: (run: RoutineRun) => (run.sameConversation ? continuedConversation(routines.listRuns(), run, () => true) : null),
    threadBusy: () => busy,
    awaitsPerson: () => awaiting,
  } as never);
  hooks = new WebhookManager({
    file: join(dir, "webhooks.json"), botState: () => "ready",
    enqueue: (input: never) => routines.enqueueWebhook(input),
    findRun: (hookId: string, deliveryId: string) => routines.webhookRunReceipt(hookId, deliveryId),
  } as never);
  host = {
    activeRoutineRunForThread: (threadId: string) => {
      const run = routines.runForThread(threadId);
      return run && ["running", "waiting"].includes(run.status) ? run : null;
    },
    botForThread: (id: string) => ({ id }),
    approvalModeFor: () => "ask",
    orgDeniesFull: () => false,
    supportsApprovalMode: () => true,
    routineOwnerAuthorizationFor: () => false,
    webhooks: hooks,
    routines,
    directRequestOwners: requests,
    store: { bot: (id: string) => ({ id }) },
    vaultPrincipalForThread: () => secretsOf,
    effectiveBotOwner: () => botOwner,
  };
  host.botmailConfined = createBotmailConfined(() => host);
}

// The wiring of server/index.ts, word for word.
const ingest: TelephonyRouteDeps["ingest"] = (id, event, key, ownerSender) =>
  provedOwnerSender(hooks.ingest(id, event, key), ownerSender, (runId, owner) => routines?.proveOwnerSender(runId, owner));

const deps = {
  identity: () => "perspicax",
  publicOrigin: () => ORIGIN,
  linkServerId: () => "srv",
  verify: async (bearer: string) => {
    const found = assertions.get(bearer);
    if (!found) throw new Error("The assertion does not verify.");
    return found;
  },
  bot: (id: string) => (id === "bot_abc" ? { id, name: "Helper" } : null),
  owner: () => ({ principalId: botOwner, sub: "u_123", active: true }),
  triggers: (botId: string) => hooks.list().filter((hook) => hook.enabled && hook.botId === botId && hook.source?.type === "telephony").map((hook) => hook.id),
  ingest,
  // The owner's conversation turn cannot start: the text falls back to the phone triggers.
  ownText: async () => false,
  record: () => {},
} as unknown as TelephonyRouteDeps;

let server: Server;
let base = "";
beforeAll(async () => {
  const handle = createBotInboundTelephonyRoute(deps);
  server = createServer(async (req, res) => {
    if (!(await handle(req, res, new URL(req.url ?? "/", "http://localhost")))) { res.writeHead(418); res.end(); }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
beforeEach(build);
afterEach(() => { routines.stop?.(); rmSync(dir, { recursive: true, force: true }); });

const ownerText = (extra: Record<string, unknown> = {}) => ({
  contract: "perspicax-voice/1", event: "sms", eventId: `sms:SM${String(++events).padStart(32, "0")}`, receivedAt: "2026-10-26T14:05:09Z",
  line: { id: "line_1", number: "+15145550199" }, from: "+15145550100", authenticated: true, sender: "owner_mobile",
  person: { id: "u_123", name: "Alex Example" }, content: { trust: "caller", text: "Fais le suivi." }, botId: "bot_abc",
  directives: { thirdPartyCall: "card", clientPhoneSource: "psa_contact" }, ...extra,
});
const otherText = () => ownerText({ sender: "allowlisted", from: "+15145550177", person: undefined, authenticated: false, content: { trust: "caller", text: "Bonjour." } });
async function post(body: unknown): Promise<{ status: number; body: any }> {
  const text = JSON.stringify(body);
  const res = await fetch(`${base}${TELEPHONY_PATH}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token("u_123", text)}` }, body: text });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const phoneTrigger = (extra: Record<string, unknown> = {}) =>
  hooks.create({ name: "Line", prompt: "Handle it.", botId: "bot_abc", enabled: true, source: { type: "telephony", events: [], filters: {} }, ...extra } as never);
const runtime = (threadId: string, rest: Record<string, unknown>) =>
  routines.handleRuntimeEvent({ eventId: `e-${++events}`, provider: "fake", threadId, createdAt: new Date().toISOString(), ...rest } as never);
const run = (id: string) => routines.listRuns().find((one) => one.id === id)!;
/** Sends a text through the route and returns the run it queued. */
async function text(body: unknown): Promise<RoutineRun> {
  const before = new Set(routines.listRuns().map((one) => one.id));
  expect((await post(body)).body).toMatchObject({ delivered: 1 });
  return routines.listRuns().find((one) => !before.has(one.id))!;
}
const secretsRefused = (threadId: string) => botmailSecretsConfined(host, threadId);

describe("the owner's own text keeps the saved secrets for the run it started, and for that run alone", () => {
  it("the run of the owner's signed text keeps them; a run another sender's text started does not", async () => {
    phoneTrigger();
    const mine = await text(ownerText());
    expect(mine.ownerSender).toBe(OWNER);
    await routines.tick();
    const thread = run(mine.id).threadId!;
    expect(host.botmailConfined(thread)).toBe(true);
    expect(secretsRefused(thread)).toBe(false);
    // The bot changes owner while the run works.
    botOwner = "pr_new";
    expect(secretsRefused(thread)).toBe(true);
    botOwner = OWNER;
    // The run would read another person's secrets.
    secretsOf = "pr_other";
    expect(secretsRefused(thread)).toBe(true);
    secretsOf = OWNER;
    runtime(thread, { type: "turn.completed", ok: true });
    // Its turn is over: the request it left behind opens nothing.
    expect(run(mine.id).status).toBe("completed");
    expect(turnRoutineRun(host as never, thread)).toBeNull();

    const theirs = await text(otherText());
    expect(theirs.ownerSender).toBeUndefined();
    await routines.tick();
    const other = run(theirs.id).threadId!;
    expect(host.botmailConfined(other)).toBe(true);
    expect(secretsRefused(other)).toBe(true);
  });

  it("one conversation kept by the trigger: the owner's run waits on a card, another sender's run works there and gets none", async () => {
    phoneTrigger({ sameConversation: true });
    const mine = await text(ownerText());
    await routines.tick();
    const thread = run(mine.id).threadId!;
    const cardRequest = requests.get(thread)!.messageId;
    expect(secretsRefused(thread)).toBe(false);
    // The owner's run asks the owner something and holds on the card.
    awaiting = "Waiting for your answer";
    runtime(thread, { type: "turn.completed", ok: true });
    awaiting = null;
    expect(run(mine.id)).toMatchObject({ status: "waiting", ownerSender: OWNER });

    const theirs = await text(otherText());
    await routines.tick();
    // Both runs are active on the one conversation; the turn is the other sender's.
    expect(run(theirs.id)).toMatchObject({ status: "running", threadId: thread });
    expect(run(mine.id).threadId).toBe(thread);
    expect(turnRoutineRun(host as never, thread)?.id).toBe(theirs.id);
    expect(host.botmailConfined(thread)).toBe(true);
    expect(secretsRefused(thread)).toBe(true);

    // The card of the owner's run is answered after another request took the
    // conversation: that turn is not provably the owner's run's, so it is refused.
    admitCardAnswer(thread, cardRequest);
    expect(turnRoutineRun(host as never, thread)).toBeNull();
    expect(secretsRefused(thread)).toBe(true);
  });

  it("the reverse order: another sender's run waits on a card, the owner's run works there and keeps them; the other run's next turn gets none", async () => {
    phoneTrigger({ sameConversation: true });
    const theirs = await text(otherText());
    await routines.tick();
    const thread = run(theirs.id).threadId!;
    const cardRequest = requests.get(thread)!.messageId;
    expect(secretsRefused(thread)).toBe(true);
    awaiting = "Waiting for your answer";
    runtime(thread, { type: "turn.completed", ok: true });
    awaiting = null;

    const mine = await text(ownerText());
    await routines.tick();
    expect(run(mine.id)).toMatchObject({ status: "running", threadId: thread, ownerSender: OWNER });
    expect(turnRoutineRun(host as never, thread)?.id).toBe(mine.id);
    expect(secretsRefused(thread)).toBe(false);

    // The other run's card is answered: its next turn is not the owner's run's.
    admitCardAnswer(thread, cardRequest);
    expect(secretsRefused(thread)).toBe(true);
  });

  it("a card answered in the owner's run continues that run: it keeps them", async () => {
    phoneTrigger();
    const mine = await text(ownerText());
    await routines.tick();
    const thread = run(mine.id).threadId!;
    awaiting = "Waiting for your answer";
    runtime(thread, { type: "turn.completed", ok: true });
    awaiting = null;
    admitCardAnswer(thread, requests.get(thread)!.messageId);
    expect(turnRoutineRun(host as never, thread)?.id).toBe(mine.id);
    expect(secretsRefused(thread)).toBe(false);
  });

  it("a run that already started takes no proof: the wiring proves a queued run only", async () => {
    phoneTrigger({ sameConversation: true });
    const theirs = await text(otherText());
    await routines.tick();
    const thread = run(theirs.id).threadId!;
    expect(run(theirs.id).status).toBe("running");
    expect(routines.proveOwnerSender(theirs.id, OWNER)).toBe(false);
    expect(run(theirs.id).ownerSender).toBeUndefined();
    expect(secretsRefused(thread)).toBe(true);
    // The same once it waits, and once it has ended.
    awaiting = "Waiting for your answer";
    runtime(thread, { type: "turn.completed", ok: true });
    awaiting = null;
    expect(run(theirs.id).status).toBe("waiting");
    expect(routines.proveOwnerSender(theirs.id, OWNER)).toBe(false);
    runtime(thread, { type: "turn.completed", ok: true });
    expect(run(theirs.id).status).toBe("completed");
    expect(routines.proveOwnerSender(theirs.id, OWNER)).toBe(false);
    expect(run(theirs.id).ownerSender).toBeUndefined();
  });
});

describe("the run a request belongs to", () => {
  it("is the run that starts the turn, kept by a continuation of the same request alone", () => {
    expect(requestRoutineRun({ started: "run-1", continues: false })).toBe("run-1");
    expect(requestRoutineRun({ started: "run-2", continues: true, previous: "run-1" })).toBe("run-2");
    expect(requestRoutineRun({ continues: true, previous: "run-1" })).toBe("run-1");
    expect(requestRoutineRun({ continues: false, previous: "run-1" })).toBeUndefined();
    expect(requestRoutineRun({ continues: true })).toBeUndefined();
  });

  it("is read only while that run is active on that conversation", () => {
    const held: RoutineRun[] = [{ id: "run-1", threadId: "t1", status: "running" } as RoutineRun];
    const reads = (owner: { routineRunId?: string } | undefined) =>
      turnRoutineRun({ directRequestOwners: { get: () => owner }, routines: { listRuns: () => held } }, "t1")?.id ?? null;
    expect(reads({ routineRunId: "run-1" })).toBe("run-1");
    expect(reads({})).toBeNull();
    expect(reads(undefined)).toBeNull();
    expect(reads({ routineRunId: "run-9" })).toBeNull();
    held[0] = { ...held[0]!, status: "waiting" };
    expect(reads({ routineRunId: "run-1" })).toBe("run-1");
    for (const status of ["queued", "completed", "failed", "cancelled"] as const) {
      held[0] = { ...held[0]!, status: status as RoutineRun["status"] };
      expect(reads({ routineRunId: "run-1" })).toBeNull();
    }
    held[0] = { ...held[0]!, status: "running", threadId: "t2" };
    expect(reads({ routineRunId: "run-1" })).toBeNull();
  });
});
