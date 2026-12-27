/** Whether someone from outside the organization may have spoken in what a bot is about to sum up: a call, a meeting, a
 * conversation listened to [D-20261226-008]. The turn is then confined, as one that answers a line nothing proves the
 * sender of is: the summary is written, and each action asks the person (botmailConfined.ts holds the rule; this says
 * only whose voices were heard). Between people of the organization the turn is an ordinary one.
 *
 * A voice is inside when the server can tell whose it is: a number a person of the organization gave as their own, a
 * voice the device named after one of them. A voice it cannot name is from outside. */
import type { ConfinedBy } from "../../shared/confined-by.ts";
import type { MeetingServiceDeps } from "../meetings/meeting-requests.ts";
import { confinedByUnproven, unprovenSourceOf } from "../messages/written-by.ts";

export interface Heard {
  /** What names it, kept as a digest: an "Always allow" given there answers for that one alone, and for a number called,
   * for its other calls and texts too. */
  from: string;
  /** The names the voices carry. */
  names?: readonly string[];
  /** The numbers called. */
  numbers?: readonly string[];
}
export interface OutsideVoiceDeps {
  /** The people of this server's organization, as they are now. */
  people(): readonly { id: string; disabledAt?: number; consoleDisabled?: { at: number; by: string }; mergedInto?: string; names: readonly (string | undefined)[] }[];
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
      if (!names.length && !numbers.length) return verdict;
      const people = deps.people().filter((one) => one.disabledAt === undefined && !one.consoleDisabled && !one.mergedInto);
      const inside = names.every((name) => folded(name) && people.some((person) => person.names.some((one) => folded(one) === folded(name))))
        && numbers.every((number) => digits(number) && people.some((person) => deps.numbersOf(person.id).some((own) => digits(own) === digits(number))));
      return inside ? undefined : verdict;
    } catch {
      return verdict;
    }
  };
}

/** The end of a meeting the bot noted, as the service of meetings says it (server/meetings/meeting-requests.ts): nothing
 * tells whose voice each line is, so its summary is confined, and what was said is kept for the person if it cannot run. */
export const summarizeMeeting = (startMeetingSummary: (botId: string, threadId: string, prompt: string, options: { confined?: ConfinedBy; transcript: string }) => void, outsideVoice: ReturnType<typeof createOutsideVoice>): MeetingServiceDeps["summarize"] =>
  (botId, threadId, prompt, { meeting, transcript }) => startMeetingSummary(botId, threadId, prompt, { confined: outsideVoice({ from: meeting }), transcript });
