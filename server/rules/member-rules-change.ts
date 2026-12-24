// [M-20261224-016, J-49] A member who only has use access to a shared bot
// cannot have its rules changed without a card: rules_update in that
// member's conversation does not write; it opens a confirmation card in the
// bot's owner's conversation, saying who asked, and the change applies
// through the same rules write when the owner confirms (Cancel drops it).
// The owner, an organization admin, and members with edit-or-above access
// change rules as before, with no card; documents and memory stay free.
//
// The turn that asked waits on the answer the same way the person's own
// yes-in-the-app waits (shared/approval-waiting.ts): the tool's proxy sends
// the request again until it is settled, so the bot tells the person the
// outcome in the conversation where it was asked. No second announcement.
import type { ServerResponse } from "node:http";

import { APPROVAL_WAITING_CODE, APPROVAL_WAITING_STATUS } from "../../shared/approval-waiting.ts";
import type { RulesChangeRequestCardData } from "../../shared/rules-change-request.ts";
import { newId } from "../contracts.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import { personWord } from "../people/person-words.ts";
import { previewRulesUpdate } from "../workspace/workspace-tools.ts";

export interface RulesChangeAsk {
  action: "append" | "replace" | "remove";
  text?: string;
  oldText?: string;
  set?: string;
}

/** One request of the tool's proxy waits this long, then the proxy asks
 * again (server/drivers/agents-client.ts): the card can wait longer than one
 * HTTP request does. The same rhythm as the person's own yes-in-the-app
 * (server/request-pipeline/unproven-action.ts). */
const HOLD_MS = 90_000;

/** The card copy: what the owner confirms, who asked, and what Confirm does.
 * Its words are catalog keys (memberRules.card.*), said in the owner's
 * language. */
export function rulesChangeCardCopy(request: RulesChangeAsk & { requestedByName: string; botName: string; language: "en" | "fr" }): { title: string; subtitle: string; detail: string } {
  const say = (key: string, vars?: Record<string, string>) => personWord(request.language, key, vars);
  const title = say("memberRules.card.title");
  const lines = [say("memberRules.card.askedBy", { name: request.requestedByName, bot: request.botName })];
  if (request.action === "append") {
    lines.push(say("memberRules.card.append", { text: request.text ?? "" }));
  } else if (request.action === "replace") {
    lines.push(say("memberRules.card.replace", { old: request.oldText ?? "", text: request.text ?? "" }));
  } else {
    lines.push(say("memberRules.card.remove", { old: request.oldText ?? "" }));
  }
  if (request.set) lines.push(say("memberRules.card.set", { set: request.set }));
  lines.push(say("memberRules.card.confirm"));
  return { title, subtitle: `${title} · ${request.requestedByName}`, detail: lines.join("\n") };
}

/** The status a refused write answers with, as the workspace routes map it. */
function writeStatus(code: string | undefined): number {
  return code === "conflict" ? 409 : code === "over-budget" ? 413 : code === "missing" ? 404 : 400;
}

/** What the bot says to the person who asked, once the card is settled. */
const DECLINED = "The bot's owner declined this rules change. Nothing was saved. Tell the person it was declined; do not retry.";
const UNANSWERED = "Nobody answered the bot owner's card, so this rules change was not saved. Tell the person; they can ask again.";

/** A request the proxy may send again: one card, one answer. */
interface Pending {
  requestId: string;
  at: number;
  answer: Promise<{ body: Record<string, unknown> }>;
  resolve(result: { body: Record<string, unknown> }): void;
}

/** A waiting entry older than this was never picked up again (its turn
 * ended): its card is dropped with it. The card's own expiry policy still
 * closes it wherever it waits. */
const KEEP_MS = 60 * 60_000;

