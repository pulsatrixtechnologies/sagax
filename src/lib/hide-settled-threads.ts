// Thread list: hide archived threads and threads a bot closed
// (`sagax.hideSettledThreads.v1`, "on" | "off", on by default, #7159).
// The choice sits in the list's own menu (sidebar) and in the chat header's
// thread list filter, and it follows the person through the synced
// preferences (shared/user-preferences.ts). A bot changes it through the
// settings tool (appearance.hideSettledThreads). Search still finds a hidden
// thread. Turning it off lists finished bot threads again (#5289).
import { localChoice } from "./local-choice";

export const hideSettledThreads = localChoice("sagax.hideSettledThreads.v1", ["on", "off"] as const, "on");

export function useHideSettledThreads(): boolean {
  return hideSettledThreads.use() === "on";
}
