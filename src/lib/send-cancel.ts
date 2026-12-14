// Cancelling a reply that has not left yet (parité chat 47).
// `local`: the optimistic row is up and the POST has not started.
// `inflight`: the request is on the wire. Cancelling then is refused.
// A missing id is treated as already gone: the server may already have it.

type Phase = "local" | "inflight";

const phase = new Map<string, Phase>();
const cancelled = new Set<string>();
/** The sends whose words left the message box (SendAction.fromMessageBox). */
const leftMessageBox = new Set<string>();

export function beginLocalSend(sendId: string, fromMessageBox = false): void {
  if (cancelled.has(sendId)) return;
  phase.set(sendId, "local");
  if (fromMessageBox) leftMessageBox.add(sendId);
}

/** True when a cancel puts this send's words back into the message box they
 * left. False for a send that never touched the box (a chosen suggestion):
 * its cancel only removes it, and the draft and its files stay as they are. */
export function sendLeftMessageBox(sendId: string): boolean {
  return leftMessageBox.has(sendId);
}

/** True when this send may still be posted. False when the person cancelled
 * it while it was only local. */
export function claimInFlightSend(sendId: string): boolean {
  if (cancelled.has(sendId)) return false;
  phase.set(sendId, "inflight");
  return true;
}

export function finishSend(sendId: string): void {
  phase.delete(sendId);
  cancelled.delete(sendId);
  leftMessageBox.delete(sendId);
}

export function cancelLocalSend(sendId: string): "cancelled" | "already-sending" {
  if (phase.get(sendId) !== "local") return "already-sending";
  cancelled.add(sendId);
  phase.delete(sendId);
  return "cancelled";
}

/** Test isolation. */
export function resetSendCancel(): void {
  phase.clear();
  cancelled.clear();
  leftMessageBox.clear();
}
