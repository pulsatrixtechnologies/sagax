// [M-20261224-016, J-49] A member who only has use access to a shared bot
// cannot have its rules changed without a card: rules_update in that
// member's conversation does not write; it opens a confirmation card in the
// bot's owner's conversation, saying who asked, and the change applies
// through the same rules write when the owner confirms (Cancel drops it).
// The owner, an organization admin, and members with edit-or-above access
// change rules as before, with no card; documents and memory stay free.
//
// The card is the whole request: rules_update answers at once that it waits
// (no held call, nothing sent again, no timer of its own), so one request is
// one card however long the owner takes. However the card closes (Confirm,
// Cancel, a skip, the approvals' own age expiry), the conversation that
// asked reads one line with the outcome, the same plain line a conversation
// gets when one of its approvals expires. It is written from the card
// itself, so it holds after the asking turn ended and after a restart. The
// bot's session on that conversation is told the line too (#10632): its next
// turn is sent it, so the bot does not go on saying that the request waits.
// A card that leaves with its conversation (the owner deleted it) closed
// without an answer, and the conversation that asked reads that.
import type { ServerResponse } from "node:http";

import type { RulesChangeRequestCardData } from "../../shared/rules-change-request.ts";
import type { OptionCardData } from "../../shared/wire.ts";
import { newId } from "../contracts.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import { personWord, type PersonLanguage } from "../people/person-words.ts";
import type { StoreChange } from "../store.ts";
import { previewRulesUpdate, rulesHoldLine } from "../workspace/workspace-tools.ts";

export interface RulesChangeAsk {
  action: "append" | "replace" | "remove";
  text?: string;
  oldText?: string;
  set?: string;
}

/** The change itself, as the card and the outcome line say it. */
function changeLines(request: RulesChangeAsk, language: PersonLanguage): string[] {
  const say = (key: string, vars: Record<string, string>) => personWord(language, key, vars);
  const lines = [request.action === "append"
    ? say("memberRules.card.append", { text: request.text ?? "" })
    : request.action === "replace"
      ? say("memberRules.card.replace", { old: request.oldText ?? "", text: request.text ?? "" })
      : say("memberRules.card.remove", { old: request.oldText ?? "" })];
  if (request.set) lines.push(say("memberRules.card.set", { set: request.set }));
  return lines;
}

/** The card copy: what the owner confirms, who asked, and what Confirm does.
 * Its words are catalog keys (memberRules.card.*), said in the owner's
 * language. */
export function rulesChangeCardCopy(request: RulesChangeAsk & { requestedByName: string; botName: string; language: "en" | "fr" }): { title: string; subtitle: string; detail: string } {
  const say = (key: string, vars?: Record<string, string>) => personWord(request.language, key, vars);
  const title = say("memberRules.card.title");
  const lines = [say("memberRules.card.askedBy", { name: request.requestedByName, bot: request.botName }), ...changeLines(request, request.language)];
  lines.push(say("memberRules.card.confirm"));
  return { title, subtitle: `${title} · ${request.requestedByName}`, detail: lines.join("\n") };
}

/** The status a refused write answers with, as the workspace routes map it. */
function writeStatus(code: string | undefined): number {
  return code === "conflict" ? 409 : code === "over-budget" ? 413 : code === "missing" ? 404 : 400;
}

/** What the tool answers the bot while the card waits. */
const WAITING = "This rules change waits on a card for the bot's owner. Nothing is saved yet. Tell the person that: the outcome will be written in this conversation. Do not call rules_update again for it.";

type Answered = { status: number; body: Record<string, unknown> };

const closed = (card: OptionCardData | undefined): card is OptionCardData & { rulesChangeRequest: RulesChangeRequestCardData } =>
  Boolean(card?.rulesChangeRequest && (card.answered || card.dismissed || card.expired));

/** Which line the asker reads for a closed card. */
function outcomeKey(card: OptionCardData): string {
  if (card.expired) return "memberRules.outcome.unanswered";
  if (card.answered === "allow") return "memberRules.outcome.accepted";
  if (card.answered === "deny") return "memberRules.outcome.declined";
  return card.heldCode === "memberRules.card.impossible" ? "memberRules.outcome.impossible" : "memberRules.outcome.unanswered";
}

