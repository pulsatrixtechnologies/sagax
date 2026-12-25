// sagax_approvals: a bot the person owns answers or cancels the approval
// cards that wait on that person, when the person asks for it in this turn
// (2026-10-20, the reference design parity; since 2026-10-27 any owned bot,
// not only the Primary Bot, so a voice yes reaches a card). Exactly what a
// click does: the answer is the same POST /api/threads/:id/respond (or
// Cancel turn's interrupt, or Always allow this's custom rule) replayed
// with the person's own session, so every check of the click applies
// (whose card, an admin's card, a security key). A card of the person's
// own confidential thread is theirs too (the maintainer 2026-10-20):
// answered like any other, its content never shown to the answering bot.
// Turning cards off stays the Primary Bot (purpose "settings" on the same
// gate). Three rules are this module's:
// - a bot the person owns (never a temporary agent, never a bot shared by
//   someone else), in a turn the person started themselves;
// - only on the person's explicit request in that turn's message, proved by
//   a quote of their words (shared/primary-request.ts) written after the
//   card appeared (a card raised later was never seen by them);
// - the card and the audit journal say "via <bot>" (field "primary-bot").
// Nothing here answers a card itself.

import { createHash } from "node:crypto";

import { checkPersonQuote, messageNamesCard, normalizeWords, personWrote, type PrimaryIntent } from "../../shared/primary-request.ts";
import { DENIED_BY_THE_USER } from "../../shared/refused-call-notes.ts";

export type PrimaryDecision = "allow" | "always_allow" | "always_allow_this" | "deny" | "always_deny" | "answer";
export const PRIMARY_DECISIONS: readonly PrimaryDecision[] = ["allow", "always_allow", "always_allow_this", "deny", "always_deny", "answer"];

/** The turn a call comes from, once the gate said it is the person's own
 * request to a bot they own. */
export type PrimaryTurn = {
  botId: string;
  botName: string;
  /** The person (principal id, or this computer's operator). */
  person: string;
  /** The message that started this turn, the person's own. */
  message: { id: string; text: string; at: number };
};

/** One card waiting on the person, as the click sees it. */
export type PrimaryCard = {
  threadId: string;
  requestId: string;
  botId: string;
  botName: string;
  /** when the card appeared (ms) */
  at: number;
  /** "Allow Maya to run a command?" */
  title: string;
  /** one line under it: the command, the file, the change */
  line: string;
  /** the conversation or room, by name */
  where?: string;
  /** the bot that asked for the work, on a bot-to-bot card */
  askedBy?: string;
  /** itself the card of an answer that a text asked for */
  answers?: true;
  kind: "permission" | "question" | "proposal";
  /** an Allow asks for one of the person's security keys */
  needsKey: boolean;
  /** a card of the person's confidential thread: listed without its words */
  confidential?: boolean;
  options: PrimaryDecision[];
  /** what Always allow keeps, in plain words */
  alwaysScope?: string;
  /** how Always allow is kept: the person's rule (the card's ownerRule) or
   * the engine's session allow */
  always?: "rule" | "session";
};

/** Something else the Today box shows the person that a card click does not
 * answer: a bot's needs-you card or a proactive offer (#3221). Listed so one
 * `list` call is the whole Today box; the person answers it in its
 * conversation. */
export type PrimaryWaiting = {
  botName: string;
  kind: "needs-you" | "offer";
  /** what the bot said, one line */
  text: string;
  /** the conversation or routine, by name */
  where?: string;
  at: number;
};

export type PrimaryResult = { status: number; body: Record<string, unknown> };
/** The card a request is about, or why there is none. `unclear`: which one is meant is not known; the cards that wait. */
export type PrimaryApprovalsAim = { card: PrimaryCard; ref: string } | (PrimaryResult & { unclear?: readonly PrimaryCard[] });

