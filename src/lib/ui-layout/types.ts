// Whole-app UI customize layout (D-20261127-004, M-20261127-056, #5443).
// A component moves and hides inside its zone only; never changes zone.

import type { InterfaceLayout } from "../interface-layout";

export { UI_LAYOUT_KEY } from "../../../shared/ui-layout";

export const ZONE_IDS = [
  "tableTools", "codeTools", "widgetTools",
  // the tools of a message and of what it holds (#10177)
  "messageActions", "messageExtras", "videoTools", "diagramTools", "pdfTools",
  "keptParts",
  "keptTools",
  "keptBulk",
  "keptRow",
  "composerBar",
  // a layout's own chips under the box and its new conversation's home (Claude, #10941)
  "composerContext", "home", "library",
  "sidebar",
  "conversationHeader",
  "botPage",
  "botPanelSections",
  "botPanelButtons",
  "teamMenu",
  "routineNotice",
  // the direct action on a conversation's only open request (#9817)
  "waitingActions", "appForm", "inbox",
  // the desktop mascot's point and chat (#11705), shown and hidden from its settings
  "mascotPoint",
  // the floating mascot's field and count (#11704), shown and hidden from its settings
  "mascotHover",
  // a layout's own list of places (src/lib/places.ts, #8300)
  "places",
  "desktopFolderControls", "appearanceChoices",
  "backupOptions",
  "reviewChoices",
  "drawing",
  "projectTabs", "creationTools", "creationFilters", "creationRow",
  // the project pages of the Grok Bot layout (#11368)
  "projectHead", "projectPage", "projectFacts", "projectDetails", "projectList",
  // the Inbox as a full page, and Expand on its tray (#11389)
  "inboxPage", "inboxPanes",
  "achievementJournal", "achievementFilters", "achievementCategories",
  "emailApproval", "planFigures", "botLimits", "accountEmail", "usageBreakdown", "appAccess", "applicationGrant",
  "permissionRow",
  "appConnections",
] as const;
export type ZoneId = (typeof ZONE_IDS)[number];

/** Movable composer bar items (text field and Send stay fixed outside). The
 * bar has no Stop: the activity line above it holds it (D-20261204-015). */
export const COMPOSER_BAR_COMPONENT_IDS = ["plus", "model", "usage", "voice"] as const;
/** Every id the bar's zone keeps. "context" is the conversation's ring, apart
 * from the plan's ("usage") since #10385: a saved order without it draws it
 * where the layout seats it (src/lib/composer-meter-seats.ts). Research joins
 * only where the layout's + menu offers it (Inspired by Claude, #8701): a
 * saved order without it draws it beside the +, and no other layout has to
 * step over it. */
export const COMPOSER_BAR_KNOWN_IDS = [...COMPOSER_BAR_COMPONENT_IDS, "context", "research"] as const;
export type ComposerBarComponentId = (typeof COMPOSER_BAR_KNOWN_IDS)[number];
/** Only list and step through controls the preset offers. Keep all saved ids. */
export function composerBarIds(composer: InterfaceLayout["composer"]): readonly string[] {
  return COMPOSER_BAR_KNOWN_IDS.filter((id) => (id !== "research" || composer.plus === "connections") && (id !== "model" || composer.model !== "none"));
}

export const USAGE_PLACEMENTS = ["inBar", "above", "below"] as const;
export type UsagePlacement = (typeof USAGE_PLACEMENTS)[number];

/** Fixed sidebar chrome that never hides (the account menu trigger; the
 * Customize row left the menu for the right-click entry, M-20261129-029). */
export const SIDEBAR_FIXED_IDS = ["accountMenu"] as const;

/** Known movable/hideable sidebar components (sections use their existing ids). */
export const SIDEBAR_KNOWN_COMPONENT_IDS = [
  "collapse",
  "search",
  "new",
  "pinnedTiles",
  "unreadFilter",
  "projects",
  "dots-work",
  "dots-work-date",
  "dots-roster",
  "library",
  "accountUsage",
  "placesInbox",
  "placesPinned",
  "placesRecents",
  "placesMore",
  "placesAll",
  "create-project",
  "create-markdown",
  "create-presentation",
  "create-design",
] as const;
export type SidebarKnownComponentId = (typeof SIDEBAR_KNOWN_COMPONENT_IDS)[number];

/** Conversation header: the back/forward pair at the head (#9513), the
 * centre title/pill and the right-side controls. The pair stays fixed at the
 * head: it hides, it does not move. */
export const CONVERSATION_HEADER_COMPONENT_IDS = [
  "historyArrows",
  "share",
  "watchScreen",
  "title",
  "botPanel",
  "exportMenu",
  "liveCall",
  "tasks",
  "pinRail",
  "threadReturn",
  "focusPins",
] as const;
export type ConversationHeaderComponentId = (typeof CONVERSATION_HEADER_COMPONENT_IDS)[number];

