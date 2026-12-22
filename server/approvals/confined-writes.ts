/** What a confined turn installs or writes for later turns (a service, the bot's memory, rules and documents, the title
 * of a room thread) waits for the person's yes on a card [D-20261222-017, D-20261222-022]. Whether the turn is confined
 * is decided in one place, server/index-leaves/botmailConfined.ts; an ordinary turn writes at once and never reaches a
 * card here.
 *
 * What was asked is kept on the server, in a private file, until the card is answered: the yes carries out exactly
 * that, after a restart too. No turn starts from the answer, so the card holds no run (noHold). A card that is closed any other way (a refusal, a Stop,
 * its age) leaves nothing. */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { writeFileAtomic } from "../atomic.ts";
import { isAtRestRefusal, noteAtRestWrite, readAtRestTextSync } from "../encryption/content-at-rest.ts";
import { redactSecretsInText } from "../redact.ts";
import { APPROVAL_EN, type ApprovalWords } from "../../shared/approval-describe.ts";

export type ConfinedWriteKind =
  | "memory" | "memory-log" | "memory-record" | "team-memory" | "group-memory" | "rules" | "docs" | "thread-title" | "service" | "mcp-server";

export type ConfinedWritePayload = Record<string, unknown>;

export interface ConfinedWriteRequest {
  kind: ConfinedWriteKind;
  /** What the yes carries out. */
  payload: ConfinedWritePayload;
  /** The words the card quotes, whole in `input`. */
  text: string;
  /** Everything the yes carries out, as the card's details show it. */
  input: Record<string, unknown>;
}

/** What carries a kind out once the person said yes, or cleans up after their refusal. */
export interface ConfinedWriteCarrier {
  yes(payload: ConfinedWritePayload): { ok: true } | { ok: false; status?: number; error: string };
  no?(payload: ConfinedWritePayload): void;
}

export interface ConfinedWrites {
  carries(kind: ConfinedWriteKind, carrier: ConfinedWriteCarrier): void;
  /** Whether this conversation's turn waits for a yes. */
  waits(threadId: string): boolean;
  /** Draws the card, or finds the one that already asks the same thing. */
  ask(from: { botId: string; threadId: string }, request: ConfinedWriteRequest): { status: 202; body: { waiting: true; code: "waits_for_person"; text: string } };
  /** The person's answer; null when the card is not one of these. */
  settle(threadId: string, requestId: string, behavior: string): { status: number; body: Record<string, unknown> } | null;
}

interface Row extends ConfinedWriteRequest {
  requestId: string;
  botId: string;
  threadId: string;
}

interface CardMessage { id: string; card?: { requestId?: string; confinedRequest?: unknown; answered?: string; dismissed?: boolean; expired?: boolean; [key: string]: unknown } }

export interface ConfinedWritesDeps {
  confined(threadId: string): boolean;
  bot(botId: string): { id: string; name: string; color?: unknown } | null | undefined;
  /** The words of the person who answers this bot's cards. */
  words(botId: string, threadId: string): ApprovalWords;
  messages(threadId: string): readonly CardMessage[];
  append(threadId: string, message: Record<string, unknown>): { id: string };
  patch(threadId: string, messageId: string, patch: Record<string, unknown>): void;
  notify(botId: string, threadId: string, requestId: string, line: string): void;
  journal(row: { threadId: string; requestId: string; botId: string; botName?: string; tool: string; summary: string; decision: "card-shown" | "user-approved" | "user-denied"; source: string }): void;
  file: string;
}

/** The tool each kind is named by on its card (shared/approval-describe.ts). */
const TOOL: Record<ConfinedWriteKind, string> = {
  memory: "memory_update", "memory-log": "memory_log", "memory-record": "memory_record_add", "team-memory": "save_team_memory", "group-memory": "group_memory_update",
  rules: "rules_update", docs: "docs_update", "thread-title": "rename_thread", service: "add_mcp_server", "mcp-server": "add_mcp_server",
};
const SENTENCE: Record<ConfinedWriteKind, string> = {
  memory: "approval.confined.memory", "memory-log": "approval.confined.memory", "memory-record": "approval.confined.memory", "team-memory": "approval.confined.memory",
  "group-memory": "approval.confined.groupMemory", rules: "approval.confined.rules", docs: "approval.confined.docs", "thread-title": "approval.confined.threadTitle",
  service: "approval.confined.service", "mcp-server": "approval.confined.service",
};
const QUOTED_MAX = 600;

