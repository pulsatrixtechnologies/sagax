// The server's side of a realtime call's `work` function
// (server/voice/realtime-call.ts): the request becomes an ordinary turn on the
// bot's thread, and the turn's answer, a card it opened, or its failure
// comes back. Pure over its deps, so it is tested without a server.
import { CALL_FAILURE_GRACE_MS, failedCallRow } from "../../shared/api-error-speech.ts";
import { isHealthCard } from "../../shared/fix-card-keys.ts";
import en from "../../src/locales/en.json" with { type: "json" };
import fr from "../../src/locales/fr.json" with { type: "json" };
import { productsIn, rawProductWidget, spokenProducts } from "../../shared/spoken-products.ts";
import { turnLanguage } from "../turns/turn-language.ts";
import { liveCardKind, spokenApprovalPrompt, spokenQuestionText } from "../../shared/live-approval.ts";
import type { RealtimeCardAnswer, RealtimeSocket, RealtimeWorkResult } from "./realtime-call.ts";
import type { Message, StoreChange } from "../store.ts";

/** The realtime route links a voice socket to one authenticated conversation. */
export interface RealtimeVoiceMode<Target, Auth> {
  openUpstream(key: string): RealtimeSocket;
  session(target: Target, auth: Auth, callId: string): {
    onBotEnd?(end: () => void): () => void;
    work(request: string, signal: AbortSignal): Promise<RealtimeWorkResult>;
    respond(requestId: string, behavior: "allow" | "deny"): Promise<boolean | RealtimeCardAnswer>;
  };
}

type Receipt = { messageId: string } | { queued: true; sendId?: string };

export interface RealtimeWorkDeps {
  onChange(listener: (change: StoreChange) => void): () => void;
  threadId: string;
  language?(): string | undefined;
  /** Sends the request as the person's words on the call; the user
   * message id or the send id to follow through the thread's queue. */
  send(text: string): Promise<Receipt>;
  /** Answers a question card with the person's words. */
  answer(requestId: string, text: string): Promise<boolean>;
  /** The bot's turn on the thread is still running. */
  busy(): boolean;
  timeoutMs: number;
  /** after the bot went idle with no answer (default IDLE_GRACE_MS) */
  idleGraceMs?: number;
  now?(): number;
}

/** How long after the bot went idle with no answer the work is a failure:
 * the answer row lands a moment after the turn settles. */
const IDLE_GRACE_MS = 2_500;