/** Bot page (profile tabs + General cards) and bot panel tab pills. */
export const SKILL_BLOCK_IDS = ["skills:recovery", "skills:list"] as const;
export const SKILL_ACTION_IDS = ["skills:reimport", "skills:archive"] as const;
export const MEMORY_SETTINGS_IDS = ["memory:toggle", "memory:choice", "memory:team"] as const;
export const MEMORY_SOURCE_IDS = ["memory:builtin", "memory:external", "memory:retry"] as const;
export const MEMORY_GAUGE_IDS = ["memory:pressure", "memory:meters"] as const;
export const TEAM_NOTE_FIELDS = ["note:kind", "note:name", "note:text"] as const;
export const TEAM_NOTE_SECTIONS = ["note:draft", "note:version"] as const;
export const TEAM_NOTE_ACTIONS = ["note:cancel", "note:save"] as const;
export const BOT_PAGE_COMPONENT_IDS = [
  "tab:general",
  "tab:outcomes",
  "tab:knowledge",
  "tab:stats",
  "card:settings",
  "card:notifications",
  "card:channels",
  "card:accounts",
  "card:more",
  "panel:activity",
  "panel:library",
  "panel:coding",
  ...SKILL_BLOCK_IDS,
  ...SKILL_ACTION_IDS,
  ...MEMORY_SETTINGS_IDS,
  ...MEMORY_SOURCE_IDS,
  ...MEMORY_GAUGE_IDS,
  ...TEAM_NOTE_FIELDS,
  ...TEAM_NOTE_SECTIONS,
  ...TEAM_NOTE_ACTIONS,
] as const;
export type BotPageComponentId = (typeof BOT_PAGE_COMPONENT_IDS)[number];

/** Fixed bot-page chrome: the profile page's close stays reachable. The bot
 * panel's gear, share and close are the botPanelButtons zone (M-20261203-037). */
export const BOT_PAGE_FIXED_IDS = ["close"] as const;

/** The bot panel's Activity sections, top to bottom as the panel draws them
 * by default (M-20261203-037): Upcoming, Suggested, Computer, Voice chat,
 * Tasks, Task (the agent rows), Remote sessions, Permissions, the package line. */
export const BOT_PANEL_SECTION_IDS = [
  "routines",
  "suggestions",
  "computer",
  "desktopFolders",
  "voiceChat",
  "taskList",
  "unfinishedWork",
  "coding",
  "remoteSessions",
  "permissions",
  "provenance",
] as const;
// The registry includes Dots-only controls. The column and its settings
// still use the activity and head lists above and below.
export const PANEL_SECTIONS = ["dotsProfile", "dotsContact", ...BOT_PANEL_SECTION_IDS, "dotsLibrary", "dotsDelete"] as const;
export type BotPanelSectionId = (typeof PANEL_SECTIONS)[number];

/** Sections that keep their own show switch in Settings (panel-visibility.ts):
 * they move with the others, and their eye is that switch, never a second
 * hidden flag. */
export const BOT_PANEL_OWN_SWITCH_SECTIONS = ["suggestions", "permissions"] as const;

/** Point and chat's own pieces: its row in the mascot's menu, the mascot beside the pointer, the app and window label, the window's title on a pick's chip. */
export const MASCOT_POINT_IDS = ["menu", "mascot", "label", "window"] as const;
export type MascotPointId = (typeof MASCOT_POINT_IDS)[number];
/** What the floating mascot brings out: the prompt field under the pointer, the count of what waits. */
export const MASCOT_HOVER_IDS = ["field", "badge"] as const;

/** The round buttons at the top right of the bot panel, left to right. */
export const BOT_PANEL_BUTTON_IDS = ["gear", "share", "close"] as const;
export const PANEL_BUTTONS = [...BOT_PANEL_BUTTON_IDS, "dotsCall", "dotsAvatar", "dotsMenu", "dotsChannels", "dotsWork", "dotsName", "dotsWrite", "dotsRead", "dotsDictate", "dotsRetry", "dotsPause", "dotsResume", "dotsDeleteTask", "dotsPlan", "dotsVisit"] as const;
export type BotPanelButtonId = (typeof PANEL_BUTTONS)[number];

/** composerBar: what the person saw of the context's ring and the plan's that
 * the saved order no longer says, after another button was moved or hidden
 * (src/lib/composer-meter-seats.ts). Absent or null: the order says it all. */
export type RingPins = {
  /** A layout with two rings draws the plan against the field, not at its place. */
  planStart?: boolean;
  /** The context stands with the model (under the box where the model is). */
  contextUnder?: boolean;
  /** The two are drawn as one ring in a layout that has one. */
  joined?: boolean;
  /** The order holds the context where a layout with one ring left it; the
   * person never placed it, so a layout with two rings seats it by the model. */
  contextByModel?: boolean;
};

export type ZoneLayout = {
  /** The sidebar was saved after Unread moved above Projects. */
  sidebarOrderV2?: true;
  /** Visible components in left-to-right / top-to-bottom order. */
  order: string[];
  /** Hidden component ids for this zone. */
  hidden: string[];
  /** composerBar: how many of the first order items sit left of the text field. */
  left?: number;
  ringPins?: RingPins | null;
  /** composerBar: the writer knows the context (shared/ui-layout.ts, `markContext`). */
  contextKept?: boolean | null;
  /** composerBar: where the plan's limits sit when shown. */
  usagePlacement?: UsagePlacement;
};

export type UiLayoutV1 = {
  version: 1;
  zones: Record<ZoneId, ZoneLayout>;
  /** Keep disabled actions in place while the person edits the page bar. */
  pageBar?: { person: string; order: string[]; shown: string[] } | null;
};

export type ComponentSpec = {
  id: string;
  /** Can the person hide it in customize mode. */
  hideable: boolean;
  /** Never movable and never hideable (documented fixed chrome). */
  fixed: boolean;
  /** Locale key for the component label. */
  labelKey: string;
};

export type ZoneSpec = {
  id: ZoneId;
  labelKey: string;
  components: readonly ComponentSpec[];
};