export function createMemberRulesChange(getHost: () => Record<string, any>) {
  /** The requests under way, by the caller's own key (its thread and body):
   * a request the proxy sends again finds the same card, never a second one. */
  const pending = new Map<string, Pending>();

  /** The rules change this turn waits on, or null to write as before: an
   * organization server, a person driving the turn, and that person at edit
   * access or above on the bot (the owner, an org admin, edit or manage).
   * The speaker is the turn's proven principal (orgSpeakerPrincipal); a
   * person it does not prove stays on the card path. Before the card opens,
   * the request is validated (previewRulesUpdate): one that cannot apply
   * answers its error and opens nothing. The card waits in the owner's
   * conversation with the bot; this call then holds it, answers 425
   * approval_waiting while it waits, and answers the settled result when
   * the owner settles it. True when this call answered. */
  async function rulesWait(res: ServerResponse, botId: string, threadId: string, ask: RulesChangeAsk, key: string): Promise<boolean> {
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
    for (const [stale, entry] of pending) if (Date.now() - entry.at > KEEP_MS) pending.delete(stale);
    let entry = pending.get(key);
    if (entry) {
      // The card may already be closed by something else (its expiry sweep):
      // nothing is left to wait for, and nothing was written.
      const card = host.store.messagesFor(bot.threadId).find((row: any) => row.card?.requestId === entry!.requestId && row.card.rulesChangeRequest)?.card;
      if (card && (card.answered || card.dismissed || card.expired)) {
        pending.delete(key);
        json(res, 200, { ok: false, error: UNANSWERED });
        return true;
      }
    }
    if (!entry) {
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
      host.store.appendMessage(bot.threadId, {
        role: "bot",
        kind: "options",
        card: { ...copy, options: ["Confirm", "Cancel"], requestId, tool: "rules_update", rulesChangeRequest: payload },
        from: { botId: bot.id, name: bot.name ?? "", color: bot.color ?? "#888" },
      });
      host.appendDecision(host.DATA_DIR, {
        threadId: bot.threadId, requestId, botId, botName: bot.name,
        tool: "rules_update", summary: copy.detail, decision: "card-shown", source: "member-card",
      });
      let resolve!: (result: { body: Record<string, unknown> }) => void;
      const answer = new Promise<{ body: Record<string, unknown> }>((done) => { resolve = done; });
      entry = { requestId, at: Date.now(), answer, resolve };
      pending.set(key, entry);
    }
    const waiting: Pending = entry;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const outcome = await Promise.race([
      waiting.answer,
      new Promise<"waiting">((done) => { timer = setTimeout(() => done("waiting"), HOLD_MS); timer.unref?.(); }),
    ]);
    clearTimeout(timer);
    if (outcome === "waiting") {
      // The proxy sends the request again (drivers/agents-client.ts) and
      // finds this same card.
      json(res, APPROVAL_WAITING_STATUS, { error: "This waits for the bot owner's card.", code: APPROVAL_WAITING_CODE });
      return true;
    }
    json(res, 200, outcome.body);
    return true;
  }

  /** The owner's answer on the card: Confirm writes the change through the
   * same rules write rules_update uses; Cancel drops it. Only the owner's
   * own identity (verified server-side) settles it. True when this route
   * settled the answer. */
  function resolveRulesChange(res: unknown, args: { threadId: string; requestId: string; behavior: string; answererPrincipalId?: string }): boolean {
    const host = getHost();
    const { json } = host;
    const message = host.store.messagesFor(args.threadId).find(
      (row: any) => row.card?.requestId === args.requestId && row.card.rulesChangeRequest,
    );
    const card = message?.card;
    if (!card) return false;
    const request: RulesChangeRequestCardData = card.rulesChangeRequest;
    const answerer = String(args.answererPrincipalId ?? "").trim().toLowerCase();
    if (!answerer || answerer !== request.ownerId.trim().toLowerCase()) {
      json(res, 403, { error: "Only the bot owner can answer this approval." });
      return true;
    }
    if (card.answered || card.dismissed || card.expired) {
      json(res, 200, { ok: true, alreadySettled: true });
      return true;
    }
    const settle = (body: Record<string, unknown>) => {
      for (const [key, entry] of pending) if (entry.requestId === args.requestId) {
        pending.delete(key);
        entry.resolve({ body });
      }
    };
    if (args.behavior !== "allow") {
      host.store.patchMessage(args.threadId, message.id, { card: { ...card, answered: "deny" } });
      host.appendDecision(host.DATA_DIR, {
        threadId: args.threadId, requestId: args.requestId, botId: request.botId, botName: card.from?.name,
        tool: "rules_update", summary: card.subtitle, decision: "user-denied", source: "user",
      });
      settle({ ok: false, error: DECLINED });
      json(res, 200, { ok: true, outcome: "rejected" });
      return true;
    }
    const result = host.updateRules(request.botId, {
      action: request.action,
      ...(request.text !== undefined ? { text: request.text } : {}),
      ...(request.oldText !== undefined ? { oldText: request.oldText } : {}),
      ...(request.set !== undefined ? { set: request.set } : {}),
    }, { threadId: args.threadId, actor: "person", via: "member-rule-card" });
    if (!result.ok) {
      // The request became impossible (the passage it named is gone): the
      // card closes with a clear line and the waiting bot hears the refusal.
      const language = host.languageOfPerson(request.ownerId) === "en" ? "en" : "fr";
      host.store.patchMessage(args.threadId, message.id, {
        card: { ...card, dismissed: true, held: personWord(language, "memberRules.card.impossible"), heldCode: "memberRules.card.impossible" },
      });
      host.appendDecision(host.DATA_DIR, {
        threadId: args.threadId, requestId: args.requestId, botId: request.botId, botName: card.from?.name,
        tool: "rules_update", summary: card.subtitle, decision: "user-denied", source: "user",
      });
      settle({ ok: false, error: result.error });
      json(res, writeStatus(result.code), { error: result.error });
      return true;
    }
    host.store.patchMessage(args.threadId, message.id, { card: { ...card, answered: "allow", appliedAt: Date.now() } });
    host.appendDecision(host.DATA_DIR, {
      threadId: args.threadId, requestId: args.requestId, botId: request.botId, botName: card.from?.name,
      tool: "rules_update", summary: card.subtitle, decision: "user-approved", source: "user",
    });
    settle({ ok: true, path: result.path, ...(result.set !== undefined ? { set: result.set } : {}), ...(result.entry !== undefined ? { entry: result.entry } : {}), lines: result.lines, bytes: result.bytes });
    json(res, 200, { ok: true, outcome: "allowed-once" });
    return true;
  }

  return { rulesWait, resolveRulesChange };
}