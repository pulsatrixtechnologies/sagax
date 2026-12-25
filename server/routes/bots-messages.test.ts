// Characterization of the B3 bots-messages routes moved out of server/index.ts
// (#1388): browser live/action and messages(/guarded), queue, edit, respond,
// interrupt. Auth gate already ran; fake deps cover PASS, refusals, and
// happy paths.
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import {
  createBotsMessagesRoutes,
  type BotsMessagesRouteDeps,
} from "./bots-messages.ts";
import { PASS, type RouteContext } from "./table.ts";
import type { Message } from "../store.ts";
import { postDocumentForm } from "../widgets/document-form.ts";
import { postQuiz } from "../widgets/quiz.ts";
import { postComparison, settleColumn } from "../widgets/comparison.ts";
import { comparisonLabels } from "../../shared/widget-comparison.ts";
import { widgetActions } from "../../shared/widget.ts";

type Sent = { status: number; body: unknown };

const bot = {
  id: "b1",
  name: "Ada",
  threadId: "t1",
  browser: true,
  browserProfile: undefined,
  busy: false,
  ownerUserId: "pr_owner",
} as const;

const sessionOwner: RequestAuth = {
  kind: "session",
  via: "cookie",
  scopes: ["client"],
  session: {
    id: "s1",
    label: "web",
    scopes: ["client"],
    createdAt: 0,
    expiresAt: 0,
    lastUsedAt: 0,
    principalId: "pr_owner",
  } as never,
};

function baseDeps(over: Partial<BotsMessagesRouteDeps> = {}): BotsMessagesRouteDeps {
  return {
    store: {
      bot: (id: string) => (id === "b1" ? { ...bot } : null),
      bots: [{ ...bot }],
      botByThread: (tid: string) => (tid === "t1" ? { ...bot } : null),
      groupByThread: () => null,
      messagesFor: () => [],
      appendMessage: (_t: string, message: Record<string, unknown>) => ({ id: "m1", ...message }),
      activeLeaf: () => null,
      patchMessage: () => ({ id: "m1" }),
      projectBotForTask: () => ({ ...bot }),
      taskByThread: () => ({ threadId: "t1", title: "Chat" }),
    },
    cfg: { profile: { name: "Ann" }, features: { browser: true } },
    IDENTITY: { kind: "solo" },
    HOSTED_WORKSPACE: false,
    DESKTOP_MANAGED: false,
    workspaceAccess: null,
    sessions: { isLive: () => true },
    viewerBotLevel: () => "owner",
    orgAdminCaller: () => false,
    browserIntegration: vi.fn(async () => null),
    browserLive: { open: vi.fn(), action: vi.fn() },
    currentBrowserSession: () => "sess-1",
    requirePinnedClientThread: () => undefined,
    startTurn: vi.fn(),
    startOrQueueDirectMessage: vi.fn(async () => ({ status: 200, body: { ok: true } })),
    startParallelTask: vi.fn(),
    startDuplexCallTurn: vi.fn(),
    stopDirectThreadByPerson: vi.fn(async () => undefined),
    stopParallelTask: vi.fn(async () => ({ ok: true })),
    threadBusy: () => false,
    requestedTaskBot: () => ({ ...bot }),
    connectorThread: () => ({ bot: { id: "b1" } }),
    messageSender: () => undefined,
    actorPrincipalId: () => "pr_owner",
    misuseActor: () => ({ triage: false }),
    usageTriggerFor: () => undefined,
    sendSequencer: { run: async (_k: string, _f: string, work: () => Promise<unknown>) => work() },
    guardedSendSchema: { safeParse: () => ({ success: false }) },
    liveTurnByThread: { get: () => undefined },
    liveVoiceUtteranceByThread: { get: () => undefined },
    voiceCalls: { claimUtterance: () => null },
    routines: null,
    routableSteers: { forgetThread: () => undefined },
    drainQueuedSends: () => undefined,
    noteStreamSend: () => undefined,
    ...over,
  };
}

function call(
  deps: BotsMessagesRouteDeps,
  opts: { method?: string; path?: string; auth?: RequestAuth; body?: unknown; query?: string } = {},
) {
  const sent: Sent[] = [];
  const path = opts.path ?? "/api/bots/b1/messages";
  const url = new URL(`http://x${path}${opts.query ? `?${opts.query}` : ""}`);
  const route = createBotsMessagesRoutes(deps);
  return (async () => {
    const out = await route({
      req: { headers: {}, socket: { setTimeout: () => undefined } } as unknown as IncomingMessage,
      res: {
        setHeader: () => undefined,
        headersSent: false,
        writableEnded: false,
      } as unknown as ServerResponse,
      url,
      path: url.pathname,
      method: opts.method ?? "POST",
      auth: opts.auth ?? sessionOwner,
      json: ((_r, status, body) => { sent.push({ status, body }); }) as RouteContext["json"],
      readBody: (async () => opts.body ?? { text: "hi", threadId: "t1" }) as RouteContext["readBody"],
    });
    return { out, sent: sent[0] };
  })();
}

