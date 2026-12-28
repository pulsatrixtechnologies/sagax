// The home and library share tab state without loading each other's views.
import { localChoice } from "@/lib/local-choice";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { useUiCustomize } from "./ui-customize";

const TABS = ["recents", "pages", "chats", "scheduled"] as const;
export type LibraryTab = (typeof TABS)[number];
export const libraryTab = localChoice<LibraryTab>("sagax.libraryTab.v1", TABS, "pages");

/** The library's own zone of Customize, as the person laid it out. */
export function useLibraryZone() {
  const layout = useUiLayout();
  const customize = useUiCustomize();
  return (customize.active ? customize.draft : layout).zones.library;
}

/** The tabs in the person's order, and the one on screen: a tab they hid
 * leaves its place to the first one shown, and the pages stay when none is. */
export function useLibraryTabs(): { tabs: LibraryTab[]; tab: LibraryTab } {
  const tabs = orderedOf(useLibraryZone(), TABS) as LibraryTab[];
  const chosen = libraryTab.use();
  return { tabs, tab: tabs.includes(chosen) ? chosen : tabs[0] ?? "pages" };
}
