// A finished run of a bot carries one time, under its last message (#9862):
// which message that is, and when the run finished.
import { isCancelledTranscriptRow } from "../../shared/client-cancel";
import { isPureLeakedSystemHarnessMessage } from "../../shared/system-message-guard.ts";
import type { Message } from "@/state/store";
import { startsNewStretch } from "./bot-exchange";

/** The time the run finished on its last message, null on its other messages. */
export type RunStamp = number | null;

/** A bot row drawn as a message bubble, so it has a bar to carry the time. */
function isBubble(message: Message): boolean {
  if (message.role !== "bot" || message.kind !== "text") return false;
  if (message.state || message.githubConnect || message.quietSummary || message.teamNote || message.attention
    || message.pagePublish || message.artifactCard || message.listening || message.outbound || message.peerOutcome
    || message.widget || (message.relayVia && message.relayTrace)) return false;
  if (isCancelledTranscriptRow(message)) return false;
  if (message.attachments?.length) return true;
  return Boolean(message.text) && !isPureLeakedSystemHarnessMessage(message.text);
}

/** Every bubble of a finished run, keyed by id. A run is one turn of one bot;
 * rows from before turn ids run until the next person's line. A turn still
 * running (`liveTurns`) is left out: its bubbles stay as they were. */
export function runStamps(messages: readonly Message[], liveTurns: ReadonlySet<string>): ReadonlyMap<string, RunStamp> {
  const runs = new Map<string, { finished: number; bubbles: string[] }>();
  let stretch = 0;
  let previousAt: number | undefined;
  for (const message of messages) {
    if (message.role === "user") {
      stretch += 1;
      previousAt = undefined;
      continue;
    }
    if (message.turnId && liveTurns.has(message.turnId)) continue;
    if (!message.turnId && startsNewStretch(previousAt, message.at)) stretch += 1;
    previousAt = message.at;
    const key = `${message.turnId ?? `-${stretch}`}/${message.from?.botId ?? ""}`;
    let run = runs.get(key);
    if (!run) runs.set(key, run = { finished: message.at, bubbles: [] });
    run.finished = Math.max(run.finished, message.at);
    if (isBubble(message)) run.bubbles.push(message.id);
  }
  const stamps = new Map<string, RunStamp>();
  for (const { finished, bubbles } of runs.values()) {
    bubbles.forEach((id, index) => stamps.set(id, index === bubbles.length - 1 ? finished : null));
  }
  return stamps;
}