export type PrimaryApprovalsDeps = {
  /** The gate: a bot the person owns, in a turn they started. Settings stay
   * with the Primary Bot (purpose "settings" on the same gate). */
  turn: (botId: string, threadId: string, generation: string) => PrimaryTurn | { status: number; code: string; error: string };
  /** The same for `aim`, which answers nothing. */
  aims?: PrimaryApprovalsDeps["turn"];
  /** The cards waiting on this person that they may answer. */
  pending: (turn: PrimaryTurn) => PrimaryCard[];
  /** The rest of the Today box: needs-you cards and proactive offers. */
  waiting?: (turn: PrimaryTurn) => PrimaryWaiting[];
  /** The click: POST /api/threads/:threadId/respond as the person. */
  respond: (turn: PrimaryTurn, card: PrimaryCard, body: Record<string, unknown>) => Promise<PrimaryResult>;
  /** Always allow this: POST /api/custom-rules fromCard as the person. */
  customRule: (turn: PrimaryTurn, card: PrimaryCard) => Promise<PrimaryResult>;
  /** Undo that rule when the card's answer was then refused. */
  dropCustomRule: (turn: PrimaryTurn, ruleId: string) => Promise<unknown>;
  /** Cancel turn: the card's bot's interrupt for that conversation, as the person. */
  cancel: (turn: PrimaryTurn, card: PrimaryCard) => Promise<PrimaryResult>;
  /** One journal row per answer the bot gave for the person. */
  audit: (turn: PrimaryTurn, card: PrimaryCard, decision: PrimaryDecision | "cancel") => void;
  now?: () => number;
};

/** Which cards of the person's Approvals screen the Primary Bot may answer:
 * the ones the person answers themselves (`mine`; `org` only when they may
 * decide it, an admin's card for an admin), never one they only watch (a
 * teammate's, an admin's for a member). Their own confidential thread's
 * cards included (2026-10-20): the screen lists those to its owner only. */
export function primaryAnswerable(item: { decidable: boolean; scope: string }): boolean {
  return item.decidable && (item.scope === "mine" || item.scope === "org");
}

/** The card a bare "oui" answers: the latest one the person could see when
 * they wrote (2026-10-20). */
function latestSeen(cards: readonly PrimaryCard[], at: number): PrimaryCard | undefined {
  return cards.filter((card) => card.at <= at).sort((a, b) => b.at - a.at)[0];
}

/** The card in plain words, for the person: never a confidential thread's words. */
function cardWords(card: PrimaryCard): string {
  return card.confidential ? `${card.botName}'s card in a confidential conversation` : `"${card.title}"${card.line ? ` (${card.line})` : ""} from ${card.botName}`;
}

/** A card's handle for the bot: short, never its id. */
export function cardRef(threadId: string, requestId: string): string {
  return `c${createHash("sha256").update(`${threadId}\u0000${requestId}`).digest("hex").slice(0, 7)}`;
}

const INTENTS: Readonly<Record<PrimaryDecision | "cancel", readonly PrimaryIntent[]>> = {
  allow: ["allow"],
  always_allow: ["always"],
  always_allow_this: ["always"],
  deny: ["deny"],
  always_deny: ["deny", "always"],
  answer: ["answer"],
  cancel: ["cancel"],
};

/** A long message's bare yes counts for a card only when the message speaks
 * of one (security review 2026-10-20: "ok, résume ce courriel" or "le client
 * m'a dit oui" approves nothing). */
const SPEAKS_OF_A_CARD = /(?:^| )(?:cartes?|cards?|approb|approv|autoris|celle|celui|waiting|pending|permission|commande|command)/;
/** A card that appeared this close before the message may not be the one
 * the person meant: a bare yes then asks which (security review 2026-10-20). */
const JUST_RAISED_MS = 3_000;

/** Refusals that say which card is meant is not known. */
const NOT_CLEAR: ReadonlySet<string> = new Set(["card_required", "no_card", "card_not_named", "card_after_request"]);

/** Answers per message of the person: one "yes to all" covers a handful. */
const ANSWERS_PER_MESSAGE = 20;

function ok(text: string): PrimaryResult {
  return { status: 200, body: { text } };
}
function refused(status: number, code: string, error: string): PrimaryResult {
  return { status, body: { error, code } };
}

function ageOf(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
}

