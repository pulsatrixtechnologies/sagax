// Settings > Appearance > Sidebar: "Show the account menu above my name"
// (`sagax.accountMenuAbove.v1`, "on" | "off", off by default: D-20261117-010,
// Grok Bot keeps the menu behind the name). On, the wide foot lists the
// account rows without opening the menu (#4541, #5016). The choice follows
// the person to every device through the synced preferences
// (shared/user-preferences.ts). #5188 had flipped the default to on; this
// restores the owner's card.
import { localChoice } from "./local-choice";

export const accountMenuAbove = localChoice("sagax.accountMenuAbove.v1", ["on", "off"] as const, "off");

export function useAccountMenuAbove(): boolean {
  return accountMenuAbove.use() === "on";
}
