// M-20261216-012: the personal switches (that request's four, then Hide bot
// avatars), each off by default and changing nothing while off. One synced
// preference key each (shared/user-preferences.ts); no second store. Lot L0
// posed them unwired, so an Appearance row stays hidden until the interface
// lot that delivers its behaviour sets its own entry's `wired` to true (a
// separate line per lot).
import type { LocaleKey } from "@/locales";
import { localChoice, type LocalChoice } from "./local-choice";

export type PersonalizeGroup = "conversation" | "sidebar";

export interface PersonalizeContext {
  /** "Show follow-up suggestions" is on (src/lib/follow-up-preference.ts). */
  followUpsOn: boolean;
  /** A remote client is active: it has no model pill to lighten. */
  remoteActive: boolean;
}

export interface PersonalizeEntry {
  /** The stable row id (`personalize.<id>`) and the name every lot quotes. */
  id: string;
  /** The row's English label (src/locales/en.json; French through the locale flow). */
  titleKey: LocaleKey;
  /** The one synced preference key this option reads, values "on" | "off". */
  key: string;
  /** The switch itself: "on" | "off"; absent is off. */
  choice: LocalChoice<"on" | "off">;
  /** Which Appearance group the row joins once wired. */
  group: PersonalizeGroup;
  /** Whether the option can apply where it would show: an impossible option
   * hides its row, never greys it (message-box suggestions need follow-up
   * suggestions on; the light model menu needs a local model pill). */
  available(ctx: PersonalizeContext): boolean;
  /** The interface lot that delivers the behaviour sets this true. */
  wired: boolean;
}

export const PERSONALIZE_PREFERENCES: PersonalizeEntry[] = [
  {
    id: "composerSuggestions",
    titleKey: "settings.personalize.composerSuggestions.title",
    key: "sagax.composerSuggestions.v1",
    choice: localChoice("sagax.composerSuggestions.v1", ["on", "off"] as const, "off"),
    group: "conversation",
    available: (ctx) => ctx.followUpsOn,
    // wired by lot L2b: the chips leave the conversation and the empty box
    // shows them (D-20261216-035, D-20261216-036).
    wired: true,
  },
  {
    id: "lightModelMenu",
    titleKey: "settings.personalize.lightModelMenu.title",
    key: "sagax.lightModelMenu.v1",
    choice: localChoice("sagax.lightModelMenu.v1", ["on", "off"] as const, "off"),
    group: "conversation",
    available: (ctx) => !ctx.remoteActive,
    // lot L4b (M-20261216-012): the light model menu is delivered
    wired: true,
  },
  {
    id: "projects",
    titleKey: "settings.personalize.projects.title",
    key: "sagax.projects.v1",
    choice: localChoice("sagax.projects.v1", ["on", "off"] as const, "off"),
    group: "sidebar",
    available: () => true,
    // the last lot (P10, #8195): the sidebar section, the pages, the header
    // and the one-conversation exception all work, so the row shows
    wired: true,
  },
  {
    id: "sidePanelLibrary",
    titleKey: "settings.personalize.sidePanelLibrary.title",
    key: "sagax.sidePanelLibrary.v1",
    choice: localChoice("sagax.sidePanelLibrary.v1", ["on", "off"] as const, "off"),
    group: "sidebar",
    available: () => true,
    // Lot L1a delivers the Library-first opening (BotSettingsDialog); pages in
    // the panel (lot L1b) keep this entry wired for their own rows.
    wired: true,
  },
  {
    // A bot row of the sidebar is its name and role only: no avatar, the
    // live signals as a small dot beside the name (SidebarBotRowAvatar).
    id: "hideSidebarAvatars",
    titleKey: "settings.personalize.hideSidebarAvatars.title",
    key: "sagax.hideSidebarAvatars.v1",
    choice: localChoice("sagax.hideSidebarAvatars.v1", ["on", "off"] as const, "off"),
    group: "sidebar",
    available: () => true,
    wired: true,
  },
];

/** One entry by id, for the code a lot delivers: the row and the behaviour
 * read the same choice, never a second copy of the key. */
export function personalizeEntry(id: string): PersonalizeEntry {
  const entry = PERSONALIZE_PREFERENCES.find((candidate) => candidate.id === id);
  if (!entry) throw new Error(`unknown personalize entry: ${id}`);
  return entry;
}

/** The side-panel option's entry, for the one screen that reads its switch
 * outside the Appearance rows (the bot panel's opening tab, M-20261216-012). */
export const SIDE_PANEL_LIBRARY = PERSONALIZE_PREFERENCES.find((entry) => entry.id === "sidePanelLibrary")!;

/** A row shows only once its entry is wired and the option can apply. */
export function personalizeVisible(entry: PersonalizeEntry, ctx: PersonalizeContext): boolean {
  return entry.wired && entry.available(ctx);
}