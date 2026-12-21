// The owner's own text keeps the saved secrets on the fallback path, for the
// run it started and for that run alone: the real relay route, the real
// trigger queue (WebhookManager), the real run queue (RoutineManager), the
// wiring of `ingest`, the real admission step (start-turn-prepare-claim.ts),
// the real wakes (background result, delegation), the real late card answer
// and the real secrets verdict. A turn has the secrets only when it carries
// the run itself: nothing is inherited from the conversation or from the
// request before it. Fake values only.
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { ConsoleAssertion } from "../auth/oidc-rp.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { botmailSecretsConfined, createBotmailConfined } from "../index-leaves/botmailConfined.ts";
import { createDeliverLateQuestionAnswer } from "../index-leaves/deliverLateQuestionAnswer.ts";
import { createDeliverMcpResult } from "../index-leaves/deliverMcpResult.ts";
import type { DirectRequestOwner } from "../index-leaves/directTurnRecords.ts";
import { createDispatchDelegationWake } from "../index-leaves/dispatchDelegationWake.ts";
import { createStartOrQueueDirectMessageNow } from "../index-leaves/startOrQueueDirectMessageNow.ts";
import { SendSequencer } from "../messages/send-idempotency.ts";
import { continuedConversation } from "../routines/routine-same-conversation.ts";
import type { RoutineRun } from "../routines/routine-run-types.ts";
import { RoutineManager } from "../routines/routines.ts";
import { WebhookManager } from "../triggers/webhooks.ts";
import { createPrepareClaimStartTurn } from "../turns/start-turn-prepare-claim.ts";
import { cardAnswerRun, cardRuns, carriedRoutineRun, turnRoutineRun } from "../turns/turn-routine-run.ts";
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
let requests: Map<string, DirectRequestOwner>;
let host: Record<string, any>;
/** The options each conversation's turn under way was started with. */
let turnOptions: Map<string, Record<string, any>>;
let lines = 0;

/** Answers any read or call with itself: the parts of a host these tests do not look at. */
const anything: any = new Proxy(function () {}, { get: (_t, key) => (key === Symbol.toPrimitive ? () => "" : anything), apply: () => anything });
let claim: ReturnType<typeof createPrepareClaimStartTurn>;

/** startTurn as far as its admission: the real claim step records the request. */
async function startTurn(botId: string, _text: string, opts: Record<string, any>): Promise<void> {
  const threadId = opts.threadId as string;
  claim({
    threadId, botId, bot: { id: botId, computer: "off" }, task: {}, warmOnly: false, commsDepth: 0,
    speaker: opts.speaker ?? { origin: "owner-routine" }, userMessage: { id: `line-${++lines}`, at: lines }, text: "work", opts,
  } as never);
  turnOptions.set(threadId, opts);
}
/** A wake that carries nothing: an agent's reply, a nudge, a restart resume, a cloud agent's end. */
const bareWake = (threadId: string, extra: Record<string, unknown> = {}) => startTurn("bot_abc", "Continue.", { threadId, cardContinuation: true, ...extra });
const deliverMcpResult = createDeliverMcpResult({ exists: () => true, busy: () => false, startTurn });
/** start-turn-dispatch.ts, word for word: the result of a background tool
 * wakes the conversation with the run its own turn was started with. */
const backgroundWakeOfTurn = (threadId: string): ((text: string) => void) =>
  deliverMcpResult.bind(null, "bot_abc", threadId, undefined as never, turnOptions.get(threadId)?.routineRunId);
const delegationWake = createDispatchDelegationWake(() => ({
  store: { taskByThread: () => ({}) }, routineDelegationCanResume: () => true, delegationWakeBudget: { tryAcquire: () => true },
  isUnattended: () => true, startTurn,
}));

/** The cards of the conversations, and the person's late answer to one:
 * the real late delivery, an ordinary line of the person. */
