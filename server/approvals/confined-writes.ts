/** What a confined turn installs or writes for later turns (a service, the bot's memory, rules and documents, the title
 * of a room thread, what a page refreshes itself with), what it writes to another person of the organization and the
 * page it deletes wait for the person's yes on a card [D-20261222-017, D-20261222-022]. Whether the turn is confined
 * is decided in one place, server/index-leaves/botmailConfined.ts; an ordinary turn writes at once and never reaches a
 * card here. An email's turn and a text's go through the same function: what the person already said yes to, on the card
 * a text's request draws before it is served (answered-in-app.ts) or with an Always allow kept for that very request
 * [D-20261222-102, M-20261224-016], goes on with no other card.
 *
 * What was asked is kept on the server, in a private file, until the card is answered: the yes carries out exactly
 * that, after a restart too. Nothing is saved anywhere else before the yes, so a card closed any other way (a refusal, a
 * skip, a Stop, its age, its conversation deleted) leaves nothing to clean up. No turn starts from the answer, so the card
 * holds no run (noHold). */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { heardSource } from "../../shared/confined-by.ts";
import { writeFileAtomic } from "../atomic.ts";
import { isAtRestRefusal, noteAtRestWrite, readAtRestTextSync } from "../encryption/content-at-rest.ts";
import { redactSecretsInText } from "../redact.ts";
import type { VaultKeySource } from "../vault/vault-key-source.ts";
import { answeredInApp } from "./answered-in-app.ts";
import { HELD_NOTE } from "./auto-approve.ts";
import { alwaysAllowHolds } from "./always-allow-holds.ts";
import { openPrivate, printOf, sealPrivate } from "./confined-private.ts";
import { wholeCallDigest } from "./owner-approval.ts";
import { approvalAction, type ApprovalWords } from "../../shared/approval-describe.ts";

export type ConfinedWriteKind =
  | "memory" | "memory-log" | "memory-record" | "team-memory" | "group-memory" | "rules" | "docs" | "thread-title" | "service" | "mcp-server"
  | "person-message" | "page-source" | "page-delete";

export type ConfinedWritePayload = Record<string, unknown>;

export interface ConfinedWriteRequest {
  kind: ConfinedWriteKind;
  /** What the yes carries out. */
  payload: ConfinedWritePayload;
  /** The words the card quotes, whole in `input`. */
  text: string;
  /** Everything the yes carries out, as the card's details show it. */
  input: Record<string, unknown>;
  /** Unchanged page settings for the summary only, never arguments of the call. */
  effective?: { source?: unknown; interval_seconds?: number };
  /** What makes it this very request, when `input` does not say it all: what an Always allow keeps. */
  exact?: unknown;
  /** Its keys and tokens, and what may hold one: sealed in the file, never on the card nor in the rule. */
  secret?: Record<string, unknown>;
  /** Nothing in `secret` reads as a key: without a credential store it is kept as it is, and not refused. */
  clear?: boolean;
}

type Carried = { ok: true } | { ok: false; status?: number; error: string };

/** What carries a kind out once the person said yes. */
export interface ConfinedWriteCarrier {
  yes(payload: ConfinedWritePayload, secret?: Record<string, unknown>): Carried | Promise<Carried>;
}
export interface ConfinedWriteAnswer { status: number; body: Record<string, unknown> }

export interface ConfinedWrites {
  carries(kind: ConfinedWriteKind, carrier: ConfinedWriteCarrier): void;
  /** Whether what this conversation's turn writes now needs a yes it does not have yet. */
  waits(threadId: string): boolean;
  /** Draws the card, or finds the one that already asks the same thing. Null: an Always allow the person kept for this
   * very request answers, and the caller goes on with it. */
  ask(from: { botId: string; threadId: string }, request: ConfinedWriteRequest): ConfinedWriteAnswer | null;
  /** The person's answer; null when the card is not one of these. */
  settle(threadId: string, requestId: string, behavior: string): Promise<ConfinedWriteAnswer> | null;
  /** Drops what was asked on a card that is closed now (a skip, its age, its conversation deleted). */
  forgetClosed(): void;
  /** Drops what waits for those bots and in those conversations, whatever its card: their person's account is deleted. */
  forget(botIds: ReadonlySet<string>, threadIds: ReadonlySet<string>): void;
}

/** What "Always allow" on that card keeps. */
export interface ConfinedRule { tool: string; scope: Record<string, string>; description: string; from?: "unproven" }