/** What the card of a confined turn's proposal (a skill, a profile, a model, a rule) says beside its own words: where it
 * comes from. Its answer starts no turn, so it holds no run (noHold): one would wait for ever. */
export const CONFINED_PROPOSAL = { held: APPROVAL_EN["approval.held.confined"]!, heldCode: "approval.held.confined", noHold: true as const };

export const CONFINED_WRITE_WAITS = "Not done yet: this turn comes from an email or a phone message, so the person decides on the card now shown in this conversation. If they say yes, Sagax does exactly this by itself; if they refuse, nothing is kept. Do not ask for it again; go on with the rest.";

const redacted = (value: unknown): unknown => typeof value === "string" ? redactSecretsInText(value) : Array.isArray(value) ? value.map(redacted)
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, redacted(one)])) : value;
const open = (card: CardMessage["card"]): boolean => Boolean(card && !card.answered && !card.dismissed && !card.expired);

export function createConfinedWrites(deps: ConfinedWritesDeps): ConfinedWrites {
  const carriers = new Map<ConfinedWriteKind, ConfinedWriteCarrier>();
  let rows: Row[] | null = null;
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
    waits: (threadId) => deps.confined(threadId),
    ask({ botId, threadId }, request) {
      const answer = { status: 202 as const, body: { waiting: true as const, code: "waits_for_person" as const, text: CONFINED_WRITE_WAITS } };
      const live = waiting();
      // as it is read back from the file
      const payload = JSON.parse(JSON.stringify(request.payload)) as ConfinedWritePayload;
      if (live.some((row) => row.botId === botId && row.threadId === threadId && row.kind === request.kind && isDeepStrictEqual(row.payload, payload))) return answer;
      const bot = deps.bot(botId);
      const requestId = randomUUID();
      const said = redactSecretsInText(request.text).trim();
      const words = deps.words(botId, threadId);
      const subtitle = words.t(SENTENCE[request.kind], { name: bot?.name ?? "", text: said.length > QUOTED_MAX ? `${said.slice(0, QUOTED_MAX).trimEnd()}…` : said });
      // kept before it is shown: a card always has what its yes carries out
      keep([...live, { ...request, payload, requestId, botId, threadId }]);
      // full-access: exempt (a confined turn never runs at Full)
      deps.append(threadId, {
        role: "bot", kind: "options",
        ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}),
        card: { title: words.t("approval.confined.title"), subtitle, options: ["Allow", "Deny"], requestId, tool: TOOL[request.kind], toolInput: JSON.stringify(redacted(request.input)), confinedRequest: { kind: request.kind }, noHold: true },
      });
      deps.journal({ threadId, requestId, botId, botName: bot?.name, tool: TOOL[request.kind], summary: subtitle, decision: "card-shown", source: "confined" });
      deps.notify(botId, threadId, requestId, subtitle);
      return answer;
    },
    settle(threadId, requestId, behavior) {
      const message = cardOf(threadId, requestId);
      if (!message) return null;
      if (!open(message.card)) return { status: 409, body: { error: "This request is already settled." } };
      if (behavior !== "allow" && behavior !== "deny") return { status: 400, body: { error: "behavior must be allow or deny" } };
      const row = kept().find((one) => one.requestId === requestId && one.threadId === threadId);
      const carrier = row && carriers.get(row.kind);
      if (!row || !carrier) {
        deps.patch(threadId, message.id, { card: { ...message.card, expired: true, options: [] } });
        return { status: 409, body: { error: "This request is no longer available: nothing was changed." } };
      }
      if (behavior === "allow") {
        const done = carrier.yes(row.payload);
        // the card stays: the person can try again, or refuse
        if (!done.ok) return { status: done.status ?? 409, body: { error: done.error } };
      } else carrier.no?.(row.payload);
      deps.patch(threadId, message.id, { card: { ...message.card, answered: behavior } });
      keep(waiting());
      const card = message.card as { tool: string; subtitle: string };
      deps.journal({ threadId, requestId, botId: row.botId, botName: deps.bot(row.botId)?.name, tool: card.tool, summary: card.subtitle, decision: behavior === "allow" ? "user-approved" : "user-denied", source: "user" });
      return { status: 200, body: { ok: true, outcome: behavior === "allow" ? "allowed-once" : "rejected" } };
    },
  };
}

/** The app's confined writes, wired to the host. */
export function confinedWritesOf(getHost: () => Record<string, any>, file: string): ConfinedWrites {
  const writes = createConfinedWrites({
    file,
    confined: (threadId) => getHost().botmailConfined(threadId),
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
