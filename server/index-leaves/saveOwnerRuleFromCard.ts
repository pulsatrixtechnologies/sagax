// @ts-nocheck
/** saveOwnerRuleFromCard (#1388). Pure move from server/index.ts. */
import { cardNotRead } from "../approvals/aimed-answer.ts";
import { routineReviewRefusal } from "../routines/routine-origin.ts";
import { skillBatchReviewError, skillRuleCandidate } from "../skills/skill-batch.ts";
import { fromEvent, MAIL_SOURCE } from "../approvals/mail-rule.ts";
import { exactCandidate } from "../approvals/unproven-rule.ts";
export type Host = Record<string, any>;

export function createSaveOwnerRuleFromCard(getHost: () => Host): any {
function saveOwnerRuleFromCard(auth: RequestAuth, threadId: string, requestId: string, rule: unknown, behavior: string, ruleScope?: unknown, reviewedSha256?: string, shown?: unknown): { status: 400 | 403 | 404 | 409 | 500 | 503; error: string } | null {
  const host = getHost();

  if (rule === undefined || rule === null) return null;
  if (rule !== "allow" && rule !== "deny") return { status: 400, error: "rule must be allow or deny" };
  if (rule !== behavior) return { status: 400, error: "Always allow allows and Always deny denies." };
  const message = host.store.messagesFor(threadId).find((row) => row.card?.requestId === requestId);
  const card = message?.card;
  if (!message || !card) return { status: 404, error: "No such approval." };
  if (ruleScope !== undefined && ruleScope !== null && ruleScope !== "exact" && ruleScope !== "folder" && ruleScope !== "tool") return { status: 400, error: "ruleScope must be exact, folder or tool" };
  // 2026-10-26 (#1065): "folder" keeps the card's folder rule (every file
  // of the folder and its subfolders), only an allow, only where the card
  // offered it. An ordinary card has no `from`. An admin card offers the
  // folder only for a read of one agent root (`from: "admin"`, no writes).
  const wholeFolder = ruleScope === "folder";
  if (wholeFolder) {
    const folder = card.ownerRuleFolder;
    const ordinary = rule === "allow" && Boolean(folder) && card.ownerRule?.from === undefined;
    const adminRead = rule === "allow" && folder?.from === "admin" && folder.writes !== true && card.ownerRule?.from === "admin";
    if (!ordinary && !adminRead) {
      return { status: 409, error: "This approval cannot be remembered for the whole folder." };
    }
  }
  // "tool": every request of that tool that comes by email, only where the card said it apart (approvals/mail-rule.ts)
  const wholeTool = ruleScope === "tool";
  if (wholeTool && (rule !== "allow" || !card.ownerRuleTool)) return { status: 409, error: "This approval cannot be remembered for the whole tool." };
  const offered = wholeTool ? card.ownerRuleTool : card.ownerRule;
  if (!offered || card.answered || card.dismissed || card.expired) {
    return { status: 409, error: "This approval cannot be remembered as a rule." };
  }
  const bot = host.botForApproval(threadId, message);
  if (!bot) return { status: 404, error: "No such approval." };
  const caller = host.ruleManager(auth);
  // 2026-10-19 an admin's card is remembered by the person who answers
  // it (an admin, a holder of host.shell, or the owner holding
  // host.commands for their own bot's server command), as their own rule
  // for this bot; an Always deny there answers nothing (the card stays).
  // Always deny only where it answers something (shared/approval-rule-card.ts)
  if (rule === "deny" && !host.alwaysDenyOffered(card) && offered.from !== "admin") return { status: 400, error: "On this card, only Always allow is remembered." };
  const strict = card.adminApproval === true || card.serverCommandHolder === true;
  if (strict) {
    if (offered.from !== "admin") return { status: 409, error: "This approval cannot be remembered as a rule." };
    if (rule !== "allow") return { status: 400, error: "On an admin's card, only Always allow is remembered." };
    if (!caller || !host.strictRuleQualifies(caller, bot, card.adminApproval ? "admin" : "holder")) {
      return { status: 403, error: "Only a person who answers this card can save a rule for it." };
    }
  }
  const ownerId = strict ? caller! : host.cardAnswererId(bot, threadId, card);
  if (!caller || caller.toLowerCase() !== ownerId.toLowerCase()) return { status: 403, error: "Only the bot owner can save a rule." };
  const candidate: NonNullable<typeof card.ownerRule> = wholeFolder ? card.ownerRuleFolder! : offered;
  // #2091 (decided 2026-11-05): whatever the card offers is saved, the whole
  // tool included; no "cannot be remembered" refusal by caution
  // #5364: a sagax_settings Always allow without a bot target is person-wide
  const savedBotId = candidate.tool === "sagax_settings" && !candidate.scope?.target && candidate.from !== "unproven" ? null : bot.id;
  // a yes that does not say it showed the whole card keeps no rule: the answer is taken once, and the next card asks again
  // and its receipt says so (`ruleKept`, D-20261226-002)
  if (cardNotRead(host, threadId, requestId, { behavior, shown, reviewed: reviewedSha256 })) {
    host.store.patchMessage(threadId, message.id, { card: { ...card, ruleKept: false } });
    return null;
  }
  // a routine card confirmed only once it was read whole keeps no rule before
  // that either: the answer this rule comes with would be refused
  const review = card.routineRequest?.reviewFirst ? routineReviewRefusal(card.routineRequest, { ...host.routineActor(auth), reviewedSha256 }) : null;
  if (review) return { status: 409, error: review };
  const batch = card.skillRequest?.batch;
  const multiple = batch?.length > 1;
  if (multiple) {
    const error = skillBatchReviewError(batch, reviewedSha256);
    if (error) return { status: 409, error };
  }
  // Match the per-skill lookup used when staging future requests. The
  // aggregate scope describes the card only and must never grant a tool.
  // A text's card keeps the whole batch it shows, and nothing for one skill apart (D-20261222-102). An email's keeps each
  // skill it shows, with that exact content (M-20261224-016).
  const candidates = !multiple || wholeTool ? [candidate] : candidate.from !== "unproven" ? batch.map(skillRuleCandidate)
    : candidate.scope.source === MAIL_SOURCE || fromEvent(candidate.scope.source) ? batch.map((item) => exactCandidate(skillRuleCandidate(item), null, candidate.scope.source!, host.ruleWordsFor?.(threadId))) : [candidate];
  const inputs = candidates.map(item => ({
    ownerId, botId: savedBotId, tool: item.tool, scope: item.scope,
    ...(item.destructive ? { destructive: item.destructive } : {}),
    ...(item.from ? { from: item.from } : {}),
    ...(item.tool === "sagax:routine" && item.from === "unproven" && !wholeTool
      ? { createsRoutine: card.routineRequest?.operation?.action === "create" } : {}),
    behavior: rule, description: item.description
  }));
  let rules: OwnerRule[];
  try {
    rules = multiple ? host.ownerApprovals.addMany(inputs) : [host.ownerApprovals.add(inputs[0])];
    for (const saved of rules) {
      host.orgAudit({
        category: "approval", action: "approval.rule.save", target: host.auditBotTarget(bot.id),
        after: { rule: saved.id, behavior: saved.behavior, tool: saved.tool },
        actor: host.orgAuditActor(auth)
      });
    }
  } catch (error) {
    const status = (error as { status?: number }).status;
    return { status: status === 409 || status === 503 ? status : 500, error: error instanceof Error ? error.message : String(error) };
  }
  const saved = rules[0];
  host.store.patchMessage(threadId, message.id, { card: { ...card, ...(card.wholeText && rule === "allow" ? { ruleKept: true } : {}), ruleSaved: {
    id: saved.id, behavior: saved.behavior, description: multiple && !wholeTool ? candidate.description : saved.description,
  } } });
  return null;

}
  return saveOwnerRuleFromCard;
}
