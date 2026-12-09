// @ts-nocheck
/** scopeApprovalMessage (#1388). Pure move from server/index.ts. */
import { approvalAudience, approvalDelivery } from "../approvals/approval-audience.ts";
import { serverApprovalWords } from "../approvals/approval-words.ts";
import english from "../../src/locales/en.json" with { type: "json" };
import type { WireMessage } from "../../shared/wire.ts";
import { redactSecretsInText } from "../../shared/redact.ts";
export type Host = Record<string, any>;

export function createScopeApprovalMessage(getHost: () => Host): any {
function scopeApprovalMessage<T>(threadId: string, message: T, viewer: ApprovalViewer): T{
  const host = getHost();

  if (!message || typeof message !== "object") return message;
  const row = message as { kind?: unknown; card?: unknown; from?: { botId?: string }; access?: { ownerPrincipalId: string; detail?: string } };
  // An access card's provider words go to the owner and admins only.
  if (row.kind === "access" && row.access?.detail && viewer.userId) {
    const person = host.principals.byId(viewer.userId);
    return host.accessCardForViewer(row, { principalId: viewer.userId, admin: person?.local === true || person?.orgRole === "admin" }) as T;
  }
  if (!host.isApprovalCardMessage(row)) return message;
  // A team-memory card is the team's (cardAnswerRefusal): a person who can
  // use a bot of that section gets the card itself, not "waiting on owner".
  // #4451: an admin's view of an organization approval is answered by the
  // person of the conversation it sits in (that admin), never the asking bot's owner
  const adminView = (row.card as { approvalOrigin?: { admin?: unknown } } | undefined)?.approvalOrigin?.admin === true;
  const bot = adminView ? host.store.botByThread(threadId) : host.botForApproval(threadId, row);
  if (host.teamMemoryMemberMayAnswer(threadId, row.card as { teamMemoryRequest?: { section?: unknown } } | undefined, viewer.userId, bot?.id)) return message;
  const audience = bot
    ? approvalAudience({ ownerUserId: host.cardAnswererId(bot, threadId, row.card as { destinationAnswerer?: unknown } | undefined), host: host.approvalHostOf(bot) })
    : { userId: "\0", deviceId: null as string | null };
  const ownerName = bot ? host.approvalOwnerName(audience.userId) : "the owner";
  const projected = approvalDelivery({
    audience,
    viewer,
    message: message as { card?: unknown },
    ownerName
  }) as T;
  // The plain text carries the same audience as the rich request. Storing
  // it on the row would bypass the card-only projection in a shared chat.
  // Web and iOS read the structured card for options rows. The text is
  // available to renderers that fall back when they cannot draw the card.
  if (projected !== message) return projected;
  const { card, text } = message as Pick<WireMessage, "card" | "text">;
  if (!card?.plain || text) return projected;
  const words = serverApprovalWords(card.plain.locale);
  const status = card.expired ? "approval.pill.expired"
    : card.skipped ? "approval.pill.skipped"
      : card.answered === "deny" ? "approval.status.denied"
        : card.answered === "allow" ? (
            card.alwaysAllowed || card.customRuleSaved || card.ruleSaved?.behavior === "allow" ? "approval.pill.alwaysAllowed" : "approval.pill.allowedOnce"
          ) : undefined;
  const translated = status && words.t(status);
  const heading = status ? (translated === status ? english[status] : translated) : card.plain.title;
  return { ...message, text: redactSecretsInText([heading, card.plain.line].filter(Boolean).join("\n")) };


}
  return scopeApprovalMessage;
}
