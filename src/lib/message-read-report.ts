// Read a short summary aloud, or draft a bug report, from one message.
// The conversation hands in the messages this person can already read.
// Any other id is refused. Nothing is sent: the summary is spoken here,
// and the report only opens a draft after the person agrees.

import { voiceSummary } from "./voice-summary";

export type ReadableMessage = { id: string; text: string };

export type MessageReadResult = "spoken" | "reported" | "refused" | "skipped";

function readableText(messageId: string, readable: readonly ReadableMessage[]): string | null {
  const message = readable.find((item) => item.id === messageId);
  return message ? message.text : null;
}

/** Speak a short summary of one readable message. A message that is not in
 * `readable` is refused, and the speaker is not called. */
export function readShortSummary(input: {
  messageId: string;
  readable: readonly ReadableMessage[];
  speak: (summary: string, messageId: string) => void;
}): MessageReadResult {
  const text = readableText(input.messageId, input.readable);
  if (text === null) return "refused";
  const summary = voiceSummary(text);
  if (!summary) return "skipped";
  input.speak(summary, `${input.messageId}:summary`);
  return "spoken";
}

/** Draft a bug report from one readable message. A message that is not in
 * `readable` is refused, and nothing is opened. */
export function reportMessageBug(input: {
  messageId: string;
  readable: readonly ReadableMessage[];
  open: (text: string) => void;
}): MessageReadResult {
  const text = readableText(input.messageId, input.readable);
  if (text === null) return "refused";
  if (!text.trim()) return "skipped";
  input.open(text);
  return "reported";
}
