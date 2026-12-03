// A sign-in card's answers (shared/sign-in-request.ts). Done and Cancel carry
// nothing secret: the person typed the password into the page itself.
// POST /api/bots/<bot>/sign-in-cards/<message>/(done|cancel) with {threadId},
// scoped like the other card answers in server/request-auth.ts. Sagax keeps
// no saved-login answer here: a login the person keeps goes through their
// credential vault (request_login, fill_credential).
import { signInOutcome, signInResumePrompt } from "../../shared/sign-in-request.ts";
import type { BotRecord, Store } from "../store.ts";
import type { Surface } from "../surface.ts";
import { PASS, type RouteHandler } from "./table.ts";

export type SignInOutcome = "done" | "cancelled";

type Answer = { status: number; body: Record<string, unknown> };

export interface SignInCardRouteDeps {
  settle(botId: string, threadId: string, messageId: string, outcome: SignInOutcome, viewerLeaseId?: string): Answer;
}

const CARD = /^\/api\/bots\/([\w-]+)\/sign-in-cards\/([\w-]+)\/(done|cancel)$/u;

export function createSignInCardRoutes(deps: SignInCardRouteDeps): RouteHandler {
  return async ({ req, res, path, method, json, readBody }) => {
    const m = CARD.exec(path);
    if (!m || method !== "POST") return PASS;
    const body = await readBody(req);
    const result = deps.settle(m[1]!, String(body.threadId ?? ""), m[2]!, m[3] === "done" ? "done" : "cancelled",
      typeof body.viewerLeaseId === "string" ? body.viewerLeaseId : undefined);
    return json(res, result.status, result.body);
  };
}


interface SignInCardSettlementDeps {
  store: Pick<Store, "bot" | "activePath" | "patchMessage">;
  connectorThread(botId: string, threadId: string): { group?: unknown } | null;
  handSignInPlaceBack(bot: BotRecord, messageId: string, place: Surface, explicitAnswer: boolean, viewerLeaseId?: string): boolean;
  desktopHeld(botId: string): boolean;
  viewerHandbackPending(messageId: string, leaseId: string): boolean;
  answerCardNode(threadId: string, messageId: string, answer: string): boolean;
}

export function createSignInCardSettlement(deps: SignInCardSettlementDeps): SignInCardRouteDeps["settle"] {
  const { store } = deps;
  return (botId, threadId, messageId, outcome, viewerLeaseId) => {
    const bot = store.bot(botId);
    const owner = deps.connectorThread(botId, threadId);
    const message = owner && store.activePath(threadId).find((candidate) => candidate.id === messageId);
    const card = message?.kind === "signin" ? message.signIn : undefined;
    if (!bot || !message || !card || (owner?.group && message.from?.botId !== botId)) {
      return { status: 404, body: { error: "no such sign-in request" } };
    }
    if (card.superseded) return { status: 409, body: { error: "this sign-in request was superseded by a newer one" } };
    if (card.answeredInChat) return { status: 409, body: { error: "this sign-in request was already answered in the chat" } };
    const settled = signInOutcome(card);
    if (settled && settled !== outcome) {
      return { status: 409, body: { error: `this sign-in request was already ${settled === "done" ? "marked done" : "cancelled"}` } };
    }
    const desktopViewer = card.place === "cloud" || card.place === "vm";
    const legacyAnswer = desktopViewer && settled !== null && card.handedBack === undefined;
    const handedBack = settled ? card.handedBack ?? (legacyAnswer && !deps.desktopHeld(botId)) : deps.handSignInPlaceBack(bot, message.id, card.place, true, viewerLeaseId);
    const unleasedViewer = desktopViewer && !viewerLeaseId && handedBack && !deps.desktopHeld(botId);
    const viewer = desktopViewer ? {
      handedBack,
      // The desktop client scopes legacy and unleased closes to the same bot.
      ...(legacyAnswer || unleasedViewer ? {} : { closeViewer: Boolean(viewerLeaseId && deps.viewerHandbackPending(message.id, viewerLeaseId)) }),
    } : {};
    if (settled && card.resumed) return { status: 200, body: { [outcome]: true, resumed: true, ...viewer } };
    // A repeat only retries a failed resume. A stopped turn never starts again.
    const resumed = deps.answerCardNode(threadId, message.id, signInResumePrompt(card.site, outcome));
    store.patchMessage(threadId, message.id, {
      signIn: { ...card, ...(desktopViewer && !legacyAnswer ? { handedBack } : {}), ...(outcome === "done" ? { done: true } : { cancelled: true }), ...(resumed ? { resumed: true, error: undefined } : {}) },
    });
    return { status: 200, body: { [outcome]: true, resumed, ...viewer } };
  };
}
