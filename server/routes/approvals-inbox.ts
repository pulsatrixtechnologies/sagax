// The Approvals screen's data (2026-10-19, shared/approvals-inbox.ts):
//
//   GET  /api/approvals          { pending, history, scopes } for this person
//                                (history only with ?history=1; with
//                                ?waiting=1, `waiting`: what waits on the
//                                person, shared/waiting-items.ts, one bot's
//                                with &botId=, #3512)
//   POST /api/approvals/bulk     { decision: "allow" | "deny", items: [{ threadId, requestId }] }
//   GET  /api/approvals/journal  ?days=7|30: the Journal, every action of
//                                this person's own bots with what decided it
//                                (2026-10-26, shared/action-journal.ts)
//   POST /api/approvals/handled { botId, threadId, messageId, skip?, answered?, answer? }:
//                                a question in words marked handled (#2689),
//                                the waiting work told so (#3543); with skip,
//                                skipped (#3471); with answered, settled once
//                                the person's own words went to the work
//                                (`answer`: those words, a routine run's form
//                                is drawn answered with them, #4440)
//   POST /api/approvals/held/read { upTo }: what the signal gate held for
//                                the person (the list's `held`, #4233),
//                                read up to that time: cleared, so neither
//                                Today nor the brief says it again
//   POST /api/approvals/journal/test { rule: { id?, when, behavior, botId, riskScope } }:
//                                that rule replayed on the last 7 days
//
// The list and the answers come from server/index.ts (deps below): the same
// cards, owners, refusals and security-key gate as answering one card in a
// conversation. A bulk answer is a plain Allow once or Deny, nothing more:
// a body that tries to remember anything else (always, a command, a
// step-up) is refused whole; `rule: "allow"` keeps each card's own Always
// allow (2026-10-19), and the server decides again, card by card,
// which ones a bulk answer may cover (bulkPlan): never a question, a
// proposal, a card in a confidential thread, a card someone else answers,
// nor an Allow that needs a security key.
import {
  bulkPlan,
  INBOX_BULK_MAX,
  inboxKey,
  type InboxApproval,
  type InboxBulkRefusal,
  type InboxHeldSignal,
  type InboxLostAccess,
  type InboxPayload,
} from "../../shared/approvals-inbox.ts";
import type { OptionCardData } from "../../shared/wire.ts";
import { journalDays, type JournalPayload, type RuleTestDraft, type RuleTestResult } from "../../shared/action-journal.ts";
import type { JournalChain } from "../action-journal.ts";
import { isCustomRuleBehavior, isRiskClass, MAX_RULE_TEXT } from "../../shared/custom-rules.ts";
import { liveDecisionRefusal } from "../../shared/live-approval.ts";
import { approvalTypeOf } from "../approvals/approval-type.ts";
import { servedWaitingItems, waitingEntriesFrom, waitingItemsOfBot, withWaitingGroups } from "../../shared/waiting-items.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { PersonRequestSettle } from "../approvals/waiting-card-skip.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface InboxViewer {
  principalId: string;
}

export type InboxAnswer = { ok: true } | { ok: false; status: number; code: string; message: string };

