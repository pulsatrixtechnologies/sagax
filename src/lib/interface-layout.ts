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
// their own layout, and Hibou 98 keeps its shell. A stored value this list
// does not have (Claude Duet, the iPhone app's own, M-20261221-168) reads as
// `sagax` and stays stored until the person picks a layout here.
import type { LocaleKey } from "@/locales";
import { localChoice } from "./local-choice";
import type { PageChatSurface } from "./page-chat-layout";

export const INTERFACE_LAYOUT_KEY = "sagax.interfaceLayout.v1";
export const INTERFACE_LAYOUT_IDS = ["sagax", "claude", "grok", "dots"] as const;
export type InterfaceLayoutId = (typeof INTERFACE_LAYOUT_IDS)[number];

export interface InterfaceLayout {
  id: InterfaceLayoutId;
  /** The left column: the bots sidebar, the places list (Claude), the icon rail and its list (Dots). */
  left: "bots" | "places" | "rail";
  /** General > Appearance and the approval choices as movable rows, in the reference's order and words (Grok Bot, #9899, #11365). */
  settingsChoices?: "rows";
  confirmActions?: "equal";
  /** The settings window: on the shared dim, or high over the app, with a darker dim, a shadow and more air between its sections (Grok Bot). */
  windowDepth?: "deep";
  /** The tooltip: the shared small one, or a larger one whose chord is drawn as key caps (Grok Bot; src/lib/tip-layer.ts). */
  tips?: "caps";
  /** The approval that floats over the composer once its card left the screen: the whole card, or one compact line no wider than a bubble that opens into it (Grok Bot, #9889). */
  floatingApproval?: "line";
  /** The way back to the latest message: the labelled pill in the bot's colour, or a neutral round button (#9901); `roundFade`: that button fading in place, in and out alike (Claude, #11804). */
  jumpToLatest?: "round" | "roundFade";
  /** A sidebar conversation's row: its avatar, name and date, without the last message, the title tag, the pin glyph or the engine mark; a line that says what happens now stays (#9901). */
  conversationRows?: "nameDate";
  /** The same call made back to back in the live tool card: one row each, or one row with its count (#9901). */
  repeatedCalls?: "counted";
  /** A room's bot: its mascot on the name's line, or beside the bubble with the name above it (#9901). */
  roomSpeaker?: "beside";
  /** The person's points under their name in the sidebar footer: with the trophy, or as words alone (#9901). */
  footerPoints?: "words";
  /** A project's page and the list of projects: as the Tools pages (two columns, cards), or as a conversation of the
   * layout, its place, instructions and files one press away (Grok Bot, D-20261220-109, D-20261220-113, #11368). */
  projectPages?: "conversation";
  /** The bots sidebar's pinned bots: tiles in a grid, or the primary bot's tile and the others as rows (Grok Bot). */
  pinnedAs: "grid" | "rows";
  /** Over the conversation: the centred pill, "bot / thread" at the top left (Claude), the bot at the head of its thread (Dots). */
  top: "pill" | "breadcrumb" | "threadHead";
  /** The icon of the button that opens the bot panel (same action, same label). */
  panelIcon: "panel" | "gear";
  composer: {
    /** Two rows (field, then the bar) or one line: +, field, mic, send (Claude). */
    row: "stacked" | "inline";
    hideZeroContext?: boolean;
    /** One voice button with its menu, or dictation and the voice conversation side by side (Grok Bot, Claude, where the waves at the box's end start the conversation, #8701); `bar`: the mic alone, the voice conversation being the layout's top bar's Call (Dots). `message` records audio to listen to before it is sent: no layout wears it here since the phone layout left (M-20261221-168). */
    voice: "menu" | "split" | "bar" | "message";
    /** The voice conversation's button once the box holds a draft: kept beside Send, or drawn only while the box is empty, dictation staying (Grok Bot, #8694). */
    voiceWithDraft: "kept" | "emptyOnly";
    /** Send leaves the bar while the box is empty, where no voice control shares its seat (the compact bar). */
    hideEmptySend?: boolean;
    /** The one-line box never wraps: the model chip gives way first (the compact bar, #10143). */
    keepOneRow?: boolean;
    /** The model chip: in the bar, under the box on the right (Claude, D-20261217-024), only in the + menu, or nowhere in the box (`none`, #8693, #8710: no chip, no Model row in the + menu; the bot's model stays in its settings and in Settings > Models). */
    model: "bar" | "under" | "plus" | "none";
    /** What the box's model control opens on: the modes, then the models, or
     * the models alone (Claude, #8701). */
    modelMenu: "modes" | "models";
    /** A model chosen in the box once the conversation holds a message: it
     * stays in that conversation, or a new one opens (Claude, #8701). */
    modelChange: "here" | "newChat";
    /** The context and the plan's limits (#10385): `one` ring that opens one panel, or `two`, the context's ring beside the model and the plan's square at the start of the box, each with its panel (Claude). */
    meter: "one" | "two";
    /** The one-line note under the box, on the left. */
    note: boolean;
    /** Under the box, on the left: who answers and where they work (Claude, #10941); the note is then its tooltip. */
    context?: true;
    /** The empty box's words in a 1:1 conversation; null keeps "Message {bot}". */
    placeholder: LocaleKey | null;
    /** What the + menu offers besides the rows: the composer's whole add list
     * (GIF, teach, listen, the page open in the browser), or files, the
     * bot's connections and the conversation's memory switch (Claude's, #8701). */
    plus: "full" | "connections";
  };
  /** A bot's reply is written straight on the page, never in a bubble (Claude, #10941). */
  repliesOnPage?: true;
  /** The reading column and the box, in px; absent: the shared 960 (src/lib/chat-bubble-width.ts). */
  readingPx?: 750;
  /** The left column lists the conversations themselves, so each opens on its
   * own there, whatever the person's Conversation threads choice, which stays
   * stored for the other layouts (Claude, #10941, M-20261219-003;
   * src/lib/thread-preferences.ts). */
  ownConversations?: true;
  /** The left column's width until the person drags it; absent: the shared default. */
  leftPx?: number;
  /** The latest pages, three cards under the box of a new conversation. */
  homePages?: true;
  /** Copy, read aloud and retry: on hover, or kept beneath the last reply. */
  lastReplyBar: "hover" | "beneath";
  /** The time on the last message of a finished run (#9862): in sight at
   * rest, or with the message's actions. */
  runEnd: "rest" | "hover";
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
  /** Tools on inline message tables and untitled code fences. */
  richBlockTools: "always" | "reveal";
  /** The two search chords: both open the one palette, or ⌘K opens it with a row that goes on into older messages and pages that are not favorites, and ⌘⇧F searches the bots alone (Grok Bot, #8696), or the one window lists the kinds of things as tabs (Claude, #10941). */
  search: "one" | "split" | "typed";
  /** The library and Plugins fill the main column, as pages of the left column's places (Claude, #10941). */
  toolPages?: true;
  routineList?: "compact";
  /** Send a cropped browser frame or document page with a note. */
  regionNotes: boolean;
  /** Show the conversation picker in the desktop Quick bar. */
  quickEntry?: true;
  /** Conversation questions use the bubble measure and fold to the answer. */
  questionBubble?: true;
  /** The desktop keyboard chords: Sagax's own, Claude's conversations, the list Grok Bot publishes (#8697), or the one published for the app that hosts the Dots conversation (#8717); src/lib/layout-chords.ts. */
  chords: InterfaceLayoutId;
}

