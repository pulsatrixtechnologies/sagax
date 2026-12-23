import { liveToolIds, type LiveToolRun } from "./tool-liveness.js";
import { failedTurnCause } from "../../shared/failed-turn.js";
import { redactSecretsInText } from "../../shared/redact.js";
import type { MessageRole } from "../../shared/outside-line.js";

/** The persisted message fields this pure projection needs. Keeping this
 * structural avoids pulling the renderer's TSX store into server tests. */
export interface TimelineMessage {
  id: string;
  role: MessageRole;
  kind: "text" | "options" | "activity" | "screen" | "video" | "secret" | "productKey" | "signin" | "routine.run" | "goal.run" | "digest" | "compaction" | "access" | "nudge" | "call" | "widget" | "app" | "routines" | "roster";
  text?: string;
  tool?: { name: string; summary?: string; ok?: boolean };
  png?: string;
  at: number;
  turnId?: string;
  turnTerminal?: boolean;
  turnCompletedAt?: number;
}

export interface TimelineEvent {
  id: string;
  at: number;
  label: string;
  state: "running" | "complete" | "failed" | "observed" | "unverified";
  kind: "task" | "tool" | "screen" | "result";
  /** Recorded command preview, not reconstructed input or tool output. */
  command?: string;
}

/** Turn an already-persisted transcript into a compact, honest timeline. It
 * deliberately derives only from events the harness has recorded — this UI
 * never guesses that an action or result happened. Incomplete tools only
 * read as running while they belong to the live turn. */
export function timelineEvents(messages: TimelineMessage[], run?: LiveToolRun): TimelineEvent[] {
  const live = liveToolIds(messages, run);
  const events: TimelineEvent[] = [];
  let sawUserInput = false;
  for (const message of messages) {
    if (message.kind === "text" && message.role === "user" && message.text?.trim()) {
      events.push({
        id: message.id,
        at: message.at,
        label: sawUserInput ? "User input" : "Task started",
        state: "observed",
        kind: "task",
      });
      sawUserInput = true;
    } else if (message.kind === "activity" && message.tool) {
      const cause = failedTurnCause(message.tool.name);
      const failed = message.tool.ok === false || cause !== null;
      events.push({
        id: message.id,
        at: message.at,
        label: redactSecretsInText(cause ?? message.tool.name),
        ...(message.tool.summary ? { command: redactSecretsInText(message.tool.summary) } : {}),
        // An activity is appended at tool start and patched with its outcome.
        // Until that patch arrives, do not imply that the action succeeded.
        // After a restart, a historical incomplete receipt is unverified, not running.
        state: failed ? "failed" : message.tool.ok === true ? "complete" : live.has(message.id) ? "running" : "unverified",
        kind: "tool",
      });
    } else if (message.kind === "screen") {
      events.push({ id: message.id, at: message.at, label: "Screen observed", state: "observed", kind: "screen" });
    } else if (message.kind === "text" && message.role === "bot" && message.text?.trim()) {
      events.push({ id: message.id, at: message.at, label: "Response recorded", state: "complete", kind: "result" });
    }
  }
  return events;
}

/** Export only the displayed activity, never chat text or raw provider data.
 * Apply the shared scrub again for older persisted messages. `labelOf` lets
 * the app copy the same words it shows (restart lines in the app's language). */
export function runLogText(events: TimelineEvent[], labelOf: (event: TimelineEvent) => string = (event) => event.label): string {
  return redactSecretsInText(events.map((event) =>
    `[${new Date(event.at).toISOString()}] ${event.state} · ${labelOf(event)}${event.command ? `\n  ${event.command}` : ""}`,
  ).join("\n"));
}