export interface ApprovalsInboxDeps {
  /** The person asking, or null when no person is (a local service, a
   * bot's act session, an AI client): they get nothing here. */
  viewer(auth: RequestAuth): InboxViewer | null;
  /** Every open card this person may answer. */
  pending(auth: RequestAuth, viewer: InboxViewer): InboxApproval[];
  messages?(auth: RequestAuth, viewer: InboxViewer, open: InboxApproval[]): InboxPayload["messages"];
  /** #4438: the server's own cards read their facts again before they are
   * listed (a routine's fix card whose problem is over closes itself), so
   * the chat, its pinned card or Today never shows a settled one. `opened`:
   * the person just opened the list (`?opened=1`, the screen's first read,
   * never its polls): the bots also re-check their own cards of this person
   * whose facts are old. `botId`: the list is one bot's (its chat, its
   * pinned panel): only that bot re-checks; none (Today) is every bot. */
  recheck?(viewer: InboxViewer, opened: boolean, botId?: string): void;
  history(auth: RequestAuth, viewer: InboxViewer): InboxPayload["history"];
  scopes(auth: RequestAuth, viewer: InboxViewer): InboxPayload["scopes"];
  /** Answer one card, allow or deny, as this person; `rule` "allow" also
   * keeps that card's own Always allow (its exact scope). */
  answer(auth: RequestAuth, item: { threadId: string; requestId: string }, decision: "allow" | "deny", rule?: "allow"): Promise<InboxAnswer>;
  /** The Journal: this person's own bots' actions over `days`. */
  journal?(auth: RequestAuth, viewer: InboxViewer, days: number): JournalPayload;
  /** The chain sealed when each line was written. Export does not rehash. */
  sealedJournal?(auth: RequestAuth, viewer: InboxViewer): JournalChain;
  ignored?(viewer: InboxViewer): readonly string[];
  setIgnored?(viewer: InboxViewer, key: string, ignored: boolean): void;
  /** Drop ignored keys whose request is no longer among `openKeys`. */
  pruneIgnored?(viewer: InboxViewer, openKeys: readonly string[]): void;
  /** A rule (saved or a draft) replayed on the Journal's last 7 days with
   * the real matcher; a string is a refusal (400). */
  testRule?(auth: RequestAuth, viewer: InboxViewer, draft: RuleTestDraft): RuleTestResult | { error: string; status: number };
  /** #2689, #3471, #3543: settle one of the viewer's questions in words,
   * the one way: `handled` (the waiting work told it was marked handled
   * without an answer), `skipped` (told there is no answer) or `answered`
   * (the person's words already went to it). False when it is not one of
   * their open cards. */
  settle?(auth: RequestAuth, viewer: InboxViewer, item: { botId: string; threadId: string; messageId: string; answer?: string }, how: PersonRequestSettle): boolean;
  /** #4233: what the signal gate held for this person, oldest first, not
   * cleared by the read. */
  held?(auth: RequestAuth, viewer: InboxViewer): InboxHeldSignal[];
  /** #4233: the person read what was held up to `upTo` (ms): cleared. How
   * many were. */
  readHeld?(auth: RequestAuth, viewer: InboxViewer, upTo: number): number;
  /** [D-20261211-016] The viewer's bots whose engine access is refused
   * (server/engines/lost-engine-access.ts): the Inbox says each once, as a
   * notice. Theirs alone: nobody else's row is ever returned. */
  lostAccess?(auth: RequestAuth, viewer: InboxViewer): InboxLostAccess[];
  /** The clock of the waiting items' age (tests). */
  now?: () => number;
}

/** A rule test's body, or why not. Nothing is saved. */
export function parseRuleTestDraft(body: unknown): RuleTestDraft | string {
  const rule = body && typeof body === "object" && !Array.isArray(body) ? (body as { rule?: unknown }).rule : undefined;
  if (!rule || typeof rule !== "object" || Array.isArray(rule)) return "rule must be an object";
  const value = rule as Record<string, unknown>;
  if (typeof value.when !== "string" || !value.when.trim() || value.when.length > MAX_RULE_TEXT) return `rule.when must be 1 to ${MAX_RULE_TEXT} characters`;
  if (!isCustomRuleBehavior(value.behavior)) return "rule.behavior must be allow, ask or deny";
  if (value.botId !== null && value.botId !== undefined && (typeof value.botId !== "string" || !ID.test(value.botId))) return "rule.botId must be a bot id or null";
  if (value.id !== undefined && (typeof value.id !== "string" || !ID.test(value.id))) return "rule.id must be a rule id";
  const risks = value.riskScope ?? [];
  if (!Array.isArray(risks) || !risks.every(isRiskClass)) return "rule.riskScope must list risk classes";
  return {
    ...(typeof value.id === "string" ? { id: value.id } : {}),
    when: value.when.trim(),
    behavior: value.behavior,
    botId: typeof value.botId === "string" ? value.botId : null,
    riskScope: [...new Set(risks)],
  };
}

