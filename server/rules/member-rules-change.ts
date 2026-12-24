// [M-20261224-016, J-49] A member who only has use access to a shared bot
// cannot have its rules changed without a card: rules_update in that
// member's conversation does not write; it opens a confirmation card in the
// bot's owner's conversation, saying who asked, and the change applies
// through the same rules write when the owner confirms (Cancel drops it).
// The owner, an organization admin, and members with edit-or-above access
// change rules as before, with no card; documents and memory stay free.
import { newId } from "../contracts.ts";
import type { RulesChangeRequestCardData } from "../../shared/rules-change-request.ts";

export interface RulesChangeAsk {
  action: "append" | "replace" | "remove";
  text?: string;
  oldText?: string;
  set?: string;
}

/** The card copy: what the owner confirms, who asked, and what Confirm does. */
export function rulesChangeCardCopy(request: RulesChangeAsk & { requestedByName: string; botName: string }): { title: string; subtitle: string; detail: string } {
  const title = "Change this bot's rules?";
  const lines = [`Asked by ${request.requestedByName}, in their conversation with ${request.botName}.`];
  if (request.action === "append") {
    lines.push(`Add the rule: ${request.text}`);
  } else if (request.action === "replace") {
    lines.push(`Replace:\n${request.oldText}\nwith:\n${request.text}`);
  } else {
    lines.push(`Remove: ${request.oldText}`);
  }
  if (request.set) lines.push(`Rule set: ${request.set}`);
  lines.push("Confirm applies it to the bot's rules. Cancel drops it. Documents and memory are not touched.");
  return { title, subtitle: `${title} · ${request.requestedByName}`, detail: lines.join("\n") };
}

/** The status a refused write answers with, as the workspace routes map it. */
function writeStatus(code: string | undefined): number {
  return code === "conflict" ? 409 : code === "over-budget" ? 413 : code === "missing" ? 404 : 400;
}

export function createMemberRulesChange(getHost: () => Record<string, any>) {
  /** The rules change this turn waits on, or null to write as before: an
   * organization server, a person driving the turn, and that person below
   * edit access on the bot (use and run). The card waits in the owner's
   * conversation with the bot and says who asked. */
  function rulesWait(botId: string, threadId: string, ask: RulesChangeAsk): { requestedByName: string; messageId: string } | null {
    const host = getHost();
    if (host.IDENTITY.kind !== "perspicax") return null;
    const bot = host.store.bot(botId);
    if (!bot?.threadId) return null;
    const speaker: string | undefined = host.turnSpeakers.get(threadId);
    if (!speaker) return null;
    const ownerId = String(host.effectiveBotOwner(bot) ?? "");
    if (speaker.trim().toLowerCase() === ownerId.trim().toLowerCase()) return null;
    const viewer = host.authzViewerFromId(speaker);
    if (viewer?.orgAdmin) return null;
    const level = host.botLevel({ viewer, ...host.botFacts(bot) });
    if (host.atLeast(level, "edit")) return null;
    const requestedByName = host.adminPerson(speaker).name;
    const requestId = newId();
    const copy = rulesChangeCardCopy({ ...ask, requestedByName, botName: bot.name ?? "" });
    const payload: RulesChangeRequestCardData = {
      version: 1,
      requestId,
      botId,
      threadId,
      ownerId,
      requestedBy: speaker,
      requestedByName,
      action: ask.action,
      ...(ask.text !== undefined ? { text: ask.text } : {}),
      ...(ask.oldText !== undefined ? { oldText: ask.oldText } : {}),
      ...(ask.set !== undefined ? { set: ask.set } : {}),
      createdAt: Date.now(),
    };
    // full-access: isolation: another person's rules, the owner answers
    const message = host.store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: { ...copy, options: ["Confirm", "Cancel"], requestId, tool: "rules_update", rulesChangeRequest: payload },
      from: { botId: bot.id, name: bot.name ?? "", color: bot.color ?? "#888" },
    });
    host.appendDecision(host.DATA_DIR, {
      threadId: bot.threadId, requestId, botId, botName: bot.name,
      tool: "rules_update", summary: copy.detail, decision: "card-shown", source: "member-card",
    });
    return { requestedByName, messageId: message.id };
  }

  /** The owner's answer on the card: Confirm writes the change through the
   * same rules write rules_update uses; Cancel drops it. True when this
   * route settled the answer. */
  function resolveRulesChange(res: unknown, args: { threadId: string; requestId: string; behavior: string }): boolean {
    const host = getHost();
    const { json } = host;
    const message = host.store.messagesFor(args.threadId).find(
      (row: any) => row.card?.requestId === args.requestId && row.card.rulesChangeRequest,
    );
    const card = message?.card;
    if (!card) return false;
    if (card.answered || card.dismissed || card.expired) {
      json(res, 200, { ok: true, alreadySettled: true });
      return true;
    }
    const request: RulesChangeRequestCardData = card.rulesChangeRequest;
    if (args.behavior !== "allow") {
      host.store.patchMessage(args.threadId, message.id, { card: { ...card, answered: "deny" } });
      host.appendDecision(host.DATA_DIR, {
        threadId: args.threadId, requestId: args.requestId, botId: request.botId, botName: card.from?.name,
        tool: "rules_update", summary: card.subtitle, decision: "user-denied", source: "user",
      });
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
      // The card stays open: the owner may answer again once the passage it
      // named is current again.
      json(res, writeStatus(result.code), { error: result.error });
      return true;
    }
    host.store.patchMessage(args.threadId, message.id, { card: { ...card, answered: "allow", appliedAt: Date.now() } });
    host.appendDecision(host.DATA_DIR, {
      threadId: args.threadId, requestId: args.requestId, botId: request.botId, botName: card.from?.name,
      tool: "rules_update", summary: card.subtitle, decision: "user-approved", source: "user",
    });
    json(res, 200, { ok: true, outcome: "allowed-once" });
    return true;
  }

  return { rulesWait, resolveRulesChange };
}