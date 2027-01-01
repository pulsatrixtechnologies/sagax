// @ts-nocheck
/** confirmHeldCard (#1388). Pure move from server/index.ts. */
import { alwaysAllowHolds } from "../approvals/always-allow-holds.ts";
import { randomUUID } from "node:crypto";
import { destructiveKindOf, wholeCallDigest } from "../approvals/owner-approval.ts";
import { openSafetyHold, safetyHoldOpen } from "../safety/safety-review.ts";
import { HELD_NOTE } from "../approvals/auto-approve.ts";
import { argumentRecordTexts } from "../../shared/card-record-texts.ts";
import { awaitedPerson } from "../turns/global-turn-limit.ts";
export type Host = Record<string, any>;

export function createConfirmHeldCard(getHost: () => Host): any {
async function confirmHeldCard(request: { threadId?: string; botId?: string; tool?: string; summary: string; allowKey?: string; fingerprint?: string; toolInput?: string; ruleDescription?: string; toolHints?: { product: string; productId: string };
  /** How long the card waits, when not the safety review's own time; all that is asked, for a rule that keeps it exactly; the card's plain words. */
  waitMs?: number; proposed?: unknown; /** what is asked is not known whole: no rule can be kept for it, and none answers it */ once?: boolean; lidReturn?: true; destinationAnswerer?: string; /** where it is asked from, when the turn itself does not say it (keptCardRule.ts) */ source?: string; /** why it is held, when it is not the provider that asks */ heldCode?: keyof typeof HELD_NOTE; plain?: NonNullable<Message["card"]>["plain"] }) {
  const host = getHost();
  const { DATA_DIR, appendDecision, deliverableNotification } = host;

  const threadId = request.threadId;
  if (!threadId) return "deny";
  const bot = (request.botId ? host.store.bot(request.botId) : undefined) ?? host.store.botByThread(threadId);
  const said = request.summary.replace(/\s+/g, " ").trim();
  // a cut line says so: the card then does not say it again above its whole words
  const summary = said.length > 500 ? `${said.slice(0, 499).trimEnd()}…` : said;
  // 2026-10-19 ("Toujours permettre" on every card): Always allow keeps
  // this exact held action (its fingerprint) for this bot; kept, it passes
  // and the journal names the rule
  // #2091: a held action without a fingerprint keeps the digest of its summary
  const fingerprint = request.fingerprint ?? wholeCallDigest(said.slice(0, 500) || request.tool || "action");
  // on a turn nothing proves the sender of, only a rule kept for this very request from that source answers (D-20261222-102)
  const destructive = destructiveKindOf({ tool: request.tool ?? "", ...(request.toolInput ? { input: request.toolInput } : {}) });
  const offered = { tool: `safety:${request.tool ?? "action"}`, scope: { action: fingerprint }, description: request.ruleDescription ?? (summary || "This exact action"), ...(destructive ? { destructive } : {}) };
  const candidate = host.exactRule?.(threadId, offered, request.proposed ?? { summary, tool: request.tool, input: request.toolInput, fingerprint }, request.source) ?? offered;
  const kept = bot && !request.once ? host.keptCardRule(bot, threadId, candidate, host.autoAnswerStepUp(bot, threadId, { tool: request.tool ?? "action", summary }), request.source) : undefined;
  if (bot && kept) {
    appendDecision(DATA_DIR, { threadId, requestId: `safety-rule-${randomUUID()}`, botId: bot.id, botName: bot.name, tool: request.tool ?? "action", summary, decision: "auto-approved", source: "owner-rule", rule: kept.id });
    return "allow";
  }
  // QA 0.8.67 G5: the hold belongs to this conversation's turn; when the
  // turn ends (turn.completed) it is retired and the card marked expired.
  // A restart loses the in-memory hold but keeps the conversation. Only
  // retire sleep returns here. Other native approvals can use the same tool.
  if (request.lidReturn) {
    for (const { id, card } of host.store.messagesFor(threadId)) {
      if (!card?.lidReturn || card.answered || card.dismissed || !card.requestId || safetyHoldOpen(card.requestId)) continue;
      host.store.patchMessage(threadId, id, {
        card: { ...card, answered: "unavailable", dismissed: true, expired: true, options: [] }
      });
    }
  }
  const held = openSafetyHold(request.waitMs, { threadId, ...(bot?.id ? { botId: bot.id } : {}) });
  // never reached at Full (safety-review.ts reads the turn's level);
  // full-access: safety-confirm
  const message = host.store.appendMessage(threadId, {
    role: "bot",
    kind: "options",
    ...(request.lidReturn && bot ? { from: { botId: bot.id, name: bot.name, color: bot.color ?? "" } } : {}),
    card: {
      title: "Approval needed",
      subtitle: summary || "This action needs approval",
      options: ["Allow", "Deny"],
      requestId: held.requestId,
      ...(request.lidReturn ? { lidReturn: true, destinationAnswerer: request.destinationAnswerer } : {}),
      ...(request.tool ? { tool: request.tool } : {}),
      ...(request.toolInput ? { toolInput: request.toolInput } : {}),
      // M-20261210-001: an argument that is the id of a record the turn's person read here
      ...(() => { const recordTexts = request.toolInput && bot && host.recordLinksInReply ? argumentRecordTexts(request.toolInput, (text) => host.recordLinksInReply(text, threadId, bot), request.tool) : undefined; return recordTexts ? { recordTexts } : {}; })(),
      ...(request.toolHints ? { toolHints: request.toolHints } : {}),
      ...(request.allowKey ? { allowKey: request.allowKey } : {}),
      held: HELD_NOTE[request.heldCode ?? "approval.held.native"],
      heldCode: request.heldCode ?? "approval.held.native",
      ...(bot && !request.once && alwaysAllowHolds({}) ? { ownerRule: { ...candidate, from: candidate.from ?? "hold" as const } } : {}),
      ...(request.plain ? { plain: request.plain } : {})
    }
  });
  const holdNeedsKey = Boolean(bot && host.autoAnswerStepUp(bot, threadId, { tool: request.tool ?? "action", summary }).length);
  if (bot) host.notify(deliverableNotification("approval", bot, threadId, summary, {
    ...(bot.avatarUrl ? { avatarUrl: bot.avatarUrl } : {}),
    requestId: held.requestId,
    ...(holdNeedsKey ? { needsKey: true } : {})
  }));
  // The turn is held in the call that asked; a closing lid's card holds none.
  const answer = await awaitedPerson(host.store, request.lidReturn ? undefined : threadId, held.answer);
  if (answer === "timeout") {
    const stale = host.store.messagesFor(threadId).find((row) => row.id === message.id);
    if (stale?.card && !stale.card.answered) {
      host.store.patchMessage(threadId, message.id, {
        card: { ...stale.card, answered: "unavailable", dismissed: true, expired: true, options: [] }
      });
    }
  }
  return answer;

}
  return confirmHeldCard;
}
