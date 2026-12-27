// What the bot's memory, rules and documents tools write (server/routes/internal-memory.ts): at once in an ordinary
// turn; in a confined one, once the person said yes on a card (server/approvals/confined-writes.ts). Both go through
// the same functions here, with the same answers.
import type { ConfinedWriteAnswer as Answer, ConfinedWriteKind, ConfinedWritePayload, ConfinedWrites } from "../approvals/confined-writes.ts";
import { TEAM_MEMORY_KINDS, type TeamMemoryKind } from "../memory/team-memory.ts";
import { recordsForTurnBot } from "../person-memory/turn-records.ts";
import { applyMemoryUpdate, type MemoryUpdate } from "../workspace/workspace.ts";
import { applyRulesUpdate, docRefusal, type RulesUpdate } from "../workspace/workspace-tools.ts";
import { handleMemoryRecord, memoryRecordRefusal, type MemoryRecordCall } from "./internal-memory-records.ts";

export type MemoryWriteKind = Exclude<ConfinedWriteKind, "thread-title" | "service" | "mcp-server" | "person-message" | "page-source" | "page-delete">;
/** What these writes need of the server (part of InternalMemoryDeps). */
export interface MemoryWriterDeps {
  updateGroupMemory(groupId: string, update: { action: unknown; text?: unknown; oldText?: unknown; until?: unknown }, opts: { source: string }): { ok: true } | { ok: false; code?: string; error?: string; [k: string]: unknown };
  updateMemory(botId: string, update: { action: unknown; text?: unknown; oldText?: unknown; until?: unknown }, opts: { source: string }): { ok: true } | { ok: false; code?: string; error?: string; [k: string]: unknown };
  appendMemoryLog(botId: string, text: unknown, opts: { source: string }): { ok: true } | { ok: false; code?: string; error?: string; [k: string]: unknown };
  updateRules(botId: string, update: Record<string, unknown>, opts: { threadId: string; via?: string }): { ok: true; journal?: unknown; [k: string]: unknown } | { ok: false; code?: string; error?: string; [k: string]: unknown };
  updateDoc(botId: string, update: Record<string, unknown>, opts: { threadId: string; via?: string }): { ok: true; journal?: unknown; [k: string]: unknown } | { ok: false; code?: string; error?: string; [k: string]: unknown };
  /** #4439: a bot's team memory entry, kept at once (TeamMemory.save). */
  saveTeamMemory(
    section: string | undefined,
    entry: { kind: TeamMemoryKind; name: string; detail: string; aliases?: string[] },
    meta: { botId: string; botName: string; threadId: string; at: number },
  ): { entry: { id: string; kind: string; name: string; detail: string; aliases: string[] }; replaced?: unknown };
  /** What a confined turn writes waits for the person's yes. */
  confinedWrites: Pick<ConfinedWrites, "carries" | "waits" | "ask">;
  appendDecision(row: {
    threadId: string;
    requestId: string;
    botId: string;
    botName: string;
    tool: string;
    summary: string;
    decision: string;
    source: string;
  }): void;
}
type Update = { action: unknown; text?: unknown; oldText?: unknown; until?: unknown };

/** How a document changed by an approved write is told from the others (HeartbeatManager.written). */
export const APPROVED_CONFINED_WRITE = "confined";

const words = (...parts: unknown[]) => parts.filter((part) => typeof part === "string" && part.trim()).join(" · ");
/** A change as the card quotes it: what goes (after a minus), then what comes. */
const changed = ({ oldText, text }: Update) => typeof oldText === "string" && oldText.trim() ? words(`- ${oldText}`, text ? `+ ${String(text)}` : "") : words(text);
const refusedAs = (code: unknown) => code === "conflict" ? 409 : code === "over-budget" ? 413 : code === "missing" ? 404 : 400;

interface Writer {
  /** `approved`: the person said yes to it, after the turn. */
  now(payload: any, approved: boolean): Answer;
  /** What no yes could save, refused before any card. */
  refusal(payload: any): Answer | null;
  text(payload: any): string;
  shows(payload: any): Record<string, unknown>;
  /** What the card does not show of where it is written. */
  where?(payload: any): Record<string, unknown>;
}

const invalid = (result: { ok: true } | { ok: false; code: string; error: string }): Answer | null =>
  !result.ok && result.code === "invalid" ? { status: 400, body: { ...result } } : null;