describe("createBotsMessagesRoutes", () => {
  describe("approval views in the human initiating chat", () => {
    function approvalDeps(over: Partial<BotsMessagesRouteDeps> = {}) {
      const sourceBot = { ...bot, id: "worker", threadId: "work", modelSelection: { instanceId: "claude", model: "fake" } };
      return baseDeps({
        originApprovals: { sourceFor: (threadId: string) => threadId === "t1" ? { threadId: "work", requestId: "request-1" } : null },
        store: { ...baseDeps().store, botByThread: (threadId: string) => threadId === "work" ? sourceBot : bot },
        botForThread: (_botId: string, threadId: string) => threadId === "work" ? sourceBot : bot,
        requestBehavior: (behavior: string) => behavior,
        stepUpGate: vi.fn(() => null), ruleManager: () => "pr_owner", stepUpAnswerOf: () => ({}),
        delegatedRequest: () => false, isConfidentialMemoryCard: () => false, isBotActCard: () => false,
        adminApprovalCheck: () => null, approvalAnswerRefusal: vi.fn(() => null), cardAnswerRefusal: () => null,
        saveOwnerRuleFromCard: vi.fn(() => null), answeringCardAs: async (_auth: unknown, _thread: string, _request: string, work: () => unknown) => work(),
        resolveAndSendTrust: () => false, resolveAndSendCwAction: () => false, resolveAndSendEmailDraft: () => false,
        resolveImessageCard: () => false, resolveAndSendMeeting: () => false, resolveAndSendPhoneCallConsent: () => false,
        answerRequest: vi.fn(async () => "allowed-once"),
        ...over,
      });
    }

    it.each(["/api/threads/work/respond", "/api/bots/worker/respond"])("%s checks access before reporting replacement", async path => {
      const answerNote = "Replaced by a newer question";
      const deps = approvalDeps({
        requestedTaskBot: () => ({ ...bot, id: "worker", threadId: "work" }),
        store: { ...baseDeps().store, messagesFor: () => [{ card: { requestId: "old", expired: true, answerNote } }] },
        cardAnswerRefusal: vi.fn().mockReturnValueOnce("Not addressed to you").mockReturnValue(null),
      });
      const body = { threadId: "work", requestId: "old", behavior: "answer" };
      expect((await call(deps, { path, body })).sent).toEqual({ status: 403, body: { error: "Not addressed to you" } });
      expect((await call(deps, { path, body })).sent).toEqual({ status: 409, body: { error: answerNote } });
      expect(deps.saveOwnerRuleFromCard).not.toHaveBeenCalled();
      expect(deps.answerRequest).not.toHaveBeenCalled();
    });

    it.each(["/api/threads/t1/respond", "/api/bots/b1/respond"])("%s answers through the original owner, key, rule and engine checks", async path => {
      const deps = approvalDeps();
      const result = await call(deps, { path, body: { threadId: "t1", requestId: "view-1", behavior: "allow", rule: "allow", stepUp: "signed-key" } });
      expect(result.sent).toEqual({ status: 200, body: { ok: true, outcome: "allowed-once" } });
      expect(deps.stepUpGate).toHaveBeenCalledWith("pr_owner", "work", "request-1", "allow", {}, "signed-key");
      expect(deps.approvalAnswerRefusal).toHaveBeenCalledWith(sessionOwner, "work", "request-1");
      expect(deps.saveOwnerRuleFromCard).toHaveBeenCalledWith(sessionOwner, "work", "request-1", "allow", "allow", undefined);
      expect(deps.answerRequest).toHaveBeenCalledOnce();
      // #4626: the answering person rides along, for a card kept across a restart
      expect(deps.answerRequest).toHaveBeenCalledWith("work", "claude", "request-1", "allow", undefined, { id: "worker", name: "Ada" }, false, false, sessionOwner);
    });

    it.each(["/api/threads/work/respond", "/api/bots/worker/respond"])("%s hands the card's print, sent back by the screen that showed it whole, to the routine card and to its rule", async path => {
      const print = "a1".repeat(32);
      const resolveAndSendRoutine = vi.fn((..._args: unknown[]) => true);
      const deps = approvalDeps({
        requestedTaskBot: () => ({ ...bot, id: "worker", threadId: "work" }),
        store: { ...baseDeps().store, bot: () => ({ ...bot, id: "worker" }), messagesFor: () => [{ from: { botId: "worker" }, card: { requestId: "request-1", routineRequest: { reviewFirst: true, shown: print } } }] },
        resolveAndSendRoutine, resolveAndSendTeamSetup: async () => false, teamSetupApplyRefusal: () => undefined,
        routineActor: () => ({ actorPrincipalId: "pr_owner" }), cloudOwnerSession: () => false, routineKeyReveal: () => undefined,
      });
      const body = { threadId: "work", requestId: "request-1", behavior: "allow", rule: "allow" };
      await call(deps, { path, body: { ...body, reviewedSha256: print } });
      await call(deps, { path, body });
      await call(deps, { path, body: { ...body, shown: 702 } });
      expect(resolveAndSendRoutine.mock.calls.map(([, answer]) => answer)).toEqual([
        expect.objectContaining({ botId: "worker", requestId: "request-1", behavior: "allow", actorPrincipalId: "pr_owner", reviewedSha256: print }),
        expect.objectContaining({ requestId: "request-1", reviewedSha256: undefined, shown: undefined }),
        expect.objectContaining({ requestId: "request-1", shown: 702 }),
      ]);
      expect(vi.mocked(deps.saveOwnerRuleFromCard).mock.calls.map((args: unknown[]) => args.slice(6))).toEqual([[print], [], [undefined, 702]]);
    });

    it.each(["/api/threads/work/respond", "/api/bots/worker/respond"])("%s hands what the answer says was shown to the card of an act", async path => {
      const settleBotActCard = vi.fn(async (..._args: unknown[]) => ({ status: 200, body: { ok: true } }));
      const deps = approvalDeps({ requestedTaskBot: () => ({ ...bot, id: "worker", threadId: "work" }), isBotActCard: () => true, settleBotActCard });
      for (const shown of [702, undefined]) await call(deps, { path, body: { threadId: "work", requestId: "request-1", behavior: "allow", shown } });
      expect(settleBotActCard.mock.calls.map((args) => args.at(6))).toEqual([702, undefined]);
    });

    it("a card in another chat never bypasses the source answerer or security key", async () => {
      const deps = approvalDeps({ approvalAnswerRefusal: () => "Only the original owner may answer." });
      const refused = await call(deps, { path: "/api/threads/t1/respond", body: { requestId: "request-1", behavior: "allow" } });
      expect(refused.sent?.status).toBe(403);
      expect(deps.saveOwnerRuleFromCard).not.toHaveBeenCalled();
      expect(deps.answerRequest).not.toHaveBeenCalled();
      deps.stepUpGate = () => ({ status: 403, body: { error: "A security key is required." } });
      const needsKey = await call(deps, { path: "/api/threads/t1/respond", body: { requestId: "request-1", behavior: "allow" } });
      expect(needsKey.sent).toEqual({ status: 403, body: { error: "A security key is required." } });
      expect(deps.answerRequest).not.toHaveBeenCalled();
    });

    it.each(["/api/threads/work/respond", "/api/bots/worker/respond"])("%s: a declined question is told in the person's language and never posted as their message (#2633, #2634)", async path => {
      const rows = [{ id: "q1", role: "bot", kind: "options", card: { requestId: "request-1", requestType: "question", title: "Your bot has a question", subtitle: "Quel créneau?", options: ["Lundi", "Mardi"] } }];
      const patched: Array<Record<string, unknown>> = [];
      const sourceBot = { ...bot, id: "worker", threadId: "work", modelSelection: { instanceId: "claude", model: "fake" } };
      const deps = approvalDeps({
        originApprovals: { sourceFor: () => null },
        store: {
          ...baseDeps().store,
          bot: (id: string) => (id === "worker" ? sourceBot : null),
          botByThread: () => sourceBot,
          messagesFor: () => rows,
          patchMessage: (_t: string, id: string, patch: { card: Record<string, unknown> }) => { patched.push({ id, ...patch.card }); rows[0]!.card = patch.card as never; return { id }; },
        },
        requestedTaskBot: () => sourceBot,
        answerRequest: vi.fn(async () => "unavailable"),
        deliverLateQuestionAnswer: vi.fn(async () => ({ queued: false })),
        questionDeclinedText: () => "La personne a refusé de répondre.",
        teamSetupApplyRefusal: () => null, cloudOwnerSession: () => null, commandRememberRefusal: () => null,
        resolveAndSendTeamSetup: () => false, resolveAndSendModel: () => false, resolveAndSendProfile: () => false, resolveAndSendRoutine: () => false, resolveAndSendRule: () => false,
        sendSkillResolution: () => false, resolveSkillRequest: () => null, routineActor: () => null, routineKeyReveal: () => false,
      });
      const result = await call(deps, { path, body: { threadId: "work", requestId: "request-1", behavior: "answer", message: "The person declined to answer this question from their AI client.", declined: true } });
      expect(result.sent).toEqual({ status: 200, body: { ok: true, outcome: "declined" } });
      expect(deps.answerRequest).toHaveBeenCalledWith("work", "claude", "request-1", "answer", "La personne a refusé de répondre.", expect.anything(), false, false, sessionOwner);
      // never a message under the person's name, never a new turn
      expect(deps.deliverLateQuestionAnswer).not.toHaveBeenCalled();
      expect(patched).toEqual([expect.objectContaining({ id: "q1", answered: "deny", dismissed: true })]);
      // a second decline finds the card closed
      const again = await call(deps, { path, body: { threadId: "work", requestId: "request-1", behavior: "answer", declined: true } });
      expect(again.sent?.status).toBe(409);
    });

    // A form a connected server asks for: the person's refusal reaches the
    // engine as a refusal, never as an answer whose words could fill a field.
    it.each(["/api/threads/work/respond", "/api/bots/worker/respond"])("%s: a declined form of a connected server is refused, never answered", async path => {
      const rows = [{ id: "q1", role: "bot", kind: "options", card: { requestId: "request-1", requestType: "question", personOnly: true, title: "Your bot has a question", subtitle: "demo: Account name", options: [] } }];
      const sourceBot = { ...bot, id: "worker", threadId: "work", modelSelection: { instanceId: "claude", model: "fake" } };
      const deps = approvalDeps({
        originApprovals: { sourceFor: () => null },
        store: { ...baseDeps().store, bot: (id: string) => (id === "worker" ? sourceBot : null), botByThread: () => sourceBot, messagesFor: () => rows },
        requestedTaskBot: () => sourceBot,
        answerRequest: vi.fn(async () => "rejected"),
        deliverLateQuestionAnswer: vi.fn(async () => ({ queued: false })),
        questionDeclinedText: () => "La personne a refusé de répondre.",
        teamSetupApplyRefusal: () => null, cloudOwnerSession: () => null, commandRememberRefusal: () => null,
        resolveAndSendTeamSetup: () => false, resolveAndSendModel: () => false, resolveAndSendProfile: () => false, resolveAndSendRoutine: () => false, resolveAndSendRule: () => false,
        sendSkillResolution: () => false, resolveSkillRequest: () => null, routineActor: () => null, routineKeyReveal: () => false,
      });
      const result = await call(deps, { path, body: { threadId: "work", requestId: "request-1", behavior: "answer", message: "The person declined to answer this question from their AI client.", declined: true } });
      expect(result.sent).toEqual({ status: 200, body: { ok: true, outcome: "rejected" } });
      expect(deps.answerRequest).toHaveBeenCalledOnce();
      expect(deps.answerRequest).toHaveBeenCalledWith("work", "claude", "request-1", "deny", "La personne a refusé de répondre.", expect.anything(), false, false, sessionOwner);
      expect(deps.deliverLateQuestionAnswer).not.toHaveBeenCalled();
    });

    // #5032: the engine's timer gave the model the no-answer note and let the
    // question go, its card still open: the person's answer reaches the bot
    // through the kept-card path, as their next message (#4626, #4947)
    it.each(["/api/threads/work/respond", "/api/bots/worker/respond"])("%s: the answer to a question the engine timed out reaches the bot as the person's next message", async path => {
      const rows = [{ id: "q1", role: "bot", kind: "options", card: { requestId: "request-1", requestType: "question", title: "Write these time entries?", options: ["Yes, all", "No"] } }];
      const sourceBot = { ...bot, id: "worker", threadId: "work", modelSelection: { instanceId: "claude", model: "fake" } };
      const deps = approvalDeps({
        originApprovals: { sourceFor: () => null },
        store: { ...baseDeps().store, bot: (id: string) => (id === "worker" ? sourceBot : null), botByThread: () => sourceBot, messagesFor: () => rows },
        requestedTaskBot: () => sourceBot,
        // the engine no longer holds the request once its timer ran out
        answerRequest: vi.fn(async () => "unavailable"),
        deliverLateQuestionAnswer: vi.fn(async () => ({ queued: false })),
        teamSetupApplyRefusal: () => null, cloudOwnerSession: () => null, commandRememberRefusal: () => null,
        resolveAndSendTeamSetup: () => false, resolveAndSendModel: () => false, resolveAndSendProfile: () => false, resolveAndSendRoutine: () => false, resolveAndSendRule: () => false,
        sendSkillResolution: () => false, resolveSkillRequest: () => null, routineActor: () => null, routineKeyReveal: () => false,
      });
      const result = await call(deps, { path, body: { threadId: "work", requestId: "request-1", behavior: "answer", message: "No" } });
      expect(result.sent).toEqual({ status: 200, body: { ok: true, outcome: "answered", late: true } });
      expect(deps.deliverLateQuestionAnswer).toHaveBeenCalledOnce();
      expect(deps.deliverLateQuestionAnswer).toHaveBeenCalledWith(sessionOwner, "work", "request-1", "No", rows[0], sourceBot, undefined, undefined, false);
    });

    // #3471: a skip is never a deny: the card closes as skipped through its
    // own path, no rule is saved and the engine is never answered allow
    it("a skip closes the card as skipped, saves no rule and answers nothing", async () => {
      const skipWaitingCard = vi.fn(async () => ({ status: 200, body: { ok: true, outcome: "skipped" } }));
      const deps = approvalDeps({ originApprovals: { sourceFor: () => null }, skipWaitingCard, commandRememberRefusal: () => null });
      const result = await call(deps, { path: "/api/threads/t1/respond", body: { requestId: "request-1", behavior: "deny", skip: true, rule: "deny" } });
      expect(result.sent).toEqual({ status: 200, body: { ok: true, outcome: "skipped" } });
      expect(skipWaitingCard).toHaveBeenCalledOnce();
      expect(skipWaitingCard).toHaveBeenCalledWith("t1", "request-1");
      expect(deps.saveOwnerRuleFromCard).not.toHaveBeenCalled();
      expect(deps.answerRequest).not.toHaveBeenCalled();
    });

    it("a settled or revoked view cannot save a rule or answer again", async () => {
      const deps = approvalDeps({ originApprovals: { sourceFor: () => false } });
      const result = await call(deps, { path: "/api/threads/t1/respond", body: { requestId: "request-1", behavior: "allow", rule: "allow" } });
      expect(result.sent?.status).toBe(409);
      expect(deps.saveOwnerRuleFromCard).not.toHaveBeenCalled();
      expect(deps.answerRequest).not.toHaveBeenCalled();
    });
  });

  it("returns PASS for foreign paths", async () => {
    const deps = baseDeps();
    expect((await call(deps, { path: "/api/search" })).out).toBe(PASS);
    expect((await call(deps, { path: "/api/threads/t1/files" })).out).toBe(PASS);
    expect((await call(deps, { path: "/api/threads/t1/events" })).out).toBe(PASS);
    expect((await call(deps, { path: "/api/events" })).out).toBe(PASS);
  });

  it("returns PASS for other bot routes it does not own", async () => {
    const result = await call(baseDeps(), { path: "/api/bots/b1/profile", method: "PATCH" });
    expect(result.out).toBe(PASS);
    expect(result.sent).toBeUndefined();
  });

  it("credits the person who takes browser control only after a successful grant", async () => {
    const recordAchievements = vi.fn();
    const action = vi.fn().mockResolvedValue({ ok: true });
    const deps = baseDeps({
      browserIntegration: async () => ({ session: "sess-1" }),
      actorPrincipalId: () => "pr_viewer",
      browserLive: { action },
      recordAchievements,
    });
    const act = (type: string) => call(deps, { path: "/api/bots/b1/browser/action", body: { viewerId: "v1", type } });
    await act("release");
    action.mockRejectedValueOnce(new Error("view closed"));
    await expect(act("take")).rejects.toThrow("view closed");
    expect(recordAchievements).not.toHaveBeenCalled();
    expect((await act("take")).sent?.status).toBe(200);
    expect(recordAchievements).toHaveBeenCalledExactlyOnceWith("pr_viewer", [{ type: "computer.control" }]);
  });

  it("404s browser live for an unknown bot", async () => {
    const result = await call(baseDeps(), {
      path: "/api/bots/missing/browser/live",
      method: "GET",
    });
    expect(result.sent?.status).toBe(404);
  });

  it("409s browser live when the bot browser is disabled", async () => {
    const deps = baseDeps({
      store: {
        ...baseDeps().store,
        bot: () => ({ ...bot, browser: false }),
      },
    });
    const result = await call(deps, { path: "/api/bots/b1/browser/live", method: "GET" });
    expect(result.sent?.status).toBe(409);
  });

  it("503s browser live when the engine is not installed", async () => {
    const deps = baseDeps({
      browserIntegration: vi.fn(async () => null),
    });
    const result = await call(deps, { path: "/api/bots/b1/browser/live", method: "GET" });
    expect(result.sent?.status).toBe(503);
  });

  it("404s messages for an unknown bot", async () => {
    const result = await call(baseDeps(), {
      path: "/api/bots/missing/messages",
      body: { text: "hi" },
    });
    expect(result.sent?.status).toBe(404);
  });
  it.each(["/goal Ship it.", "/feedback It broke.", "stop"])("a line nothing proves the sender of is only words: %s", async (text) => {
    const acceptDirectSend = vi.fn(async () => ({ ok: true }));
    const start = vi.fn();
    const deps = baseDeps({
      acceptDirectSend, threadBusy: () => true, soloGoals: { ...baseDeps().soloGoals, start, stop: start }, feedback: { handleMessage: start },
      store: { ...baseDeps().store, messagesFor: () => [], taskByThread: () => ({ threadId: "t1", title: "Chat" }) },
      routeThreadId: () => "t1", delegatedRequest: () => false,
    } as never);
    const result = await call(deps, { path: "/api/bots/b1/messages", body: { text, threadId: "t1", unproven: "sms", typed: true } });
    expect(result.sent?.status, JSON.stringify(result.sent?.body)).toBe(202);
    expect(start).not.toHaveBeenCalled();
    expect(acceptDirectSend).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text, via: "sms", personPresent: false, unproven: true, provenance: "unproven" }));
    expect(acceptDirectSend).toHaveBeenCalledExactlyOnceWith(expect.not.objectContaining({ typed: true }));
  });
  describe("a correction on a document form (D-20261209-003)", () => {
    /** Two threads with one form each: t1 is this bot's, t-other is a thread of someone else's bot. */
    function formDeps() {
      const rows = new Map<string, Message[]>([["t1", []], ["t-other", []]]);
      const patchMessage = vi.fn((threadId: string, id: string, patch: Partial<Message>) => {
        const list = rows.get(threadId) ?? [];
        const at = list.findIndex((row) => row.id === id);
        if (at < 0) return null;
        list[at] = { ...list[at]!, ...patch } as Message;
        return list[at]!;
      });
      const cards = {
        groupByThread: () => undefined,
        messagesFor: (threadId: string) => rows.get(threadId) ?? [],
        appendMessage: (threadId: string, message: Partial<Message>) => {
          const row = { ...message, id: `form-${threadId}`, at: 1 } as Message;
          rows.get(threadId)!.push(row);
          return row;
        },
        patchMessage,
      };
      for (const threadId of rows.keys()) {
        const shown = postDocumentForm({
          store: cards as never, threadId, french: false,
          root: { type: "Card", presentation: "document_form", target: { tool: "create_order", what: "an order", where: "the order system" }, fields: [{ name: "vendor", label: "Vendor", value: "Northwind" }] } as never,
        });
        if (!shown.ok) throw new Error(shown.error);
      }
      patchMessage.mockClear();
      const deps = baseDeps({
        store: {
          ...baseDeps().store, messagesFor: cards.messagesFor, patchMessage,
          taskByThread: (botId: string, threadId: string) => (botId === "b1" && threadId === "t1" ? { threadId: "t1", title: "Chat" } : null),
        },
        // a named thread comes back as is when it is not a task of this bot (routeThreadIdUnguarded)
        routeThreadId: (_bot: unknown, threadId: unknown) => (typeof threadId === "string" ? threadId : "t1"),
        delegatedRequest: () => false,
      });
      return { deps, rows, patchMessage };
    }
    const correct = (threadId: string, values: Record<string, string>) =>
      ({ threadId, sendId: "send-1", widgetAction: { messageId: `form-${threadId}`, ref: "correct", rev: 0, values } });

    it("404s on a thread that is not this bot's: nothing written, nothing returned", async () => {
      const { deps, rows, patchMessage } = formDeps();
      const before = structuredClone(rows.get("t-other"));
      const result = await call(deps, { body: correct("t-other", { vendor: "Changed by someone else" }) });
      expect(result.sent?.status).toBe(404);
      expect(result.sent?.body).toEqual({ error: "That form is not in this conversation." });
      expect(patchMessage).not.toHaveBeenCalled();
      expect(rows.get("t-other")).toEqual(before);
      expect(deps.startOrQueueDirectMessage).not.toHaveBeenCalled();
    });

    it("keeps the correction on the person's own thread and starts no turn", async () => {
      const { deps, rows, patchMessage } = formDeps();
      const result = await call(deps, { body: correct("t1", { vendor: "Northwind Books Ltd" }) });
      expect(result.sent?.status).toBe(200);
      expect(patchMessage).toHaveBeenCalledExactlyOnceWith("t1", "form-t1", expect.anything());
      const body = result.sent?.body as { ok: boolean; threadId: string; widgetMessage: Message };
      expect(body).toMatchObject({ ok: true, threadId: "t1", widgetMessage: { id: "form-t1" } });
      expect(body.widgetMessage.widget?.documentForm?.corrections).toEqual({ vendor: "Northwind Books Ltd" });
      expect(rows.get("t1")![0]!.text).toContain("Vendor: Northwind Books Ltd");
      expect(rows.get("t-other")![0]!.text).toContain("Vendor: Northwind");
      expect(deps.startOrQueueDirectMessage).not.toHaveBeenCalled();
      expect(deps.startTurn).not.toHaveBeenCalled();
    });

    it("a line nothing proves the sender of presses nothing", async () => {
      const { deps, rows, patchMessage } = formDeps();
      const before = structuredClone(rows.get("t1"));
      const result = await call(deps, { body: { ...correct("t1", { vendor: "Northwind Books Ltd" }), unproven: "sms" } });
      expect(result.sent?.status).toBe(400);
      expect(patchMessage).not.toHaveBeenCalled();
      expect(rows.get("t1")).toEqual(before);
    });

    it("refuses a correction the form cannot keep, with the reason", async () => {
      const { deps, patchMessage } = formDeps();
      const result = await call(deps, { body: correct("t1", { nope: "x" }) });
      expect(result.sent?.status).toBe(400);
      expect(patchMessage).not.toHaveBeenCalled();
    });
  });

  describe("a quiz press on a thread that is not this bot's", () => {
    const quizRoot = {
      type: "Card", presentation: "quiz", title: "Harbor",
      questions: [{ question: "Which pier floods first?", options: ["south", "north"], answer: 1, explanation: "The north pier at spring tide." }],
    };
    function quizDeps() {
      const rows = new Map<string, Message[]>([["t1", []], ["t-other", []]]);
      const cards = {
        groupByThread: () => undefined,
        messagesFor: (threadId: string) => rows.get(threadId) ?? [],
        appendMessage: (threadId: string, message: Partial<Message>) => {
          const row = { ...message, id: `quiz-${threadId}`, at: 1 } as Message;
          rows.get(threadId)!.push(row);
          return row;
        },
        patchMessage: (threadId: string, id: string, patch: Partial<Message>) => {
          const list = rows.get(threadId) ?? [];
          const at = list.findIndex((row) => row.id === id);
          if (at < 0) return null;
          list[at] = { ...list[at]!, ...patch } as Message;
          return list[at]!;
        },
      };
      for (const threadId of rows.keys()) {
        const shown = postQuiz({ store: cards as never, threadId, root: quizRoot as never, french: false });
        if (!shown.ok) throw new Error(shown.error);
      }
      const deps = baseDeps({
        store: {
          ...baseDeps().store, messagesFor: cards.messagesFor, patchMessage: cards.patchMessage,
          taskByThread: (botId: string, threadId: string) => (botId === "b1" && threadId === "t1" ? { threadId: "t1", title: "Chat" } : null),
        },
        routeThreadId: (_bot: unknown, threadId: unknown) => (typeof threadId === "string" ? threadId : "t1"),
        delegatedRequest: () => false,
      });
      const press = (threadId: string) => ({
        threadId, sendId: "5f0c2c1e-6d0a-4f5e-9a51-2f6f3f0c9b11",
        widgetAction: { messageId: `quiz-${threadId}`, ref: "answer", rev: 0, values: { question: "0", choice: "0" } },
      });
      return { deps, rows, press };
    }

    it("answers 403 and does not read or grade the other thread", async () => {
      const { deps, rows, press } = quizDeps();
      const before = structuredClone(rows.get("t-other"));
      const reads = vi.spyOn(deps.store, "messagesFor");
      const result = await call(deps, { body: press("t-other") });
      expect(result.sent).toEqual({ status: 403, body: { error: "the bot switched tasks before it could receive the message" } });
      expect(reads.mock.calls.map(([threadId]) => threadId)).not.toContain("t-other");
      expect(JSON.stringify(result.sent?.body)).not.toContain("north pier");
      expect(rows.get("t-other")).toEqual(before);
      expect(deps.startOrQueueDirectMessage).not.toHaveBeenCalled();
    });

    it("still grades a press on this bot's own thread", async () => {
      const { deps, rows, press } = quizDeps();
      const result = await call(deps, { body: press("t1") });
      expect(result.sent?.status).toBe(200);
      const body = result.sent?.body as { widgetMessage: Message };
      expect(body.widgetMessage.widget?.root).toMatchObject({ answers: [{ choice: 0, right: 1, correct: false }] });
      expect(JSON.stringify(body)).not.toContain('"quiz":');
      expect(rows.get("t-other")![0]!.widget?.root).toMatchObject({ step: 0, answers: [] });
    });
  });
  describe("Prefer on a comparison (D-20261209-005)", () => {
    const whole = `Kept answer. ${"more ".repeat(400)}Its last words.`;
    const cut = whole.slice(0, 300);
    /** A comparison in t1 whose first answer was cut to its share; `runThread` is where that run's whole answer lives. */
    function compareDeps(runThread: string) {
      const rows = new Map<string, Message[]>([["t1", []], [runThread, [
        { id: "u1", role: "user", kind: "text", text: "the request" }, { id: "b1", role: "bot", kind: "text", text: whole },
      ] as Message[]]]);
      const cards = {
        messagesFor: (threadId: string) => rows.get(threadId) ?? [],
        appendMessage: (threadId: string, message: Record<string, unknown>) => { const row = { ...message, id: "cmp" } as Message; rows.get(threadId)!.push(row); return row; },
        patchMessage: (threadId: string, id: string, patch: Partial<Message>) => {
          const list = rows.get(threadId) ?? [];
          const at = list.findIndex((row) => row.id === id);
          if (at < 0) return null;
          list[at] = { ...list[at]!, ...patch } as Message;
          return list[at]!;
        },
      };
      const posted = postComparison({ store: cards, threadId: "t1", prompt: "p", french: false, columns: [
        { id: "run1", engine: "Eng", model: "m-a", state: "running", threadId: runThread }, { id: "run2", engine: "Eng", model: "m-b", state: "running", threadId: "t-run2" },
      ] });
      if (!posted.ok) throw new Error(posted.error);
      settleColumn(cards, "t1", "cmp", "run1", { state: "done", text: cut, truncated: true });
      settleColumn(cards, "t1", "cmp", "run2", { state: "done", text: "Short." });
      const deps = baseDeps({
        store: { ...baseDeps().store, ...cards, taskByThread: (botId: string, threadId: string) => (botId === "b1" && (threadId === "t1" || threadId === "t-run1") ? { threadId, title: "Chat" } : null) },
        routeThreadId: (_bot: unknown, threadId: unknown) => (typeof threadId === "string" ? threadId : "t1"),
        delegatedRequest: () => false,
      });
      const ref = widgetActions(rows.get("t1")![0]!.widget!.root)[0]!.ref;
      return { deps, rows, press: { threadId: "t1", sendId: "5f0c2c1e-6d0a-4f5e-9a51-2f6f3f0c9b11", widgetAction: { messageId: "cmp", ref, rev: 0 } } };
    }

    it("makes the run's whole answer the conversation's answer, read from the run's own thread", async () => {
      const { deps, rows, press } = compareDeps("t-run1");
      const result = await call(deps, { body: press });
      expect(result.sent?.status).toBe(200);
      expect(rows.get("t1")![0]!.text).toBe(whole);
      expect((result.sent!.body as { widgetMessage: Message }).widgetMessage.text).toBe(whole);
    });

    it("never reads a thread that is not this bot's: the answer stays the column's share", async () => {
      const { deps, rows, press } = compareDeps("t-foreign");
      const reads = vi.spyOn(deps.store, "messagesFor");
      const result = await call(deps, { body: press });
      expect(result.sent?.status).toBe(200);
      expect(reads.mock.calls.map(([threadId]) => threadId)).not.toContain("t-foreign");
      // Keep the card's shortened note so the next turn knows the answer is incomplete (#7213).
      expect(rows.get("t1")![0]!.text).toBe(`${cut}\n\n${comparisonLabels(false).shortened}`);
    });
  });
});
