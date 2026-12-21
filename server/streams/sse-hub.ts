/** The SSE hub state of server/index.ts (issue #5799, lot L4 of the split
 * plan): the live client set, the audience-change fence and the frame
 * counters. Pure move from server/index.ts: every declaration keeps its
 * body byte-for-byte and index.ts destructures the hub where the first
 * name used to live; the bus subscribers and the fan-out glue there call
 * the moved functions. */
import { randomUUID } from "node:crypto";
import { ReplayBuffer } from "./sse-replay.ts";
import type { SseClient } from "../index-leaves/sseClient.ts";

export function createSseHub() {
const sseClients = new Set<SseClient>();

/** The frame at which a bot's audience last changed (see the SSE route). */
let audienceChangedAt = 0;
/** A bot's audience changed: end every member stream. Each reconnects at
 * once with its cursor, which now predates the change, so it is answered
 * with a fresh snapshot of exactly what that person may see. Admin and
 * owner streams are untouched. */
function audienceChanged(): void {
  audienceChangedAt = lastSeq;
  for (const client of sseClients) {
    if (client.viewer.kind === "member") client.close();
  }
}

/** Every frame is numbered, and the last few hundred are kept, so a client
 * whose connection dropped can ask for what it missed instead of
 * re-downloading every transcript. The desktop reconnects in milliseconds
 * and barely needs this; a phone reconnects every time it unlocks.
 *
 * The stream id makes the cursor safe across restarts: sequence numbers
 * begin again at 1 on boot, so a cursor from a previous run must be
 * rejected rather than used to replay a different run's frames. It rides
 * inside the SSE `id:` field, which means a browser EventSource resumes
 * correctly through its own Last-Event-ID with no client code at all. */
const STREAM_ID = randomUUID().slice(0, 8);
const configuredSseHeartbeatMs = Number(process.env.SAGAX_SSE_HEARTBEAT_MS);
const SSE_HEARTBEAT_MS =
  Number.isFinite(configuredSseHeartbeatMs) && configuredSseHeartbeatMs > 0
    ? configuredSseHeartbeatMs
    : 15_000;
let lastSeq = 0;
// Cap the replay buffer by count and by size.
const replayBuffer = new ReplayBuffer();

/** Screen frames are the only kind a client can decline. */
const wants = (client: SseClient, kind: string) => kind !== "screen" || client.screens;

  return {
    sseClients,
    audienceChanged,
    STREAM_ID,
    configuredSseHeartbeatMs,
    SSE_HEARTBEAT_MS,
    replayBuffer,
    wants,
    get audienceChangedAt() { return audienceChangedAt; },
    set audienceChangedAt(value) { audienceChangedAt = value; },
    get lastSeq() { return lastSeq; },
    set lastSeq(value) { lastSeq = value; },
  };
}