function writers(deps: MemoryWriterDeps): Record<MemoryWriteKind, Writer> {
  const workspace = (result: { ok: boolean; code?: string; journal?: unknown }): Answer => {
    const { journal: _journal, ...reply } = result;
    return { status: result.ok ? 200 : refusedAs(result.code), body: reply };
  };
  const via = (approved: boolean) => (approved ? { via: APPROVED_CONFINED_WRITE } : {});
  const record = (payload: Omit<MemoryRecordCall, "action" | "records">): MemoryRecordCall => ({ action: "add", records: recordsForTurnBot(payload.botId, payload.threadId), ...payload });
  return {
    memory: {
      now: ({ botId, update, source }) => { const result = deps.updateMemory(botId, update, { source }); return { status: result.ok ? 200 : result.code === "conflict" ? 409 : 400, body: { ...result } }; },
      refusal: ({ update }) => invalid(applyMemoryUpdate("", update as MemoryUpdate)),
      text: ({ update }) => changed(update), shows: ({ update }) => update,
    },
    "group-memory": {
      now: ({ groupId, update, source }) => { const result = deps.updateGroupMemory(groupId, update, { source }); return { status: result.ok ? 200 : result.code === "conflict" ? 409 : result.code === "over-budget" ? 413 : 400, body: { ...result } }; },
      refusal: ({ update }) => invalid(applyMemoryUpdate("", update as MemoryUpdate)),
      text: ({ update }) => changed(update), shows: ({ update }) => update, where: ({ groupId }) => ({ groupId }),
    },
    "memory-log": {
      now: ({ botId, text, source }) => { const result = deps.appendMemoryLog(botId, text, { source }); return { status: result.ok ? 200 : 400, body: { ...result } }; },
      refusal: ({ text }) => typeof text === "string" && text.trim() ? null : { status: 400, body: { ok: false, code: "invalid", error: "memory_log needs the text of what happened." } },
      text: ({ text }) => text, shows: ({ text }) => ({ text }),
    },
    rules: {
      now: ({ botId, threadId, update }, approved) => workspace(deps.updateRules(botId, update, { threadId, ...via(approved) })),
      refusal: ({ update }) => invalid(applyRulesUpdate("", update as RulesUpdate)),
      text: ({ update }) => changed(update), shows: ({ update }) => update,
    },
    docs: {
      now: ({ botId, threadId, update }, approved) => workspace(deps.updateDoc(botId, update, { threadId, ...via(approved) })),
      refusal: ({ update }) => { const refused = docRefusal(update); return refused && { status: 400, body: { ...refused } }; },
      text: ({ update }) => update.action === "delete" ? `- ${update.path}` : words(update.path, changed(update)), shows: ({ update }) => update,
    },
    "team-memory": {
      now: ({ section, entry, botId, botName, threadId }) => {
        let saved: ReturnType<MemoryWriterDeps["saveTeamMemory"]>;
        try {
          // #4439: the bot saves it itself, into the memory its person may
          // write (index.ts teamMemoryKeyFor: the bot owner's own on a server
          // several people use). The person edits or removes it on the memory
          // page, which names the bot and the time. An organization's Refuse
          // or Ask first rule on the tool held the call before this route.
          saved = deps.saveTeamMemory(section, { ...entry, kind: entry.kind as TeamMemoryKind }, { botId, botName, threadId, at: Date.now() });
        } catch (error) {
          return { status: 400, body: { error: error instanceof Error ? error.message : String(error) } };
        }
        const kept = saved.entry;
        const summary = `${kept.kind[0]!.toUpperCase()}${kept.kind.slice(1)}: ${kept.name}${kept.aliases.length ? ` (also ${kept.aliases.join(", ")})` : ""}: ${kept.detail}`;
        deps.appendDecision({
          threadId, requestId: kept.id, botId, botName,
          tool: "save_team_memory", summary, decision: "auto-approved", source: "team-memory",
        });
        return { status: 201, body: { status: "saved", entryId: kept.id, summary, ...(saved.replaced ? { replaced: true } : {}) } };
      },
      refusal: ({ entry }) => (TEAM_MEMORY_KINDS as readonly string[]).includes(entry.kind) && entry.name.trim() && entry.detail.trim() ? null : { status: 400, body: { error: "save_team_memory needs kind, name, and detail." } },
      text: ({ entry }) => words(entry.name, entry.detail), shows: ({ entry }) => entry, where: ({ section }) => ({ section: section ?? null }),
    },
    "memory-record": {
      now: (payload) => handleMemoryRecord(record(payload)),
      refusal: (payload) => memoryRecordRefusal(record(payload)) ?? (typeof payload.body.text === "string" && payload.body.text.trim() ? null : { status: 400, body: { error: "memory_record_add needs text." } }),
      text: ({ body }) => words(body.text), shows: ({ body }) => body,
    },
  };
}

/** Writes at once, or draws the card a confined turn's write waits on; at once there too when an Always allow the person
 * kept for that very write answers. */
export function createMemoryWrites(deps: MemoryWriterDeps) {
  const all = writers(deps);
  for (const [kind, writer] of Object.entries(all) as Array<[MemoryWriteKind, Writer]>) deps.confinedWrites.carries(kind, {
    yes: (payload) => {
      const { status, body } = writer.now(payload, true);
      return status < 400 ? { ok: true } : { ok: false, status, error: String(body.error ?? "Nothing was written.") };
    },
  });
  return (from: { botId: string; threadId: string }, kind: MemoryWriteKind, payload: ConfinedWritePayload): Answer => {
    const writer = all[kind];
    if (!deps.confinedWrites.waits(from.threadId)) return writer.now(payload, false);
    const input = writer.shows(payload);
    return writer.refusal(payload)
      ?? deps.confinedWrites.ask({ botId: from.botId, threadId: from.threadId }, { kind, payload, text: writer.text(payload), input, ...(writer.where ? { exact: { ...writer.where(payload), input } } : {}) })
      ?? writer.now(payload, true);
  };
}