export function createMemberRulesChange(getHost: () => Record<string, any>) {
  /** The open cards, by the conversation that holds them then by their row.
   * A card deleted with its conversation leaves no row to read: what its
   * asker is told is kept here, in memory, and read again from the open rows
   * by a new process (seed). */
  const waiting = new Map<string, Map<string, RulesChangeRequestCardData>>();
  let seeded = false;
  const keep = (threadId: string, messageId: string, request: RulesChangeRequestCardData): void => {
    const rows = waiting.get(threadId) ?? new Map<string, RulesChangeRequestCardData>();
    rows.set(messageId, request);
    waiting.set(threadId, rows);
  };
  const drop = (threadId: string, messageId: string): void => {
    const rows = waiting.get(threadId);
    if (rows?.delete(messageId) && !rows.size) waiting.delete(threadId);
  };
  /** The open cards as the stored rows have them. Index.ts calls it before it
   * subscribes observe, so a conversation deleted right after a start is known. */
  function seed(): void {
    if (seeded) return;
    seeded = true;
    try {
      for (const { threadId, message } of getHost().openRequestCardRows() as Array<{ threadId: string; message: { id: string; card?: OptionCardData } }>) {
        const request = message.card?.rulesChangeRequest;
        if (request && !closed(message.card)) keep(threadId, message.id, request);
      }
    } catch (error) {
      console.warn(`[rules] the open rules cards could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** True when this call answered: the change waits on the owner's card, or
   * cannot apply. False writes as before: a solo server, no person driving
   * the turn, or a person at edit access or above on the bot (the owner, an
   * org admin, edit or manage). The speaker is the turn's proven principal
   * (orgSpeakerPrincipal); a person it does not prove stays on the card
   * path. The request is validated before a card opens
   * (previewRulesUpdate), and the same request asked again while its card
   * is open opens no second one. */
  function holdForOwner(res: ServerResponse, botId: string, threadId: string, ask: RulesChangeAsk): boolean {
    const host = getHost();
    const { json } = host;
    if (host.IDENTITY.kind !== "perspicax") return false;
    const bot = host.store.bot(botId);
    if (!bot?.threadId) return false;
    const speaker: TurnSpeaker | undefined = host.turnSpeakers.get(threadId);
    if (!speaker) return false;
    const ownerId = String(host.effectiveBotOwner(bot) ?? "").trim().toLowerCase();
    const principal = String(host.orgSpeakerPrincipal(bot, speaker) ?? "").trim().toLowerCase();
    if (principal && principal === ownerId) return false;
    // A person the turn does not prove (or a principal with no record): a
    // viewer with no level, so the card path stays.
    const noLevel = { principalId: "", orgAdmin: false, teams: [], disabled: false };
    const viewer = (principal ? host.authzViewerFromId(principal) : undefined) ?? noLevel;
    if (viewer.orgAdmin) return false;
    const level = host.botLevel({ viewer, ...host.botFacts(bot) });
    if (host.atLeast(level, "edit")) return false;
    // The request must be able to apply before a card opens for it.
    const preview = previewRulesUpdate(botId, ask);
    if (!preview.ok) {
      json(res, writeStatus(preview.code), { error: preview.error });
      return true;
    }
    const open = host.openRequestCardRows().some(({ message }: { message: { card?: OptionCardData } }) => {
      const card = message.card;
      const waiting = card?.rulesChangeRequest;
      return Boolean(waiting && !closed(card) && waiting.botId === botId && waiting.threadId === threadId && waiting.requestedBy === principal
        && waiting.action === ask.action && waiting.text === ask.text && waiting.oldText === ask.oldText && (waiting.set ?? "") === (ask.set ?? ""));
    });
    if (!open) {
      // After deletion the bot's selected conversation can belong to a member.
      const ownerThread = ownerId && host.conversationOrStart(bot, ownerId);
      if (!ownerThread) {
        json(res, 404, { error: "no such conversation" });
        return true;
      }
      openCard(host, bot, ownerThread, { threadId, ownerId, principal, ask });
    }
    json(res, 200, { ok: true, waiting: true, message: WAITING });
    return true;
  }

  function openCard(host: Record<string, any>, bot: { id: string; name?: string; color?: string }, ownerThread: string, request: { threadId: string; ownerId: string; principal: string; ask: RulesChangeAsk }): void {
    const { threadId, ownerId, principal, ask } = request;
    const botId = bot.id;
    const language = host.languageOfPerson(ownerId) === "en" ? "en" : "fr";
    const requestedByName = principal ? String(host.adminPerson(principal).name ?? "") : personWord(language, "memberRules.card.askerUnknown");
    const requestId = newId();
    const copy = rulesChangeCardCopy({ ...ask, requestedByName, botName: bot.name ?? "", language });
    const payload: RulesChangeRequestCardData = {
      version: 1,
      requestId,
      botId,
      threadId,
      ownerId,
      requestedBy: principal,
      requestedByName,
      action: ask.action,
      ...(ask.text !== undefined ? { text: ask.text } : {}),
      ...(ask.oldText !== undefined ? { oldText: ask.oldText } : {}),
      ...(ask.set !== undefined ? { set: ask.set } : {}),
      createdAt: Date.now(),
    };
    // full-access: isolation: another person's rules, the owner answers
    host.store.appendMessage(ownerThread, {
      role: "bot",
      kind: "options",
      card: { ...copy, options: ["Confirm", "Cancel"], requestId, tool: "rules_update", rulesChangeRequest: payload },
      from: { botId: bot.id, name: bot.name ?? "", color: bot.color ?? "#888" },
    });
    host.appendDecision(host.DATA_DIR, {
      threadId: ownerThread, requestId, botId, botName: bot.name,
      tool: "rules_update", summary: copy.detail, decision: "card-shown", source: "member-card",
    });
  }

  /** The owner's answer on the card: Confirm writes the change through the
   * same rules write rules_update uses; Cancel drops it. Only the owner's
   * own identity (verified server-side) settles it. Null when that card is
   * not a rules change. */
  function settle(threadId: string, requestId: string, behavior: string, answererPrincipalId: string | undefined): Answered | null {
    const host = getHost();
    const message = host.store.messagesFor(threadId).find(
      (row: any) => row.card?.requestId === requestId && row.card.rulesChangeRequest,
    );
    const card = message?.card;
    if (!card) return null;
    const request: RulesChangeRequestCardData = card.rulesChangeRequest;
    const answerer = String(answererPrincipalId ?? "").trim().toLowerCase();
    if (!answerer || answerer !== request.ownerId.trim().toLowerCase()) {
      return { status: 403, body: { error: "Only the bot owner can answer this approval." } };
    }
    if (card.answered || card.dismissed || card.expired) return { status: 200, body: { ok: true, alreadySettled: true } };
    const decided = (decision: "user-approved" | "user-denied") => host.appendDecision(host.DATA_DIR, {
      threadId, requestId, botId: request.botId, botName: card.from?.name,
      tool: "rules_update", summary: card.subtitle, decision, source: "user",
    });
    if (behavior !== "allow") {
      host.store.patchMessage(threadId, message.id, { card: { ...card, answered: "deny" } });
      decided("user-denied");
      return { status: 200, body: { ok: true, outcome: "rejected" } };
    }
    const change: RulesChangeAsk = {
      action: request.action,
      ...(request.text !== undefined ? { text: request.text } : {}),
      ...(request.oldText !== undefined ? { oldText: request.oldText } : {}),
      ...(request.set !== undefined ? { set: request.set } : {}),
    };
    // The same addition accepted twice (asked from two conversations, each
    // with its card) is written once: the rule this card adds is already a
    // line of that set, word for word (#10632). Both askers read "accepted".
    const result = rulesHoldLine(request.botId, change)
      ? { ok: true as const }
      : host.updateRules(request.botId, change, { threadId, actor: "person", via: "member-rule-card" });
    if (!result.ok) {
      // The request became impossible (the passage it named is gone): the
      // card closes with a clear line.
      const language = host.languageOfPerson(request.ownerId) === "en" ? "en" : "fr";
      host.store.patchMessage(threadId, message.id, {
        card: { ...card, dismissed: true, held: personWord(language, "memberRules.card.impossible"), heldCode: "memberRules.card.impossible" },
      });
      decided("user-denied");
      return { status: writeStatus(result.code), body: { error: result.error } };
    }
    host.store.patchMessage(threadId, message.id, { card: { ...card, answered: "allow", appliedAt: Date.now() } });
    decided("user-approved");
    return { status: 200, body: { ok: true, outcome: "allowed-once" } };
  }

  /** The two respond routes. True when this answered. */
  function resolveRulesChange(res: unknown, args: { threadId: string; requestId: string; behavior: string; answererPrincipalId?: string }): boolean {
    const settled = settle(args.threadId, args.requestId, args.behavior, args.answererPrincipalId);
    if (!settled) return false;
    getHost().json(res, settled.status, settled.body);
    return true;
  }

  /** Every other way a card is answered (the approvals inbox, a spoken
   * answer) reaches answerRequest: the card is settled here, never sent to
   * an engine, which knows nothing of it. Null when it is another card. */
  function answer(args: { threadId: string; requestId: string; behavior: string; auth?: unknown }): "allowed-once" | "rejected" | "unavailable" | null {
    const settled = settle(args.threadId, args.requestId, args.behavior, args.auth ? getHost().actorPrincipalId(args.auth) : undefined);
    if (!settled) return null;
    if (settled.status >= 400) return "unavailable";
    return args.behavior === "allow" ? "allowed-once" : "rejected";
  }

  /** The outcome line in the conversation that asked, and its bot's session
   * told: that session was not handed the line, so its next turn is sent it
   * (never marked unread by this). Nothing when that conversation is gone. */
  function writeOutcome(request: RulesChangeRequestCardData, key: string): void {
    const host = getHost();
    // The conversation it was asked in may be deleted by now. Existence only:
    // this runs inside the answerer's request, who cannot read it.
    const bot = host.store.bot(request.botId);
    if (!bot || !(bot.threadId === request.threadId || host.store.taskByThread(request.botId, request.threadId)
      || host.store.groupByThread(request.threadId)?.memberIds.includes(request.botId))) return;
    const language: PersonLanguage = host.pendingExpiryDeps().localeFor(request.threadId) === "en" ? "en" : "fr";
    host.store.appendMessage(request.threadId, {
      role: "bot",
      kind: "text",
      text: [personWord(language, key, { bot: bot.name ?? "" }), ...changeLines(request, language)].join("\n"),
      from: { botId: request.botId, name: bot.name ?? "", color: bot.color ?? "#888" },
    });
    host.markTaskContextExternallyUpdated(bot, request.threadId, false);
  }

  /** One line, once, in the conversation that asked. */
  function tellAsker(cardThreadId: string, messageId: string): void {
    const host = getHost();
    const card: OptionCardData | undefined = host.store.messagesFor(cardThreadId).find((row: any) => row.id === messageId)?.card;
    if (!closed(card)) return;
    const request = card.rulesChangeRequest;
    if (request.toldAt) return;
    host.store.patchMessage(cardThreadId, messageId, { card: { ...card, rulesChangeRequest: { ...request, toldAt: Date.now() } } });
    writeOutcome(request, outcomeKey(card));
  }

  const later = (work: () => void): void => queueMicrotask(() => {
    try { work(); } catch (error) { console.warn(`[rules] the asker could not be told: ${error instanceof Error ? error.message : String(error)}`); }
  });

  /** The open cards that left with their conversation, or with their own row:
   * nobody can answer them any more, so each closed without an answer. */
  function gone(threadId: string, messageId?: string): void {
    const rows = waiting.get(threadId);
    const left = messageId === undefined ? [...(rows?.values() ?? [])] : rows?.has(messageId) ? [rows.get(messageId)!] : [];
    if (messageId === undefined) waiting.delete(threadId);
    else drop(threadId, messageId);
    // after the deletion is done: the conversation that asked may go with it
    for (const request of left) later(() => writeOutcome(request, "memberRules.outcome.unanswered"));
  }

  /** The store's changes (index.ts subscribes this): a rules card closed by
   * anything tells its asker. After the write that closed it is done. */
  function observe(change: StoreChange): void {
    seed();
    if (change.type === "thread.deleted") return gone(change.threadId);
    if (change.type === "message.removed") return gone(change.threadId, change.messageId);
    if (change.type !== "message" && change.type !== "message.patch") return;
    const { threadId, message } = change;
    const request = message.card?.rulesChangeRequest;
    if (!request) return;
    if (!closed(message.card)) return keep(threadId, message.id, request);
    drop(threadId, message.id);
    if (change.type !== "message.patch" || request.toldAt) return;
    later(() => tellAsker(threadId, message.id));
  }

  return { holdForOwner, resolveRulesChange, answer, observe, seed };
}