const SAGAX: InterfaceLayout = {
  id: "sagax",
  left: "bots",
  pinnedAs: "grid",
  top: "pill",
  panelIcon: "panel",
  composer: { row: "stacked", voice: "menu", voiceWithDraft: "kept", model: "bar", modelMenu: "modes", modelChange: "here", meter: "one", note: false, placeholder: null, plus: "full" },
  lastReplyBar: "hover",
  runEnd: "rest",
  pageCard: "preview",
  page: { opens: "stage", side: "left", header: "pill", tools: "menu" },
  panel: "column",
  empty: "plain",
  richBlockTools: "always",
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
    chords: "claude",
    jumpToLatest: "roundFade",
    runEnd: "hover",
    quickEntry: true,
    left: "places",
    top: "breadcrumb",
    composer: { row: "inline", voice: "split", voiceWithDraft: "kept", model: "under", modelMenu: "models", modelChange: "newChat", meter: "two", hideZeroContext: true, note: false, context: true, placeholder: "composer.placeholder.reply", plus: "connections" },
    lastReplyBar: "beneath",
    repliesOnPage: true,
    readingPx: 750,
    leftPx: 320,
    homePages: true,
    ownConversations: true,
    search: "typed",
    toolPages: true,
    pageCard: "file",
    page: { opens: "beside", side: "right", header: "tab", tools: "menu" },
    empty: "greeting",
  },
  grok: {
    ...SAGAX,
    id: "grok",
    questionBubble: true,
    runEnd: "hover",
    pinnedAs: "rows",
    settingsChoices: "rows",
    confirmActions: "equal",
    windowDepth: "deep",
    tips: "caps",
    floatingApproval: "line",
    jumpToLatest: "round",
    conversationRows: "nameDate",
    repeatedCalls: "counted",
    roomSpeaker: "beside",
    footerPoints: "words",
    projectPages: "conversation",
    panelIcon: "gear",
    composer: { ...SAGAX.composer, row: "inline", voice: "split", voiceWithDraft: "emptyOnly", model: "none", hideZeroContext: true },
    richBlockTools: "reveal",
    search: "split",
    routineList: "compact",
    chords: "grok",
  },
  dots: {
    ...SAGAX,
    id: "dots",
    runEnd: "hover",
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
// inherit the stacked composer. The compact bar keeps the model chip in its
// row: the model is always visible there, and folds into + only in a narrow
// box, as in the expanded bar (#10143).
export const messageBar = localChoice("sagax.messageBar.v1", ["compact", "expanded"] as const, "compact");
const COMPACT: InterfaceLayout = {
  ...SAGAX,
  composer: { ...SAGAX.composer, row: "inline", voice: "split", voiceWithDraft: "emptyOnly", hideEmptySend: true, keepOneRow: true },
};

export const interfaceLayoutChoice = localChoice<InterfaceLayoutId>(INTERFACE_LAYOUT_KEY, INTERFACE_LAYOUT_IDS, "sagax");

/** The layout the person wears, followed live (this window, another window,
 * another device). */
export function useInterfaceLayout(): InterfaceLayout {
  const chosen = interfaceLayoutChoice.use();
  const bar = messageBar.use();
  return chosen === "sagax" && bar === "compact" ? COMPACT : INTERFACE_LAYOUTS[chosen];
}