export function createPrimaryApprovals(deps: PrimaryApprovalsDeps) {
  const now = deps.now ?? Date.now;
  const answered = new Map<string, number>();
  /** Messages whose yes already answered a card it did not name. */
  const implicit = new Set<string>();

  function waitingText(rows: readonly PrimaryWaiting[]): string[] {
    if (!rows.length) return [];
    return [
      `Also in the Today box (${rows.length}; the person answers these in that conversation, not with this tool):`,
      ...rows.map((row) => `- ${row.kind === "offer" ? "offer" : "needs you"} from ${row.botName}${row.where ? ` in ${row.where}` : ""}, ${ageOf(row.at, now())}: ${row.text.replace(/\s+/g, " ").slice(0, 240)}`),
    ];
  }

  function listText(cards: PrimaryCard[], at: number, waiting: readonly PrimaryWaiting[] = []): string {
    const rest = waitingText([...waiting].sort((a, b) => b.at - a.at).slice(0, 20));
    if (!cards.length) return rest.length ? ["No approval card is waiting on the person.", ...rest].join("\n").slice(0, 8000) : "Nothing is waiting on the person.";
    const latest = latestSeen(cards, at);
    const lines = cards.map((card) => {
      if (card.confidential) {
        return `- card ${cardRef(card.threadId, card.requestId)}: ${card.botName}'s card in a confidential conversation (its words stay there), ${ageOf(card.at, now())}. Options: ${[...card.options, "cancel"].join(", ")}.${card.needsKey ? " Allow needs their security key: they answer it in Sagax." : ""}${card === latest ? " Latest." : ""}`;
      }
      const where = card.where ? ` in ${card.where}` : "";
      const asked = card.askedBy ? `, asked by ${card.askedBy}` : "";
      const key = card.needsKey ? " Allow needs their security key: they answer it in Sagax." : "";
      const scope = card.alwaysScope ? ` Always allow keeps: ${card.alwaysScope}.` : "";
      return `- card ${cardRef(card.threadId, card.requestId)}: ${card.title} ${card.line ? `(${card.line}) ` : ""}from ${card.botName}${where}${asked}, ${ageOf(card.at, now())}. Options: ${[...card.options, "cancel"].join(", ")}.${scope}${key}${card === latest ? " Latest." : ""}`;
    });
    return [
      `${cards.length} card${cards.length === 1 ? "" : "s"} waiting on the person:`,
      ...lines,
      "Answer one only when the person asked for it in their message: pass their own words as quote. A bare yes (\"oui\", \"vas-y\", \"approuve\") without naming a card answers the latest one they saw: omit card, then tell them which one it was.",
      ...rest,
    ].join("\n").slice(0, 8000);
  }

  function find(turn: PrimaryTurn, ref: unknown, cards = deps.pending(turn)): { card: PrimaryCard; others: PrimaryCard[] } | PrimaryResult {
    const wanted = typeof ref === "string" ? ref.trim() : "";
    if (!wanted) {
      // no card named: the latest one the person saw (2026-10-20)
      const card = latestSeen(cards, turn.message.at) ?? (cards.length === 1 ? cards[0] : undefined);
      if (card && !(cards.length > 1 && card.at > turn.message.at - JUST_RAISED_MS)) return { card, others: cards.filter((row) => row !== card) };
      return refused(400, "card_required", cards.length ? `Pass card: one of ${cards.map((row) => cardRef(row.threadId, row.requestId)).join(", ")} (action list says which is which).` : "Nothing is waiting on the person.");
    }
    const card = cards.find((row) => cardRef(row.threadId, row.requestId) === wanted);
    return card ? { card, others: cards.filter((row) => row !== card) } : refused(404, "no_card", "No such card waiting on the person (answered, expired, or not theirs). Call action list.");
  }

  function proved(turn: PrimaryTurn, card: PrimaryCard, others: PrimaryCard[], decision: PrimaryDecision | "cancel", quote: unknown): PrimaryResult | null {
    // a card raised after the person spoke was never in front of them
    if (card.at > turn.message.at) {
      return refused(403, "card_after_request", "This card appeared after the person's message, so they have not asked for it. Tell them it is waiting and let them say.");
    }
    // A yes is bound to its card: the person's message names this one (its
    // bot, the bot that asked, or its handle), or it is the latest card they
    // saw (2026-10-20: a bare "oui" answers the latest, whatever the
    // message's length and however many wait; the answer says which). A
    // bot's name names its card only when no other card is that bot's.
    const names = [
      others.some((row) => row.botName === card.botName) ? undefined : card.botName,
      card.askedBy && !others.some((row) => row.askedBy === card.askedBy) ? card.askedBy : undefined,
      cardRef(card.threadId, card.requestId),
    ];
    const named = messageNamesCard(turn.message.text, names);
    if (!named) {
      if (others.length > 0 && (latestSeen([card, ...others], turn.message.at) !== card || card.at > turn.message.at - JUST_RAISED_MS)) {
        return refused(403, "card_not_named", "The person's message does not say which card, and this one is not clearly the latest they saw: ask them (name the bot, or the card), or let them answer it.");
      }
      // security review 2026-10-20: a yes that names no card answers one
      // card per message, never the next ones in a row
      if (implicit.has(turn.message.id)) return refused(403, "card_not_named", "A yes that names no card answers one card. Ask the person about the others.");
    }
    for (const intent of INTENTS[decision]) {
      const check = checkPersonQuote({ quote, message: turn.message.text, intent, anyLength: true });
      if (!check.ok) return refused(403, check.code, check.reason);
      // a bare yes in a long message: only when the message speaks of a card
      if ((intent === "allow" || intent === "deny") && !named && !checkPersonQuote({ quote, message: turn.message.text, intent }).ok &&
        !SPEAKS_OF_A_CARD.test(normalizeWords(turn.message.text)) && !messageNamesCard(turn.message.text, [card.botName, ...others.map((row) => row.botName)])) {
        return refused(403, "not_asked", "The person's yes is not about a card (their message speaks of something else). Ask them, or let them answer it.");
      }
    }
    const count = answered.get(turn.message.id) ?? 0;
    if (count >= ANSWERS_PER_MESSAGE) return refused(429, "too_many", "That message already answered many cards. Ask the person again.");
    return null;
  }

  function note(turn: PrimaryTurn, card?: PrimaryCard): void {
    if (card && !messageNamesCard(turn.message.text, [card.botName, card.askedBy, cardRef(card.threadId, card.requestId)])) {
      implicit.add(turn.message.id);
      if (implicit.size > 2_000) implicit.delete(implicit.values().next().value!);
    }
    answered.set(turn.message.id, (answered.get(turn.message.id) ?? 0) + 1);
    if (answered.size > 2_000) answered.delete(answered.keys().next().value!);
  }

  async function answer(turn: PrimaryTurn, card: PrimaryCard, decision: PrimaryDecision, text: unknown): Promise<PrimaryResult> {
    if (!card.options.includes(decision)) {
      return refused(400, "option_unknown", `This card's options: ${[...card.options, "cancel"].join(", ")}.`);
    }
    let result: PrimaryResult;
    if (decision === "always_allow_this") {
      const saved = await deps.customRule(turn, card);
      if (saved.status >= 400) return saved;
      result = await deps.respond(turn, card, { behavior: "allow" });
      // the card refused the answer (a security key): the rule goes too
      const ruleId = (saved.body.rule as { id?: unknown } | undefined)?.id;
      if (result.status >= 400 && typeof ruleId === "string") await deps.dropCustomRule(turn, ruleId);
    } else if (decision === "answer") {
      const words = typeof text === "string" ? text.trim() : "";
      if (!words) return refused(400, "text_required", "answer needs text: the person's answer to the question.");
      if (!personWrote(turn.message.text, words)) return refused(403, "not_their_words", "text must be the person's own answer, copied from their message.");
      result = await deps.respond(turn, card, { behavior: "answer", message: words.slice(0, 4000) });
    } else {
      const body: Record<string, unknown> = decision === "allow" ? { behavior: "allow" }
        : decision === "always_allow" ? (card.always === "rule" ? { behavior: "allow", rule: "allow" } : { behavior: "allow", always: true })
          : decision === "always_deny" ? { behavior: "deny", rule: "deny", message: DENIED_BY_THE_USER }
            : { behavior: "deny", message: DENIED_BY_THE_USER };
      result = await deps.respond(turn, card, body);
    }
    if (result.status >= 400) return result;
    note(turn, card);
    deps.audit(turn, card, decision);
    const done = decision === "deny" || decision === "always_deny" ? "Denied" : decision === "answer" ? "Answered" : "Allowed";
    // [M-20261204-039] a card with no rule of its own (card.always "session")
    // keeps the engine's allow for this session only: never say a rule is saved
    const rule = decision === "always_allow" && card.always === "session" ? ", for the rest of this session only (the engine keeps it, no rule is saved)"
      : decision === "always_allow" || decision === "always_allow_this" ? ", and the rule is saved in their Settings > Security" : decision === "always_deny" ? ", and the deny rule is saved" : "";
    return ok(`${done} for the person: ${cardWords(card)}${rule}. The card reads "via ${turn.botName}". Tell the person which card it was.${typeof result.body.notice === "string" ? ` Tell them this too, once: ${result.body.notice}` : ""}`);
  }

  async function handle(input: { args: Record<string, unknown>; botId: string; threadId: string; generation: string }): Promise<PrimaryResult> {
    const gate = deps.turn(input.botId, input.threadId, input.generation);
    if ("error" in gate) return refused(gate.status, gate.code, gate.error);
    const action = input.args.action;
    if (action === "list") return ok(listText(deps.pending(gate), gate.message.at, deps.waiting?.(gate) ?? []));
    const picked = pick(gate, input.args);
    if ("status" in picked) return picked;
    const { card, decision } = picked;
    if (decision === "cancel") {
      const result = await deps.cancel(gate, card);
      if (result.status >= 400) return result;
      note(gate, card);
      deps.audit(gate, card, "cancel");
      return ok(`Stopped ${card.botName}'s turn for the person: ${cardWords(card)}.`);
    }
    return answer(gate, card, decision, input.args.text);
  }

  /** The card that request answers or cancels, once the person's words ask for it. */
  function pick(turn: PrimaryTurn, args: Record<string, unknown>, cards?: PrimaryCard[]): { card: PrimaryCard; others: PrimaryCard[]; decision: PrimaryDecision | "cancel" } | PrimaryResult {
    if (args.action !== "answer" && args.action !== "cancel") return refused(400, "action", "action is list, answer or cancel.");
    const found = find(turn, args.card, cards);
    if ("status" in found) return found;
    const decision = args.action === "cancel" ? "cancel" : args.decision;
    if (decision !== "cancel" && !(PRIMARY_DECISIONS as readonly unknown[]).includes(decision) || (args.action === "answer" && decision === "cancel")) {
      return refused(400, "decision", `decision is one of ${PRIMARY_DECISIONS.join(", ")} (or action cancel).`);
    }
    return proved(turn, found.card, found.others, decision as PrimaryDecision | "cancel", args.quote) ?? { ...found, decision: decision as PrimaryDecision | "cancel" };
  }

  /** What a text asks to answer or cancel, found before the person is asked about it and answering nothing: the checks of
   * `handle`, and a line that names another bot than the card's is not clear either (D-20261222-102). */
  function aim(input: { args: Record<string, unknown>; botId: string; threadId: string; generation: string }): PrimaryApprovalsAim {
    const gate = (deps.aims ?? deps.turn)(input.botId, input.threadId, input.generation);
    if ("error" in gate) return refused(gate.status, gate.code, gate.error);
    const cards = deps.pending(gate).filter((card) => !card.answers);
    const picked = pick(gate, input.args, cards);
    if ("status" in picked) return NOT_CLEAR.has(String(picked.body.code)) ? { ...picked, unclear: cards } : picked;
    const { card, others, decision } = picked;
    if (decision !== "cancel" && !card.options.includes(decision)) return refused(400, "option_unknown", `This card's options: ${[...card.options, "cancel"].join(", ")}.`);
    const names = (one: PrimaryCard) => messageNamesCard(gate.message.text, [one.botName, one.askedBy]);
    if (!names(card) && others.some(names)) return { ...refused(403, "card_not_named", "The words name another bot than this card's."), unclear: cards };
    return { card, ref: cardRef(card.threadId, card.requestId) };
  }

  return { handle, aim };
}
