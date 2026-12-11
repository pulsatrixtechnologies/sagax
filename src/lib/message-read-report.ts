// Read a short summary aloud, or draft a bug report, from one message the
// menu was opened on. The menu passes the clicked message and the menu's
// message as two arguments: they are the same message when the person
// uses that menu, and any other clicked message is refused. Nothing is
// sent: the summary is spoken here, and the report only opens a draft
// after the person agrees.

import { voiceSummary } from "./voice-summary";

export type ReadableMessage = { id: string; text: string };

export type MessageReadResult = "spoken" | "reported" | "refused" | "skipped";

/** Speak a short summary of `clicked` when it is `menu`. Otherwise refused,
 * and the speaker is not called. */
export function readShortSummary(input: {
  clicked: ReadableMessage;
  menu: ReadableMessage;
  speak: (summary: string, messageId: string) => void;
}): MessageReadResult {
  if (input.clicked.id !== input.menu.id) return "refused";
  const summary = voiceSummary(input.clicked.text);
  if (!summary) return "skipped";
  input.speak(summary, `${input.clicked.id}:summary`);
  return "spoken";
}

/** Draft a bug report from `clicked` when it is `menu`. Otherwise refused,
 * and nothing is opened. */
export function reportMessageBug(input: {
  clicked: ReadableMessage;
  menu: ReadableMessage;
  open: (text: string) => void;
}): MessageReadResult {
  if (input.clicked.id !== input.menu.id) return "refused";
  if (!input.clicked.text.trim()) return "skipped";
  input.open(input.clicked.text);
  return "reported";
}
