/** Whether someone from outside the organization may have spoken in what a bot is about to sum up: a call, a meeting, a
 * conversation listened to [D-20261226-008]. The turn is then confined, as one that answers a line nothing proves the
 * sender of is: the summary is written, and each action asks the person (botmailConfined.ts holds the rule; this says
 * only whose voices were heard). Between people of the organization the turn is an ordinary one.
 *
 * A voice is inside when the server can tell whose it is: a number a person of the organization gave as their own, a
 * voice the device named after one of them. A voice it cannot name is from outside. */
import type { ConfinedBy } from "../../shared/confined-by.ts";
import type { MeetingOccurrence, MeetingServiceDeps } from "../meetings/meeting-requests.ts";
import { confinedByUnproven, unprovenSourceOf } from "../messages/written-by.ts";

export interface Heard {
  /** What names it, kept as a digest: an "Always allow" given there answers for that one alone, and for a number called,
   * for its other calls and texts too. */
  from: string;
  /** The names the voices carry. */
  names?: readonly string[];
  invitation?: { principalId: string; addresses: string[] };
  /** The numbers called. */
  numbers?: readonly string[];
}
export interface OutsideVoiceDeps {
  /** The people of this server's organization, as they are now. */
  people(): readonly { id: string; kind?: string; email?: string; disabledAt?: number; consoleDisabled?: { at: number; by: string }; mergedInto?: string; names: readonly (string | undefined)[] }[];
  /** Every number that person gave as their own, whichever bot it was for. */
  numbersOf(principalId: string): readonly (string | undefined)[];
}

const folded = (name: string | undefined): string => (name ?? "").normalize("NFKC").trim().toLowerCase();
const digits = (number: string | undefined): string => (number ?? "").replace(/\D/g, "");

export function createOutsideVoice(deps: OutsideVoiceDeps) {
  /** What confines the turn, or undefined when every voice is one of the organization's. */
  return (heard: Heard): ConfinedBy | undefined => {
    const verdict = confinedByUnproven(unprovenSourceOf(heard.from, heard.numbers ? "call" : "heard"));
    try {
      const names = heard.names ?? [], numbers = heard.numbers ?? [];
      if (!names.length && !numbers.length && !heard.invitation) return verdict;
      const people = deps.people().filter((one) => one.disabledAt === undefined && !one.consoleDisabled && !one.mergedInto);
      if (heard.invitation) {
        const { principalId, addresses } = heard.invitation;
        const members = new Map(people.filter((person) => person.email && person.kind !== "guest").map((person) => [person.email!.trim().toLowerCase(), person.id]));
        const participants = addresses.map((address) => members.get(address.trim().toLowerCase()));
        if (!participants.includes(principalId) || participants.includes(undefined)) return verdict;
      }
      const inside = names.every((name) => folded(name) && people.some((person) => person.names.some((one) => folded(one) === folded(name))))
        && numbers.every((number) => digits(number) && people.some((person) => deps.numbersOf(person.id).some((own) => digits(own) === digits(number))));
      return inside ? undefined : verdict;
    } catch {
      return verdict;
    }
  };
}

/** Only the calendar can identify participants for the online notetaker. Keep
 * its addresses out of the prompt, the transcript and the approval scope. */
export const summarizeMeeting = (
  startMeetingSummary: (botId: string, threadId: string, prompt: string, options: { confined?: ConfinedBy; transcript: string }) => void,
  outsideVoice: ReturnType<typeof createOutsideVoice>,
  participants?: (occurrence: MeetingOccurrence) => Promise<string[] | undefined>,
): MeetingServiceDeps["summarize"] =>
  async (botId, threadId, prompt, { transcript, ...occurrence }) => {
    let addresses: string[] | undefined;
    try {
      addresses = await participants?.(occurrence);
    } catch { /* An unreadable invitation leaves every voice unknown. */ }
    const invitation = addresses && { principalId: occurrence.principalId, addresses };
    startMeetingSummary(botId, threadId, prompt, { confined: outsideVoice({ from: occurrence.meeting, invitation }), transcript });
  };
