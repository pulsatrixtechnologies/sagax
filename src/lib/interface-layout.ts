// Settings > Appearance > Presets: the interface layout (M-20261217-028,
// M-20261217-031, D-20261217-023, lot D0 of M-20261217-036, #8296). A layout
// dresses and places the components Sagax already has, inspired by another
// app's window: it never copies one and never changes what a bot does. The
// table below says, for each layout, which look each slot of the window
// wears; a component reads its own slot through `useInterfaceLayout()`,
// never through a condition on a layout's name. `sagax` (the default) is
// today's window, unchanged.
//
// The one new setting, `sagax.interfaceLayout.v1`, follows the person to
// every device through the synced preferences (shared/user-preferences.ts).
// A preset (src/lib/interface-presets.ts, lot P0) writes it along with the
// theme and the existing settings; the phone, the iPad and the watch keep
// their own layout, and Hibou 98 keeps its shell.
import type { LocaleKey } from "@/locales";
import { localChoice } from "./local-choice";
import type { PageChatSurface } from "./page-chat-layout";
import { useSidebarViewport, type SidebarViewport } from "./sidebar-preferences";

export const INTERFACE_LAYOUT_KEY = "sagax.interfaceLayout.v1";
export const INTERFACE_LAYOUT_IDS = ["sagax", "claude", "grok", "duet", "dots"] as const;
export type InterfaceLayoutId = (typeof INTERFACE_LAYOUT_IDS)[number];

export interface InterfaceLayout {
  id: InterfaceLayoutId;
  /** Where the layout is offered (D-20261219-001, #8729): "all" on every
   * window, or "phone": the phone layouts only on the phone viewport; a
   * desktop window wears the default layout and leaves the stored choice
   * alone (D-20261219-005). */
  surfaces: "all" | "phone";
  /** The left column: the bots sidebar, the places list (Claude), the icon rail and its list (Dots), the bots in a drawer at every width (Claude Duet). */
  left: "bots" | "places" | "rail" | "drawer";
  /** The bots sidebar's pinned bots: tiles in a grid, or the primary bot's tile and the others as rows (Grok Bot). */
  pinnedAs: "grid" | "rows";
  /** Over the conversation: the centred pill, "bot / thread" at the top left (Claude), three round buttons (Claude Duet), the bot at the head of its thread (Dots). */
  top: "pill" | "breadcrumb" | "rounds" | "threadHead";
  /** The icon of the button that opens the bot panel (same action, same label). */
  panelIcon: "panel" | "gear";
  composer: {
    /** Two rows (field, then the bar) or one line: +, field, mic, send (Claude). */
    row: "stacked" | "inline";
    /** One voice button with its menu, or dictation and the voice conversation side by side (Grok Bot, Claude, where the waves at the box's end start the conversation, #8701); `bar`: the mic alone, the voice conversation being the layout's top bar's Call (Dots). Message records audio for review. */
    voice: "menu" | "split" | "bar" | "message";
    /** The voice conversation's button once the box holds a draft: kept beside Send, or drawn only while the box is empty, dictation staying (Grok Bot, #8694). */
    voiceWithDraft: "kept" | "emptyOnly";
    /** The model chip: in the bar, under the box on the right (Claude, D-20261217-024), only in the + menu, or nowhere in the box (`none`, #8693, #8710: no chip, no Model row in the + menu; the bot's model stays in its settings and in Settings > Models). */
    model: "bar" | "under" | "plus" | "none";
    /** What the box's model control opens on: the modes, then the models, or
     * the models alone (Claude, #8701). */
    modelMenu: "modes" | "models";
    /** A model chosen in the box once the conversation holds a message: it
     * stays in that conversation, or a new one opens (Claude, #8701). */
    modelChange: "here" | "newChat";
    /** The one-line note under the box, on the left. */
    note: boolean;
    /** The empty box's words in a 1:1 conversation; null keeps "Message {bot}". */
    placeholder: LocaleKey | null;
    /** What the + menu offers besides the rows: the composer's whole add list
     * (GIF, teach, listen, the page open in the browser), Attach files
     * alone (Claude Duet's + menu, #8712), or files, the bot's connections
     * and the conversation's memory switch (Claude's, #8701). */
    plus: "full" | "attachOnly" | "connections";
  };
  /** Copy, read aloud and retry: on hover, or kept beneath the last reply. */
  lastReplyBar: "hover" | "beneath";
  /** A page in the conversation: the card with its preview, or a file card (glyph, title, state). */
  pageCard: "preview" | "file";
  page: {
    /** How an open page shares the conversation (src/lib/page-chat-layout.ts). */
    opens: PageChatSurface;
    /** The page's side when the conversation stays beside it. */
    side: "left" | "right";
    /** The page's head: its pill, or a tab (title, "…", close). */
    header: "pill" | "tab";
    /** The page's modes: in its menu, or in a bar under the head. */
    tools: "menu" | "bar";
  };
  /** The bot panel: a column beside the conversation, or a floating profile card (Dots). */
  panel: "column" | "card";
  /** A conversation with nothing in it yet: as today, a greeting (Claude), a new bot's first screen (Dots). */
  empty: "plain" | "greeting" | "meet";
  /** Under the composer: the usage meter, or the Chat, Tasks and Library tabs (Claude Duet). */
  under: "meter" | "tabs";
  /** The conversation's column: the frame's width, or centred (Claude Duet). */
  column: "full" | "centered";
  /** The two search chords: both open the one palette, or ⌘K opens it with a row that goes on into older messages and pages that are not favorites, and ⌘⇧F searches the bots alone (Grok Bot, #8696). */
  search: "one" | "split";
  /** Send a cropped browser frame or document page with a note. */
  regionNotes: boolean;
  /** Show the conversation picker in the desktop Quick bar. */
  quickEntry?: true;
  /** The desktop keyboard chords: Sagax's own, the list Grok Bot publishes (#8697), or the one published for the app that hosts the Dots conversation (#8717); src/lib/layout-chords.ts. */
  chords: "sagax" | "grok" | "dots" | "duet";
}