/** A card answered on its own only, never in a bulk answer: a send in the
 * person's name (outboundRequest, "Send as you?"), an admin's card, a bot
 * act, a team memory, a terminal, a meeting, anything that is not a plain
 * tool card or that a spoken answer could not settle either
 * (liveDecisionRefusal). */
export function inboxSpecialCard(card: OptionCardData): boolean {
  return Boolean(card.outboundRequest || card.adminApproval || card.heldCode || card.botActRequest || card.cwActionRequest || card.emailSendRequest
    || card.teamMemoryRequest || card.confidentialMemoryRequest || card.terminalRequest || card.meetingRequest
    || card.routineRequest || card.skillRequest || (card as { tighteningRequest?: unknown }).tighteningRequest
    || approvalTypeOf(card) !== "tool" || liveDecisionRefusal(card));
}

/** Fields a single card's answer may carry and a bulk answer never does.
 * 2026-10-19: `rule: "allow"` is the one widening a bulk Allow takes:
 * each card keeps its own Always allow, its exact scope, never a wider one. */
const WIDENING_FIELDS = ["always", "alwaysAllow", "rememberCommand", "stepUp", "message", "autoApprove", "refreshPermissions"] as const;
const ID = /^[\w-]{1,120}$/;
const REQUEST_ID = /^[\w:.-]{1,200}$/;

export type BulkResult =
  | { key: string; ok: true }
  | { key: string; ok: false; code: InboxBulkRefusal | "gone" | string; message?: string };

