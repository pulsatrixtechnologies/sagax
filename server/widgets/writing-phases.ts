// show_widget with presentation "writing" (D-20261209-004): the bot declares
// the phases of a piece of writing, the server stamps the ones it sees change
// and sends them live to the open bubble (src/components/LiveReply.tsx). No
// message is stored: the bubble becomes the normal answer when the turn ends.
// The stamps belong to one turn: a turn's start and its end (finished, stopped
// or failed) drop the conversation's track, so the next turn that declares the
// same labels never shows a duration it did not spend.
import { randomUUID } from "node:crypto";
import type { RuntimeEvent } from "../../shared/runtime-events.ts";
import { advanceWriting, parseWritingInput, type WritingTrack } from "../../shared/writing-phases.ts";
import type { AgentCardResult } from "./chat-card-types.ts";

const tracks = new Map<string, WritingTrack>();
const KEEP_MS = 60 * 60 * 1000;

export function postWriting(args: {
  threadId: string;
  root: unknown;
  publish?(event: RuntimeEvent): void;
  now?: number;
}): AgentCardResult {
  const parsed = parseWritingInput(args.root);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  if (!args.publish) return { ok: false, status: 409, error: "Writing phases are not available here." };
  const now = args.now ?? Date.now();
  for (const [key, track] of tracks) if (now - track.at > KEEP_MS) tracks.delete(key);
  const next = advanceWriting(tracks.get(args.threadId), parsed.phases, now);
  if (next.phases.every((phase) => phase.state === "done")) tracks.delete(args.threadId);
  else tracks.set(args.threadId, next.track);
  args.publish({
    eventId: randomUUID(), provider: "sagax", threadId: args.threadId, createdAt: new Date(now).toISOString(),
    type: "writing.phases", phases: next.phases,
  });
  return { ok: true, messageId: "", live: true };
}

/** A turn of the conversation started or ended: its stamps are not the next turn's. */
export function forgetWritingAtTurnEdge(event: RuntimeEvent): void {
  if (event.type === "turn.started" || event.type === "turn.completed") tracks.delete(event.threadId);
}