const SAGAX: InterfaceLayout = {
  id: "sagax",
  surfaces: "all",
  left: "bots",
  pinnedAs: "grid",
  top: "pill",
  panelIcon: "panel",
  composer: { row: "stacked", voice: "menu", voiceWithDraft: "kept", model: "bar", modelMenu: "modes", modelChange: "here", note: false, placeholder: null, plus: "full" },
  lastReplyBar: "hover",
  pageCard: "preview",
  page: { opens: "stage", side: "left", header: "pill", tools: "menu" },
  panel: "column",
  empty: "plain",
  under: "meter",
  column: "full",
  search: "one",
  regionNotes: false,
  chords: "sagax",
};

/** Each layout's look, slot by slot (plan section 3). The lots that draw a
 * slot (D1 to D6, V) read it from here; a slot no lot draws yet keeps
 * today's look. */
export const INTERFACE_LAYOUTS: Readonly<Record<InterfaceLayoutId, InterfaceLayout>> = {
  sagax: SAGAX,
  claude: {
    ...SAGAX,
    id: "claude",
    quickEntry: true,
    left: "places",
    top: "breadcrumb",
    composer: { row: "inline", voice: "split", voiceWithDraft: "kept", model: "under", modelMenu: "models", modelChange: "newChat", note: true, placeholder: "composer.placeholder.reply", plus: "connections" },
    lastReplyBar: "beneath",
    pageCard: "file",
    page: { opens: "beside", side: "right", header: "tab", tools: "menu" },
    empty: "greeting",
  },
  grok: {
    ...SAGAX,
    id: "grok",
    pinnedAs: "rows",
    panelIcon: "gear",
    composer: { ...SAGAX.composer, voice: "split", voiceWithDraft: "emptyOnly", model: "none" },
    search: "split",
    chords: "grok",
  },
  duet: {
    ...SAGAX,
    id: "duet",
    chords: "duet",
    surfaces: "phone",
    left: "drawer",
    top: "rounds",
    composer: { row: "stacked", voice: "message", voiceWithDraft: "kept", model: "none", modelMenu: "modes", modelChange: "here", note: false, placeholder: "composer.placeholder.message", plus: "attachOnly" },
    under: "tabs",
    column: "centered",
  },
  dots: {
    ...SAGAX,
    id: "dots",
    left: "rail",
    top: "threadHead",
    composer: { ...SAGAX.composer, voice: "bar", model: "plus", plus: "full" },
    panel: "card",
    empty: "meet",
    regionNotes: true,
    chords: "dots",
  },
};

// Keep the preset table independent of this preference. Other layouts
// inherit the stacked composer and Duet falls back to it on desktop.
export const messageBar = localChoice("sagax.messageBar.v1", ["compact", "expanded"] as const, "compact");
const COMPACT: InterfaceLayout = {
  ...SAGAX,
  composer: { ...SAGAX.composer, row: "inline", voice: "split", voiceWithDraft: "emptyOnly", model: "plus" },
};

export const interfaceLayoutChoice = localChoice<InterfaceLayoutId>(INTERFACE_LAYOUT_KEY, INTERFACE_LAYOUT_IDS, "sagax");

/** Whether a layout is offered on this kind of window: the phone layouts
 * only on the phone viewport (D-20261219-001, #8729). */
export function layoutOfferedOn(id: InterfaceLayoutId, viewport: SidebarViewport): boolean {
  return INTERFACE_LAYOUTS[id].surfaces === "all" || viewport === "phone";
}

/** The layout the window wears: the person's choice, except a phone-only
 * layout on a desktop window, which wears the default layout and leaves the
 * stored choice alone, the phone keeping it (D-20261219-005, #8729). */
export function appliedLayoutFor(chosen: InterfaceLayoutId, viewport: SidebarViewport): InterfaceLayout {
  const layout = INTERFACE_LAYOUTS[chosen];
  return layout.surfaces === "phone" && viewport !== "phone" ? INTERFACE_LAYOUTS.sagax : layout;
}

/** The layout the person wears, followed live (this window, another window,
 * another device): the stored choice, a phone-only layout wearing the default
 * on a desktop window (#8729). */
export function useInterfaceLayout(): InterfaceLayout {
  const viewport = useSidebarViewport();
  const chosen = interfaceLayoutChoice.use();
  const bar = messageBar.use();
  return chosen === "sagax" && bar === "compact" ? COMPACT : appliedLayoutFor(chosen, viewport);
}

/** The applied layout follows the drawer breakpoint. A narrow desktop
 * client still has its keyboard and window controls. */
export function isDuetPhone(layout: InterfaceLayout): boolean {
  return layout.id === "duet" && typeof window !== "undefined" && !window.ogb;
}

export function useDuetPhone(): boolean {
  return isDuetPhone(useInterfaceLayout());
}