export function realtimeWork(deps: RealtimeWorkDeps) {
  /** a question the bot asked on this call: the person's next request answers it */
  let question: string | null = null;

  const wait = (request: string, since: number, receipt: Promise<Receipt | null>, signal: AbortSignal): Promise<RealtimeWorkResult> => new Promise((resolve) => {
    let settled = false;
    let messageId: string | null | undefined;
    let queuedSendId: string | undefined;
    const early: Message[] = [];
    const cards = new Map<string, NonNullable<Message["widget"]>>();
    const answer = (fallback?: string) => {
      const products = [...cards.values()].flatMap(widget => productsIn(widget.root));
      const language = deps.language?.() ?? turnLanguage(request, undefined);
      const text = spokenProducts(products, language === "fr" ? fr : en) || (fallback && !rawProductWidget(fallback) ? fallback : undefined);
      finish(text ? { kind: "answer", text } : { kind: "failed", reason: "no answer" });
    };
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    // A diagnostic can precede or follow the idle event. Leave time for
    // the direct turn watchdog to start its single retry in either order.
    let diagnostic = false;
    const waitForAnswer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        idleTimer = null;
        if (!queuedSendId && !deps.busy()) answer();
      }, deps.idleGraceMs ?? (diagnostic ? CALL_FAILURE_GRACE_MS : IDLE_GRACE_MS));
    };
    const finish = (result: RealtimeWorkResult) => {
      if (settled) return;
      settled = true;
      unsubscribe();
      clearTimeout(timeout);
      if (idleTimer) clearTimeout(idleTimer);
      signal.removeEventListener("abort", aborted);
      resolve(messageId && result.kind !== "card" ? { ...result, request: messageId } : result);
    };
    // the call's thread: what the bot writes after the request is its answer
    // (a reply that names another request is not ours)
    const ours = (message: Message) => !(messageId && message.requestMessageId && message.requestMessageId !== messageId && message.kind === "text");
    const onMessage = (message: Message) => {
      if (settled || message.at < since) return;
      if (messageId === undefined) {
        early.push(message);
        return;
      }
      if (queuedSendId) {
        if (message.role !== "user" || message.sendId !== queuedSendId) return;
        messageId = message.id;
        queuedSendId = undefined;
      }
      if (message.role !== "bot" || !ours(message)) return;
      if (failedCallRow(message)) {
        if (message.turnSucceeded === false || message.turnTerminal) {
          diagnostic = true;
          waitForAnswer();
        }
        return;
      }
      if (message.kind === "widget" && message.widget && messageId && message.requestMessageId === messageId) {
        cards.set(message.id, message.widget);
        return;
      }
      if (message.kind === "options") {
        if (isHealthCard(message.card?.askKey)) return;
        const kind = liveCardKind(message.card);
        if (!kind || !message.card?.requestId) return;
        const requestId = message.card.requestId;
        if (kind === "question") {
          question = requestId;
          finish({ kind: "answer", text: spokenQuestionText(message.card) });
          return;
        }
        if (kind === "review") {
          finish({ kind: "answer", text: "I need your decision on screen, in the chat." });
          return;
        }
        const at = message.at;
        const { tool, mcpTool, toolInput: input } = message.card;
        const summary = message.card.subtitle || message.card.title;
        const call = { ...(tool ? { tool } : {}), ...(mcpTool ? { mcpTool } : {}), ...(input ? { input } : {}), ...(summary ? { summary } : {}) };
        finish({ kind: "card", card: { requestId, prompt: spokenApprovalPrompt(message.card), call, ...(messageId ? { request: messageId } : {}) }, next: () => wait(request, at, Promise.resolve(messageId ? { messageId } : null), signal) });
        return;
      }
      if (message.kind === "text" && (message.turnTerminal || (messageId && message.parallelTask?.role === "result" && message.parallelTask.requestMessageId === messageId)) && message.text?.trim()) {
        answer(message.text.trim());
      }
    };
    const unsubscribe = deps.onChange((change) => {
      if ((change.type === "message" || change.type === "message.patch") && change.threadId === deps.threadId) {
        // listeners run inside the store's write: read after it
        const message = change.message;
        queueMicrotask(() => onMessage(message));
      } else if (change.type === "bot") {
        queueMicrotask(() => {
          if (settled || deps.busy()) return;
          if (!idleTimer) waitForAnswer();
        });
      } else if (change.type === "thread.deleted" && change.threadId === deps.threadId) {
        finish({ kind: "failed", reason: "deleted" });
      }
    });
    const timeout = setTimeout(() => finish({ kind: "timeout" }), deps.timeoutMs);
    timeout.unref?.();
    const aborted = () => finish({ kind: "failed", reason: "hung up" });
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) aborted();
    void receipt.then((sent) => {
      messageId = sent && "messageId" in sent ? sent.messageId : null;
      queuedSendId = sent && "queued" in sent ? sent.sendId : undefined;
      for (const message of early) onMessage(message);
      early.length = 0;
    }, () => finish({ kind: "failed", reason: "send failed" }));
  });

  return (request: string, signal: AbortSignal): Promise<RealtimeWorkResult> => {
    const since = deps.now?.() ?? Date.now();
    const receipt = Promise.resolve().then(async () => {
      if (signal.aborted) return null;
      if (question) {
        const requestId = question;
        question = null;
        if (await deps.answer(requestId, request)) return null;
      }
      return deps.send(request);
    });
    return wait(request, since, receipt, signal);
  };
}
