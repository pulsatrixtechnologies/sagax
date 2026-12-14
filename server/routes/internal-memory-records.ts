// memory_record and memory_record_add. Both are POST, so a confidential
// thread is refused before this runs; the handler refuses again so a read
// gives nothing either. The store is the bot's own person's, never another's:
// a conversation that belongs to someone else opens none (turn-records.ts).
// A fact is marked where it is said: the person's own conversation, or the room.
import type { MemoryDestination } from "../memory/memory-audience.ts";
import { factStamp } from "../person-memory/record-audience.ts";
import { addRecordFact, readRecordFor } from "../person-memory/record-lean.ts";
import { recordsForTurnBot } from "../person-memory/turn-records.ts";
import { noteTurnLean } from "../person-memory/turn-lean.ts";
import type { PersonRecords } from "../person-memory/record-store.ts";
import type { InternalMemoryBot, InternalMemoryDeps } from "./internal-memory.ts";
import type { InternalRouteContext } from "./internal-route.ts";

const CONFIDENTIAL = "This is a confidential thread: nothing from it is saved to memory or the daily log. Keep it in this thread; do not retry.";
const NARROW_ROOM = "This room is visible to fewer people than you are, so notes from it can't go into your memory. Keep them in the room.";
const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface MemoryRecordCall {
  action: "read" | "add";
  records: PersonRecords | null;
  confidential: boolean;
  memoryEnabled: boolean;
  /** Set when the room is visible to fewer people than the bot. */
  narrowerRoom?: boolean;
  /** Set on a room's turn, whatever the id. Absent: the person's own conversation. */
  roomId?: string;
  threadId: string;
  botId: string;
  body: { id?: unknown; text?: unknown; date?: unknown };
  today?: string;
}

export function handleMemoryRecord(input: MemoryRecordCall): { status: number; body: Record<string, unknown> } {
  if (input.confidential) return { status: 409, body: { error: CONFIDENTIAL, code: "confidential_thread" } };
  if (!input.memoryEnabled) return { status: 403, body: { error: "Memory is disabled for this bot." } };
  if (input.narrowerRoom) return { status: 403, body: { error: NARROW_ROOM } };
  const id = typeof input.body.id === "string" ? input.body.id.trim() : "";
  if (!id || !input.records) return { status: 404, body: { error: `no such record: ${id}` } };
  // A room stays a room when its id cannot be written as a mark: it then
  // reads no fact, and never reads as the person's own conversation.
  const audience: MemoryDestination | undefined = input.roomId === undefined
    ? undefined
    : { kind: "room", ...(ROOM_ID.test(input.roomId) ? { id: input.roomId } : {}) };
  const options = { ...(audience ? { audience } : {}), ...(input.today ? { today: input.today } : {}) };
  if (input.action === "read") {
    const read = readRecordFor(input.records, id, options);
    if (!read) return { status: 404, body: { error: `no such record: ${id}` } };
    const facts = read.facts.map(({ mark, date, text, source }) => ({ mark, date, text, source }));
    if (facts.length) noteTurnLean(input.threadId, [{ id: read.id, title: read.title, facts }]);
    return { status: 200, body: { ok: true, id: read.id, title: read.title, kind: read.kind, facts } };
  }
  const text = typeof input.body.text === "string" ? input.body.text : "";
  const date = typeof input.body.date === "string" ? input.body.date.trim() : "";
  const added = addRecordFact(input.records, id, {
    text,
    date,
    source: "conversation",
    readers: factStamp(audience),
    item: input.threadId,
    meta: { actor: "bot", via: "tool", botId: input.botId, threadId: input.threadId },
  });
  if (!added.ok) return { status: added.status, body: { error: added.error } };
  return { status: 200, body: { ok: true, id: added.id, title: added.title, mark: added.mark, added: added.added } };
}

/** POST /api/internal/memory/record and /record/add. */
export async function answerMemoryRecord(
  deps: InternalMemoryDeps,
  ctx: InternalRouteContext,
  sender: InternalMemoryBot,
  action: "read" | "add",
): Promise<void> {
  const { res, json, capability, readBody } = ctx;
  const body = (await readBody()) ?? {};
  const threadId = capability.threadId;
  const room = deps.groupByThread(threadId);
  const result = handleMemoryRecord({
    action,
    records: recordsForTurnBot(sender.id, threadId),
    confidential: deps.isConfidentialThread(threadId),
    memoryEnabled: sender.memoryEnabled !== false,
    ...(room ? { roomId: room.id, narrowerRoom: !deps.roomFeedsBot(room, sender) } : {}),
    threadId,
    botId: sender.id,
    body,
  });
  json(res, result.status, result.body);
}