/** What the yes carries out, and nothing of what the card says of it. */
interface Row extends Pick<ConfinedWriteRequest, "kind" | "payload"> {
  sealed?: string;
  /** The same, as it is: nothing in it reads as a key and no credential store could seal it. */
  open?: Record<string, unknown>;
  requestId: string;
  botId: string;
  threadId: string;
}

interface CardMessage { id: string; card?: { requestId?: string; confinedRequest?: unknown; answered?: string; dismissed?: boolean; expired?: boolean; [key: string]: unknown } }

export interface ConfinedWritesDeps {
  confined(threadId: string): boolean;
  source?(threadId: string): string | null;
  /** What its card offers to keep (none while the organization keeps no such rule), and the rule that answers now. */
  always(from: { botId: string; threadId: string }, request: ConfinedRule, exact: unknown): { offered?: ConfinedRule; kept?: { id: string } };
  /** The key its secrets are sealed with. */
  key?(): VaultKeySource;
  bot(botId: string): { id: string; name: string; color?: unknown } | null | undefined;
  /** The words of the person who answers this bot's cards. */
  words(botId: string, threadId: string): ApprovalWords;
  messages(threadId: string): readonly CardMessage[];
  append(threadId: string, message: Record<string, unknown>): { id: string };
  patch(threadId: string, messageId: string, patch: Record<string, unknown>): void;
  notify(botId: string, threadId: string, requestId: string, line: string): void;
  journal(row: { threadId: string; requestId: string; botId: string; botName?: string; tool: string; summary: string; decision: "card-shown" | "user-approved" | "user-denied" | "auto-approved"; source: string; rule?: string }): void;
  file: string;
}

/** The tool each kind is named by on its card (shared/approval-describe.ts). */
const TOOL: Record<ConfinedWriteKind, string> = {
  memory: "memory_update", "memory-log": "memory_log", "memory-record": "memory_record_add", "team-memory": "save_team_memory", "group-memory": "group_memory_update",
  rules: "rules_update", docs: "docs_update", "thread-title": "rename_thread", service: "add_mcp_server", "mcp-server": "add_mcp_server",
  "person-message": "message_user", "page-source": "update_artifact", "page-delete": "delete_page",
};
const SENTENCE: Record<ConfinedWriteKind, string> = {
  memory: "approval.confined.memory", "memory-log": "approval.confined.memory", "memory-record": "approval.confined.memory", "team-memory": "approval.confined.memory",
  "group-memory": "approval.confined.groupMemory", rules: "approval.confined.rules", docs: "approval.confined.docs", "thread-title": "approval.confined.threadTitle",
  service: "approval.confined.service", "mcp-server": "approval.confined.service",
  "person-message": "approval.confined.personMessage", "page-source": "approval.confined.pageSource", "page-delete": "approval.confined.pageDelete",
};
const QUOTED_MAX = 600;
const RULE_QUOTED_MAX = 240;

/** What the card of a confined turn's proposal (a skill, a profile, a model, a rule) says beside its own words: where it
 * comes from. Its answer starts no turn, so it holds no run (noHold): one would wait for ever. */
export const CONFINED_PROPOSAL = { held: HELD_NOTE["approval.held.confined"], heldCode: "approval.held.confined", noHold: true as const };

export const CONFINED_WRITE_WAITS = "Not done yet: this turn comes from an email, a phone message or a trigger, so the person decides on the card now shown in this conversation. If they say yes, Sagax does exactly this by itself; if they refuse, nothing is kept. Do not ask for it again; go on with the rest.";

const redacted = (value: unknown): unknown => typeof value === "string" ? redactSecretsInText(value) : Array.isArray(value) ? value.map(redacted)
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, redacted(one)])) : value;
const open = (card: CardMessage["card"]): boolean => Boolean(card && !card.answered && !card.dismissed && !card.expired);

