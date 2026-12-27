// "Always allow" on the card of a request that came by email (M-20261224-016). It keeps that very request, as a text's card
// does (unproven-rule.ts: the same rule, whose source is the channel), and the card offers one more choice, said apart: every
// request of that tool that comes by email. Either answers an email's turn of that bot only, and no other turn.
//
// A rule kept anywhere else answers such a turn, a text's as much, only when the person said on the rule itself that it
// does (`OwnerRule.outside`, off until they turn it on where their rules are listed). It then answers what it answers in
// their own turn, and no more. On, it answers an application the person authorized (#9826) as it answers an email or a
// text [D-20261225-002]; off, such a request keeps its card each time and is answered only by the rule kept for that very
// request from that application.
import { approvalAction, ENGLISH_WORDS, parseToolId, type ApprovalWords } from "../../shared/approval-describe.ts";
import { ruleMatchesStart, type CustomRule, type TurnStart } from "../../shared/custom-rules.ts";

/** Where an email's request comes from, as a rule kept there says it. A text's source is a digest, so never this word. */
export const MAIL_SOURCE = "email";
/** The same for what a trigger of another kind brought: that kind, so an always kept for one answers for no other, nor for
 * an email [D-20261226-006]. */
const EVENT = "event:";
export const eventSource = (type: string): string => `${EVENT}${type}`;
export const fromEvent = (source: string | undefined): boolean => source?.startsWith(EVENT) === true;
/** In place of the digest of one request: any request of the rule's tool. */
export const ANY_CALL = "*";

/** Whether a kept scope is every request of its tool from that channel. A text never has one. */
export const coversWholeTool = (scope: Record<string, string>, source: string | undefined): boolean =>
  source === MAIL_SOURCE && Object.keys(scope).length === 2 && scope.call === ANY_CALL && scope.source === MAIL_SOURCE;

export interface MailToolRule { tool: string; scope: Record<string, string>; description: string; from: "unproven" }

const WORDS_KEY = "approval.rule.mailTool";
/** The second choice: the whole tool, for what comes by email. `shown`: the name the card gives the tool, when the rule's is not one a person reads. */
export function mailToolRule(tool: string, shown: string = tool, words: ApprovalWords = ENGLISH_WORDS): MailToolRule {
  const { server, name } = parseToolId(shown);
  const said = approvalAction(shown, undefined, undefined, words);
  const action = `${said.slice(0, 1).toLocaleUpperCase()}${said.slice(1)}${server ? ` (${name})` : ""}`.slice(0, 380);
  const worded = words.t(WORDS_KEY, { action });
  return { tool, scope: { call: ANY_CALL, source: MAIL_SOURCE }, description: worded === WORDS_KEY ? `${action}: every request of this tool that comes by email` : worded, from: "unproven" };
}

/** A file deletion can only be remembered as the exact request. */
export const fileDeletion = (tool: string): boolean => /^(?:delete|remove)_file$/i.test(parseToolId(tool).name);

/** A card that keeps an email's request, with its second choice. */
export function withMailTool<T extends Record<string, any>>(message: T, words: () => ApprovalWords | undefined): T {
  const { card } = message;
  if (message.kind !== "options" || card?.ownerRule?.from !== "unproven" || card.ownerRule.scope.source !== MAIL_SOURCE || card.ownerRuleTool || card.answered || fileDeletion(card.mcpTool ?? card.tool ?? card.ownerRule.tool)) return message;
  return { ...message, card: { ...card, ownerRuleTool: mailToolRule(card.ownerRule.tool, card.mcpTool ?? card.tool, words()) } };
}

/** Whether a rule kept in the app answers what comes from outside: only when it says so, and then whatever the source is,
 * an email, a text or an application the person authorized [D-20261225-002]. */
// Typed by shape, not by `OwnerRule`: importing that type from owner-approval.ts would close an import cycle.
export const answersOutside = (rule: { readonly outside?: true }): boolean => rule.outside === true;

/** The person's rules in their own words, as they are read for what comes from outside: an allow only when it says so,
 * whoever it names as starting the turn, since that says it too. What refuses or asks first is read as in any turn. */
export const wordRulesOutside = (rules: readonly CustomRule[], startedBy: TurnStart): CustomRule[] => rules
  .filter((rule) => (rule.behavior === "allow" ? answersOutside(rule) : ruleMatchesStart(rule, startedBy)))
  .map(({ startedBy: _start, ...rule }) => rule);
