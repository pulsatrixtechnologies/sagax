// @ts-nocheck
/** incidentLedger + incidentContext (incidents zone). Pure move from
 * server/index.ts (issue #5799, lot L2). */
import { IncidentLedger, incidentRequest } from "../peers/incidents.ts";
export type Host = Record<string, any>;

export function createIncidentContext(getHost: () => Host): any {
  const host = getHost;
  // ── incidents: a broken run reaches the Primary Bot ──────────────────
  // A failed, stalled or unstartable run used to leave one chip in the thread
  // it died in and nothing anywhere else; the person found it hours later,
  // from a phone, by opening the desktop and reading every thread. The team
  // already has a role for this — the Primary Bot coordinates the section — so the
  // incident becomes a turn of the Primary Bot's, in its "Team incidents" thread,
  // with a link to the broken thread and retry_thread to act on it. What the
  // Primary Bot has to say then arrives as its message in the person's one
  // conversation with it (turn end, `incidentsReport`), so the person reads
  // one place: their conversation. Policy in server/peers/incidents.ts.
  const incidentLedger = new IncidentLedger();

  /** What the broken thread was about: the last thing asked there
   * (incidentRequest), and the last thing the bot said. */
  function incidentContext(threadId: string): { lastRequest: string | null; lastReply: string | null } {
    const messages = host().store.messagesFor(threadId);
    return {
      lastRequest: incidentRequest(messages),
      lastReply: messages.findLast((message) => message.role === "bot" && message.kind === "text" && message.text)?.text ?? null
    };
  }
  return { incidentLedger, incidentContext };
}