export function createConfinedWrites(deps: ConfinedWritesDeps): ConfinedWrites {
  const carriers = new Map<ConfinedWriteKind, ConfinedWriteCarrier>();
  let rows: Row[] | null = null;
  /** Yeses being carried out: a second one meanwhile is one too many. */
  const settling = new Set<string>();
  const cardOf = (threadId: string, requestId: string) => deps.messages(threadId).find((message) => message.card?.requestId === requestId && message.card.confinedRequest);

  function kept(): Row[] {
    if (rows) return rows;
    try {
      const saved = JSON.parse(readAtRestTextSync(deps.file)) as { version?: number; rows?: Row[] };
      rows = saved.version === 1 && Array.isArray(saved.rows) ? saved.rows : [];
    } catch (error) {
      // a file whose key is locked is not an empty one
      if (isAtRestRefusal(error)) throw error;
      rows = [];
    }
    return rows;
  }
  function keep(next: Row[]): void {
    mkdirSync(dirname(deps.file), { recursive: true });
    writeFileAtomic(deps.file, JSON.stringify({ version: 1, rows: next }), { mode: 0o600 });
    noteAtRestWrite(deps.file);
    rows = next;
  }
  /** Gone with its card, however that one was closed. */
  const waiting = () => kept().filter((row) => open(cardOf(row.threadId, row.requestId)?.card));

  return {
    carries(kind, carrier) { carriers.set(kind, carrier); },
    waits: (threadId) => deps.confined(threadId) && !answeredInApp(threadId),
    ask({ botId, threadId }, { secret: asked, clear, exact, ...request }) {
      const bot = deps.bot(botId);
      const requestId = randomUUID();
      const said = redactSecretsInText(request.text).trim();
      const words = deps.words(botId, threadId);
      const origin = heardSource(deps.source?.(threadId)) ? "heard" : "outside";
      const context = words.t(`approval.confined.${origin}`);
      const subtitle = words.t(SENTENCE[request.kind], { context, name: bot?.name ?? "", text: said.length > QUOTED_MAX ? `${said.slice(0, QUOTED_MAX).trimEnd()}…` : said });
      const tool = TOOL[request.kind];
      const key = asked && deps.key?.();
      const open = clear && key?.kind !== "key" ? asked : undefined;
      const secret = open ? undefined : asked;
      if (secret && key?.kind !== "key") return { status: 503, body: { error: "The credential store is unavailable on this server, so nothing was added." } };
      const print = secret && key?.kind === "key" ? { print: printOf(secret, key.key) } : open ? { print: wholeCallDigest(JSON.stringify(open)) } : {};
      // the very request, in any conversation of the bot's: never its conversation, its date or where it is filed
      const very = { kind: request.kind, exact: exact ?? request.input, ...print };
      const { offered, kept: rule } = deps.always({ botId, threadId }, {
        tool: `confined:${tool}`, scope: { call: wholeCallDigest(JSON.stringify(very)) }, description: subtitleOfRule(words, tool, said),
      }, very);
      if (rule) {
        deps.journal({ threadId, requestId, botId, botName: bot?.name, tool, summary: subtitle, decision: "auto-approved", source: "owner-rule", rule: rule.id });
        return null;
      }
      const answer = { status: 202, body: { waiting: true, code: "waits_for_person", text: CONFINED_WRITE_WAITS } };
      const live = waiting();
      // as it is read back from the file
      const payload = JSON.parse(JSON.stringify({ ...request.payload, ...print })) as ConfinedWritePayload;
      if (live.some((row) => row.botId === botId && row.threadId === threadId && row.kind === request.kind && isDeepStrictEqual(row.payload, payload))) return answer;
      // kept before it is shown: a card always has what its yes carries out
      keep([...live, { kind: request.kind, payload, requestId, botId, threadId, ...(secret && key?.kind === "key" ? { sealed: sealPrivate(secret, key.key) } : open ? { open } : {}) }]);
      // full-access: exempt (a confined turn never runs at Full)
      deps.append(threadId, {
        role: "bot", kind: "options",
        ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}),
        card: {
          title: words.t("approval.confined.title"), subtitle, options: ["Allow", "Deny"], requestId, tool, toolInput: JSON.stringify(redacted(request.input)),
          confinedRequest: { kind: request.kind, context: origin, ...(request.effective && { effective: JSON.stringify(redacted(request.effective)) }) }, noHold: true, ...(offered ? { ownerRule: offered } : {}),
        },
      });
      deps.journal({ threadId, requestId, botId, botName: bot?.name, tool, summary: subtitle, decision: "card-shown", source: "confined" });
      deps.notify(botId, threadId, requestId, subtitle);
      return answer;
    },
    settle(threadId, requestId, behavior) {
      return cardOf(threadId, requestId) ? answered(threadId, requestId, behavior) : null;
    },
    forgetClosed() {
      const live = waiting();
      if (live.length !== kept().length) keep(live);
    },
    forget(botIds, threadIds) {
      const stays = kept().filter((row) => !botIds.has(row.botId) && !threadIds.has(row.threadId));
      if (stays.length !== kept().length) keep(stays);
    },
  };

  async function answered(threadId: string, requestId: string, behavior: string): Promise<ConfinedWriteAnswer> {
    const settled = { status: 409, body: { error: "This request is already settled." } };
    const message = cardOf(threadId, requestId)!;
    if (!open(message.card) || settling.has(requestId)) return settled;
    if (behavior !== "allow" && behavior !== "deny") return { status: 400, body: { error: "behavior must be allow or deny" } };
    const row = kept().find((one) => one.requestId === requestId && one.threadId === threadId);
    const carrier = row && carriers.get(row.kind);
    if (!row || !carrier) {
      deps.patch(threadId, message.id, { card: { ...message.card, expired: true, options: [] } });
      return { status: 409, body: { error: "This request is no longer available: nothing was changed." } };
    }
    settling.add(requestId);
    try {
      if (behavior === "allow") {
        const key = row.sealed ? deps.key?.() : undefined;
        if (row.sealed && key?.kind !== "key") return { status: 503, body: { error: "The credential store is unavailable on this server: nothing was changed." } };
        const done = await carrier.yes(row.payload, row.sealed && key?.kind === "key" ? openPrivate(row.sealed, key.key) : row.open);
        // the card stays: the person can try again, or refuse
        if (!done.ok) return { status: done.status ?? 409, body: { error: done.error } };
      }
      // read again: what the answer wrote on it meanwhile (the rule it kept) stays
      const card = (cardOf(threadId, requestId) ?? message).card as { tool: string; subtitle: string };
      deps.patch(threadId, message.id, { card: { ...card, answered: behavior } });
      keep(waiting());
      deps.journal({ threadId, requestId, botId: row.botId, botName: deps.bot(row.botId)?.name, tool: card.tool, summary: card.subtitle, decision: behavior === "allow" ? "user-approved" : "user-denied", source: "user" });
      return { status: 200, body: { ok: true, outcome: behavior === "allow" ? "allowed-once" : "rejected" } };
    } finally {
      settling.delete(requestId);
    }
  }
}