let cards: Array<{ id: string; card: Record<string, any> }>;
const leaf: Record<string, any> = {
  store: {
    groupByThread: () => null, taskByThread: () => ({}), messagesFor: () => cards,
    patchMessage: (_thread: string, id: string, patch: object) => { const row = cards.find((one) => one.id === id); return row ? Object.assign(row, patch) : undefined; },
  },
  sendSequencer: new SendSequencer(), messageSender: () => undefined, usageTriggerFor: () => undefined, cfg: {},
  get routines() { return routines; },
  admit: () => ({ action: "start" }), botAtThreadCapacity: () => false, threadBusy: () => false, activeGroupTurnForBot: () => null,
  parksBehindCoordination: () => false, hasQueuedSteeredMessages: () => false, isShuttingDown: () => false,
  startTurn,
};
leaf.startOrQueueDirectMessage = createStartOrQueueDirectMessageNow(() => leaf);
const deliverLateAnswer = createDeliverLateQuestionAnswer(() => leaf);
const session = (principalId: string): RequestAuth => ({ kind: "session", session: { id: `s-${principalId}`, principalId } }) as never;
/** The turn under way raises a card (request-opened-present.ts, word for word). */
function raiseCard(threadId: string): { id: string; card: Record<string, any> } {
  const message = { id: `card-${cards.length + 1}`, card: { requestId: `req-${cards.length + 1}` } };
  cards.push(message);
  cardRuns.raised(threadId, message.id, host.directRequestOwners.get(threadId)?.routineRunId);
  return message;
}
const answerCard = (threadId: string, card: { id: string; card: Record<string, any> }, person: string) =>
  deliverLateAnswer(session(person), threadId, card.card.requestId, "Yes", card, { id: "bot_abc", name: "Helper" });

