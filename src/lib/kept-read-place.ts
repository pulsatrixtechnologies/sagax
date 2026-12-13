// An in-place ask about a passage the reader is looking at is still a send.
// The transcript must not treat it as "take me to the bottom": the reader
// stays on that passage, including when the saved copy replaces the optimistic
// row (both carry this send id).
const keptSendIds = new Set<string>();

export function keepReadPlace(sendId: string): void {
  keptSendIds.add(sendId);
}

export function readPlaceKept(messageId: string | null | undefined, sendId?: string): boolean {
  if (sendId && keptSendIds.has(sendId)) return true;
  if (messageId?.startsWith("optimistic-") && keptSendIds.has(messageId.slice("optimistic-".length))) return true;
  return false;
}