/** What the kept rule names, on one line. */
const subtitleOfRule = (words: ApprovalWords, tool: string, said: string): string => {
  const line = said.replace(/\s+/g, " ");
  return `${approvalAction(tool, undefined, undefined, words)} (${line.length > RULE_QUOTED_MAX ? `${line.slice(0, RULE_QUOTED_MAX).trimEnd()}…` : line})`;
};

/** The app's confined writes, wired to the host. */
export function confinedWritesOf(getHost: () => Record<string, any>, file: string): ConfinedWrites {
  const writes = createConfinedWrites({
    file,
    source: (threadId) => getHost().botmailConfined.askedBy(threadId),
    confined: (threadId) => getHost().botmailConfined(threadId),
    always: ({ botId, threadId }, request, exact) => {
      const host = getHost();
      const bot = host.store.bot(botId);
      if (!bot || !alwaysAllowHolds({})) return {};
      const offered: ConfinedRule = host.exactRule(threadId, request, exact);
      return { offered, kept: host.keptCardRule(bot, threadId, offered, host.autoAnswerStepUp(bot, threadId, { tool: request.tool.slice("confined:".length), summary: request.description })) };
    },
    key: () => getHost().vaultKeySource(),
    bot: (botId) => getHost().store.bot(botId),
    words: (botId, threadId) => {
      const host = getHost();
      const bot = host.store.bot(botId);
      return host.serverApprovalWords(host.languageOfPerson(bot ? host.approvalOwnerId(bot, threadId) : undefined));
    },
    messages: (threadId) => getHost().store.messagesFor(threadId),
    append: (threadId, message) => getHost().store.appendMessage(threadId, message),
    patch: (threadId, messageId, patch) => getHost().store.patchMessage(threadId, messageId, patch),
    notify: (botId, threadId, requestId, line) => {
      const host = getHost();
      const bot = host.store.bot(botId);
      // full-access: exempt (a confined turn never runs at Full)
      if (bot) host.notify(host.deliverableNotification("approval", bot, threadId, line, { ...(bot.avatarUrl ? { avatarUrl: bot.avatarUrl } : {}), requestId }));
    },
    journal: (row) => { const host = getHost(); host.appendDecision(host.DATA_DIR, row); },
  });
  writes.carries("thread-title", {
    yes: ({ groupId, threadId, title }) => getHost().store.renameGroupTask(groupId, threadId, title) ? { ok: true } : { ok: false, status: 404, error: "This room thread is gone." },
  });
  return writes;
}
