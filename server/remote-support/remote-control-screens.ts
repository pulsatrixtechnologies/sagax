// Screen-picking relay for the control session. The viewer answers the
// assistant's screen list with {"t":"screen","id":...} (or "all"); this
// channel validates the id, bounds the change rate, and hands the selection
// to the session, which writes it upstream and audits the id (never the
// image). Nothing here touches pixels: the assistant does the switch.
import type { ControlChannel } from "./remote-control-channels.ts";

/** The longest screen id kept: the assistant's stable ids and Windows
 * monitor names (\\.\DISPLAYn) are short; anything longer is malformed. */
export const SCREEN_ID_MAX = 128;
/** A screen switch is a deliberate gesture, not a stream: beyond this many
 * per second the rest are refused, so a stuck or hostile client cannot make
 * the host re-size its capture and re-key its encoder without bound. */
export const SCREEN_CHANGES_PER_SECOND = 5;
/** Printable ASCII without spaces: the ids the assistant lists (monitor
 * names, display uuids) and the literal "all" live here; control bytes,
 * spaces and non-ASCII are malformed. */
const SCREEN_ID = new RegExp(`^[!-~]{1,${SCREEN_ID_MAX}}$`);

export interface ScreensChannel extends ControlChannel {
  cap: "screens";
}

export function createScreensChannel(
  select: (id: string) => boolean,
  now: () => number = () => Date.now(),
): ScreensChannel {
  let windowStart = now();
  let count = 0;
  return {
    cap: "screens",
    onMessage(record) {
      if (record.t !== "screen") return false;
      const id = record.id;
      if (typeof id !== "string" || !SCREEN_ID.test(id)) return true; // malformed: refused
      const stamp = now();
      if (stamp - windowStart >= 1000) { windowStart = stamp; count = 0; }
      if (count >= SCREEN_CHANGES_PER_SECOND) return true; // over the rate: refused
      if (!select(id)) return true; // the session will not take it: nothing spent
      count++;
      return true;
    },
  };
}