function build(): void {
  dir = mkdtempSync(join(tmpdir(), "owner-text-secrets-"));
  botOwner = OWNER; secretsOf = OWNER; awaiting = null; busy = false; tasks = 0;
  requests = new Map(); turnOptions = new Map(); cards = [];
  const held: Record<string, unknown> = { directRequestOwners: requests, routineLineage: () => false, IDENTITY: { kind: "perspicax" } };
  claim = createPrepareClaimStartTurn(new Proxy(held, { get: (target, key: string) => (key in target ? target[key] : anything) }) as never);
  routines = new RoutineManager({
    file: join(dir, "routines.json"), emit: () => {}, botState: () => "ready",
    createTask: () => ({ threadId: `thread-${++tasks}` }),
    // The run queue's own start (server/index.ts): the turn carries its run.
    startTurn: async (botId: string, threadId: string, prompt: string, _runOn: string, trigger: string, _fail: unknown, run?: RoutineRun) =>
      startTurn(botId, prompt, { threadId, automationSource: trigger, ...(run ? { routineRunId: run.id } : {}) }),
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
/** The turn under way ends with its card still open: its run waits. */
async function holdOnCard(threadId: string): Promise<void> {
  awaiting = "Waiting for your answer";
  runtime(threadId, { type: "turn.completed", ok: true });
  awaiting = null;
}
/** The continuations of a turn that is not the owner's run's: all refused. */
async function continuations(threadId: string, backgroundWake: (text: string) => void): Promise<void> {
  backgroundWake("The export is ready.");
  expect(secretsRefused(threadId)).toBe(true);
  delegationWake("bot_abc", threadId, "Teammate");
  expect(secretsRefused(threadId)).toBe(true);
  await bareWake(threadId);
  expect(secretsRefused(threadId)).toBe(true);
}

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
    expect(secretsRefused(thread)).toBe(false);
    // The owner's run asks the owner something and holds on the card.
    const card = raiseCard(thread);
    await holdOnCard(thread);
    expect(run(mine.id)).toMatchObject({ status: "waiting", ownerSender: OWNER });

    const theirs = await text(otherText());
    await routines.tick();
    // Both runs are active on the one conversation; the turn is the other sender's.
    expect(run(theirs.id)).toMatchObject({ status: "running", threadId: thread });
    expect(run(mine.id).threadId).toBe(thread);
    expect(turnRoutineRun(host as never, thread)?.id).toBe(theirs.id);
    expect(host.botmailConfined(thread)).toBe(true);
    expect(secretsRefused(thread)).toBe(true);
    // Every continuation of the other sender's turn: its background result
    // (it carries that turn's own run), its delegation, a nudge.
    const theirWake = backgroundWakeOfTurn(thread);
    const theirCard = raiseCard(thread);
    await continuations(thread, theirWake);
    // A card the other sender's turn raised belongs to that run, whoever answers it.
    await answerCard(thread, theirCard, OWNER);
    expect(secretsRefused(thread)).toBe(true);

    // The owner answers the card of their own run: that turn carries the run.
    await answerCard(thread, card, OWNER);
    expect(turnRoutineRun(host as never, thread)?.id).toBe(mine.id);
    expect(secretsRefused(thread)).toBe(false);
  });

  it("the reverse order: another sender's run waits, the owner's run takes the conversation; a wake that carries no run gets none", async () => {
    phoneTrigger({ sameConversation: true });
    const theirs = await text(otherText());
    await routines.tick();
    const thread = run(theirs.id).threadId!;
    const theirRequest = requests.get(thread)!.messageId;
    const theirWake = backgroundWakeOfTurn(thread);
    const theirCard = raiseCard(thread);
    expect(secretsRefused(thread)).toBe(true);
    await holdOnCard(thread);

    const mine = await text(ownerText());
    await routines.tick();
    expect(run(mine.id)).toMatchObject({ status: "running", threadId: thread, ownerSender: OWNER });
    expect(turnRoutineRun(host as never, thread)?.id).toBe(mine.id);
    expect(secretsRefused(thread)).toBe(false);
    const ownRequest = requests.get(thread)!.messageId;

    // The owner's run is still listed active on the conversation. A wake of
    // the other run's work carries no run, or the other run: none of them
    // is the owner's run's turn, with or without the request it names.
    await continuations(thread, theirWake);
    for (const requestMessageId of [ownRequest, theirRequest]) {
      await bareWake(thread, { requestMessageId });
      expect(secretsRefused(thread)).toBe(true);
    }
    // The other run's card, answered by the owner: still that run's.
    await answerCard(thread, theirCard, OWNER);
    expect(secretsRefused(thread)).toBe(true);
    expect(run(mine.id).status).toBe("running");
  });

  it("the owner's own turn hands its run to the continuations it made itself, and to no other", async () => {
    phoneTrigger();
    const mine = await text(ownerText());
    await routines.tick();
    const thread = run(mine.id).threadId!;
    const ownWake = backgroundWakeOfTurn(thread);
    const card = raiseCard(thread);
    const second = raiseCard(thread);
    await holdOnCard(thread);
    expect(run(mine.id).status).toBe("waiting");

    // Its background result wakes the conversation with its run.
    ownWake("The export is ready.");
    expect(turnRoutineRun(host as never, thread)?.id).toBe(mine.id);
    expect(secretsRefused(thread)).toBe(false);
    // The bot changes owner meanwhile: refused.
    botOwner = "pr_new";
    expect(secretsRefused(thread)).toBe(true);
    botOwner = OWNER;

    // Closed: a wake that carries no run, the run's own delegation wake included.
    await bareWake(thread);
    expect(secretsRefused(thread)).toBe(true);
    delegationWake("bot_abc", thread, "Teammate", undefined, mine.id);
    expect(secretsRefused(thread)).toBe(true);

    // Its card answered by someone who is not the proved owner: refused.
    await answerCard(thread, second, "pr_other");
    expect(requests.get(thread)!.routineRunId).toBeUndefined();
    expect(secretsRefused(thread)).toBe(true);
    // Answered by the owner: the turn is an ordinary line that carries the card's run.
    await answerCard(thread, card, OWNER);
    expect(turnOptions.get(thread)).not.toHaveProperty("cardContinuation");
    expect(turnRoutineRun(host as never, thread)?.id).toBe(mine.id);
    expect(secretsRefused(thread)).toBe(false);

    // Once the run has ended, nothing it handed out opens anything.
    runtime(thread, { type: "turn.completed", ok: true });
    expect(run(mine.id).status).toBe("completed");
    ownWake("A late result.");
    expect(requests.get(thread)!.routineRunId).toBe(mine.id);
    expect(turnRoutineRun(host as never, thread)).toBeNull();
    expect(cardAnswerRun(host as never, thread, card.id, OWNER)).toBeUndefined();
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

describe("the run a turn carries", () => {
  it("is the id the turn was started with itself, and nothing else", () => {
    expect(carriedRoutineRun("run-1")).toBe("run-1");
    for (const none of [undefined, null, "", "  ", 7, { id: "run-1" }]) expect(carriedRoutineRun(none)).toBeUndefined();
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