export function createApprovalsInboxRoutes(deps: ApprovalsInboxDeps): RouteHandler {
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (method === "GET" && path === "/api/approvals") {
      const viewer = deps.viewer(auth);
      if (!viewer) return json(res, 403, { error: "Sign in to see your approvals.", code: "no_person" });
      res.setHeader("cache-control", "no-store");
      const countOnly = url.searchParams.get("count") === "1";
      const listBot = url.searchParams.get("botId");
      if (!countOnly) {
        try { deps.recheck?.(viewer, url.searchParams.get("opened") === "1", listBot && ID.test(listBot) ? listBot : undefined); } catch { /* a re-check never fails the list */ }
      }
      const open = [...new Map(deps.pending(auth, viewer).map(row => [row.key, row])).values()];
      const messages = url.searchParams.get("waiting") === "1" ? [] : deps.messages?.(auth, viewer, open) ?? [];
      deps.pruneIgnored?.(viewer, open.map((row) => row.key));
      const ignored = new Set(deps.ignored?.(viewer));
      const active: InboxApproval[] = [];
      const hidden: InboxApproval[] = [];
      for (const row of open) {
        (ignored.has(row.key) ? hidden : active).push(row);
      }
      // [D-20261211-016] with the count the bell polls, so the notice needs no request of its own
      const lostAccess = deps.lostAccess?.(auth, viewer) ?? [];
      if (countOnly) return json(res, 200, { count: active.length + messages.length, ...(lostAccess.length ? { lostAccess } : {}) });
      const pending = active.slice(0, 500);
      const payload: InboxPayload = {
        pending,
        count: active.length + messages.length,
        ...(messages.length ? { messages } : {}),
        ...(url.searchParams.get("ignored") === "1" ? { ignored: hidden } : {}),
        // the answered cards are read from the log only when asked for
        history: url.searchParams.get("history") === "1" ? deps.history(auth, viewer) : [],
        scopes: deps.scopes(auth, viewer),
      };
      // #4233: what waited (budget, quiet hours, FYI) reaches Today even
      // when the person has no brief; the brief takes what is still there
      const held = deps.held?.(auth, viewer) ?? [];
      if (held.length) payload.held = held;
      if (lostAccess.length) payload.lostAccess = lostAccess;
      // #3512: what waits on the person, read from the same rows (the pinned
      // row asks for one bot's): Today, the pinned row and the connector's
      // list count the same items. #3543: each with its message, so the
      // pinned row draws these items themselves
      if (url.searchParams.get("waiting") === "1") {
        const items = servedWaitingItems(waitingEntriesFrom(active, (deps.now ?? Date.now)()));
        const botId = url.searchParams.get("botId");
        payload.waiting = withWaitingGroups(botId ? waitingItemsOfBot(items, botId) : items);
      }
      return json(res, 200, payload);
    }

    if (method === "GET" && path === "/api/approvals/journal") {
      const viewer = deps.viewer(auth);
      if (!viewer || !deps.journal) return json(res, 403, { error: "Sign in to see your bots' journal.", code: "no_person" });
      res.setHeader("cache-control", "no-store");
      if (url.searchParams.get("export") === "1") return json(res, 200, deps.sealedJournal?.(auth, viewer) ?? { version: 1 as const, genesis: "0".repeat(64), entries: [] });
      return json(res, 200, deps.journal(auth, viewer, journalDays(url.searchParams.get("days"))));
    }
    if (method === "POST" && path === "/api/approvals/ignored") {
      const viewer = deps.viewer(auth);
      if (!viewer || !deps.setIgnored) return json(res, 403, { error: "Sign in to organize your approvals.", code: "no_person" });
      const body = await readBody(req) as Record<string, unknown> | null;
      const threadId = body?.threadId, requestId = body?.requestId, ignored = body?.ignored;
      if (typeof threadId !== "string" || !ID.test(threadId) || typeof requestId !== "string" || !requestId || typeof ignored !== "boolean") {
        return json(res, 400, { error: "threadId, requestId and ignored are required" });
      }
      const key = inboxKey(threadId, requestId);
      if (!deps.pending(auth, viewer).some((row) => row.key === key)) return json(res, 404, { error: "No such request.", code: "gone" });
      deps.setIgnored(viewer, key, ignored);
      return json(res, 200, { ok: true });
    }
    if (method === "POST" && path === "/api/approvals/handled") {
      const viewer = deps.viewer(auth);
      if (!viewer || !deps.settle) return json(res, 403, { error: "Sign in to mark a card handled.", code: "no_person" });
      const body = await readBody(req) as Record<string, unknown> | null;
      const botId = body?.botId, threadId = body?.threadId, messageId = body?.messageId;
      if (typeof botId !== "string" || !ID.test(botId) || typeof threadId !== "string" || !ID.test(threadId) || typeof messageId !== "string" || !ID.test(messageId)) {
        return json(res, 400, { error: "botId, threadId and messageId are required" });
      }
      const how: PersonRequestSettle = body?.skip === true ? "skipped" : body?.answered === true ? "answered" : "handled";
      // #4440: the person's words, which a routine run's form is drawn answered with
      const answer = how === "answered" && typeof body?.answer === "string" && body.answer.trim() ? body.answer.trim().slice(0, 2_000) : undefined;
      if (!deps.settle(auth, viewer, { botId, threadId, messageId, ...(answer ? { answer } : {}) }, how)) return json(res, 404, { error: "no such card", code: "gone" });
      return json(res, 200, { ok: true, outcome: how });
    }
    if (method === "POST" && path === "/api/approvals/held/read") {
      const viewer = deps.viewer(auth);
      if (!viewer || !deps.readHeld) return json(res, 403, { error: "Sign in to read what waited.", code: "no_person" });
      const body = await readBody(req) as Record<string, unknown> | null;
      const upTo = body?.upTo;
      if (typeof upTo !== "number" || !Number.isFinite(upTo) || upTo < 0) return json(res, 400, { error: "upTo must be a time in ms" });
      return json(res, 200, { ok: true, cleared: deps.readHeld(auth, viewer, upTo) });
    }
    if (method === "POST" && path === "/api/approvals/journal/test") {
      const viewer = deps.viewer(auth);
      if (!viewer || !deps.testRule) return json(res, 403, { error: "Sign in to test a rule.", code: "no_person" });
      const draft = parseRuleTestDraft(await readBody(req));
      if (typeof draft === "string") return json(res, 400, { error: draft });
      const result = deps.testRule(auth, viewer, draft);
      if ("error" in result) return json(res, result.status, { error: result.error });
      res.setHeader("cache-control", "no-store");
      return json(res, 200, result);
    }

    if (!(method === "POST" && path === "/api/approvals/bulk")) return PASS;
    const viewer = deps.viewer(auth);
    if (!viewer) return json(res, 403, { error: "Sign in to answer approvals.", code: "no_person" });
    const body = await readBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { error: "body must be a JSON object" });
    const record = body as Record<string, unknown>;
    // never "always" in bulk but each card's own Always allow (rule), which keeps that card's exact scope
    const widening = WIDENING_FIELDS.find((field) => record[field] !== undefined);
    if (widening) return json(res, 400, { error: `A bulk answer is Allow once or Deny only (${widening} is answered one card at a time).`, code: "bulk_once_only" });
    const decision = record.decision;
    if (decision !== "allow" && decision !== "deny") return json(res, 400, { error: "decision must be allow or deny" });
    if (record.rule !== undefined && !(record.rule === "allow" && decision === "allow")) {
      return json(res, 400, { error: "A bulk answer keeps Always allow only, with Allow.", code: "bulk_once_only" });
    }
    const rule = record.rule === "allow" ? "allow" as const : undefined;
    const items = record.items;
    if (!Array.isArray(items) || items.length === 0) return json(res, 400, { error: "items must list at least one approval" });
    if (items.length > INBOX_BULK_MAX) return json(res, 400, { error: `At most ${INBOX_BULK_MAX} approvals at once.` });
    const wanted: Array<{ threadId: string; requestId: string }> = [];
    for (const item of items) {
      const row = item as { threadId?: unknown; requestId?: unknown } | null;
      if (!row || typeof row.threadId !== "string" || typeof row.requestId !== "string" || !ID.test(row.threadId) || !REQUEST_ID.test(row.requestId)) {
        return json(res, 400, { error: "each item needs a threadId and a requestId" });
      }
      wanted.push({ threadId: row.threadId, requestId: row.requestId });
    }

    // What the screen showed is not trusted: plan again from the live cards.
    const live = new Map(deps.pending(auth, viewer).map((entry) => [entry.key, entry]));
    const results: BulkResult[] = [];
    const selected: InboxApproval[] = [];
    const seen = new Set<string>();
    for (const item of wanted) {
      const key = inboxKey(item.threadId, item.requestId);
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = live.get(key);
      if (!entry) results.push({ key, ok: false, code: "gone" });
      else selected.push(entry);
    }
    const plan = bulkPlan(selected, decision);
    // 2026-10-20 (security review): a bulk Always allow is the same action on
    // targets of the same type, each card with its own rule, or nothing
    if (rule) {
      const kinds = new Set(plan.answered.map((entry) => entry.alwaysKind ?? ""));
      if (kinds.has("") || kinds.size > 1) {
        return json(res, 409, { error: "A bulk Always allow takes the same action on targets of the same type only, each card with its own Always allow.", code: "bulk_mixed" });
      }
    }
    for (const { entry, reason } of plan.skipped) results.push({ key: entry.key, ok: false, code: reason });
    // One after the other, never in parallel: each answer settles its card
    // (and may resume a turn) before the next one is looked at.
    for (const entry of plan.answered) {
      const answer = await deps.answer(auth, { threadId: entry.threadId, requestId: entry.requestId }, decision, rule);
      results.push(answer.ok ? { key: entry.key, ok: true } : { key: entry.key, ok: false, code: answer.code, message: answer.message });
    }
    const answered = results.filter((result) => result.ok).length;
    return json(res, 200, { decision, answered, results });
  };
}
