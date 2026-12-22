// The stored feature flags and readers for individual features.
import { z } from "zod";

// Deliberately non-strict: an unknown flag (such as `skillRecorder`, the
// pre-rename name a stale client may still PATCH) is dropped as a no-op
// instead of failing the whole stored config or the request.
export const featureConfigSchema = z.object({
  /** Bots may draft skills (skill_manage, the Verify card's Save as skill,
   * /learn) for your review. On unless explicitly switched off in Settings;
   * every draft still waits for review. */
  skillAuthoring: z.boolean().optional(),
  /** Learn skills automatically: after enough tool steps in a conversation
   * the bot's own engine reviews it in the background and may create or
   * update its learned skills, each shown with Undo (server/skills/skill-review.ts).
   * Off unless explicitly enabled, and only while skillAuthoring is on. */
  skillReview: z.boolean().optional(),
  /** Tool steps in one conversation between automatic reviews. */
  skillReviewSteps: z.number().int().min(3).max(100).optional(),
  /** Show each tool run in the transcript. Off unless explicitly enabled. */
  showToolCalls: z.boolean().optional(),
  /** Run a routine inside the conversation it reports to, instead of a hidden
   * thread. Off unless explicitly enabled. The run still starts from its own
   * instructions, but the messages stay in that chat. */
  routinesInConversation: z.boolean().optional(),
  /** Templates in the sidebar's bottom menu (the team library). Off unless
   * explicitly enabled; a package install link still opens the library. */
  templates: z.boolean().optional(),
  /** VPS Computer (a bot's computer on the person's own VPS): Settings card,
   * bot pickers. Off unless explicitly enabled (experimental). */
  vpsComputer: z.boolean().optional(),
  /** Boat Computer (a cloud computer, "Boat"): Settings card, bot pickers,
   * team map. Off unless explicitly enabled (experimental). */
  boatComputer: z.boolean().optional(),
  /** Settings > Decision model. Off unless explicitly enabled (experimental).
   * Does not change whether the decider runs. */
  decisionModel: z.boolean().optional(),
  /** The Data window (a bot's DuckDB results in a window of their own,
   * opened from the chat header). Off unless explicitly enabled
   * (experimental). */
  dataWindow: z.boolean().optional(),
  /** The meeting notetaker (join_meeting, server/meetings): a bot joins a
   * Google Meet and takes notes. Off unless explicitly enabled
   * (experimental: not yet validated on a real meeting). */
  meetingNotetaker: z.boolean().optional(),
  /** Settings > General's Routines in the conversation row and Group turns
   * card. Off unless explicitly enabled (experimental): hidden only, their
   * saved values keep applying. */
  routineGroupSettings: z.boolean().optional(),
  /** Experimental built-in browser. Off until explicitly enabled; each bot
   * also has its own switch. */
  browser: z.boolean().optional(),
  /** Opt-in computer sharing (a desktop lending folders, a terminal or
   * computer control to a workspace). Off until explicitly enabled; there is
   * no Settings toggle. See sharedComputersEnabled. */
  sharedComputers: z.boolean().optional(),
  /** Claude bots also load the MCP servers and connectors from this
   * machine's own Claude Code setup (Capabilities > Installed switch). Off by
   * default: each extra tool costs tokens on every model call. */
  claudeUserMcp: z.boolean().optional(),
  /** Claude bots also load the skills in ~/.claude/skills, in place via
   * --add-dir. Off unless true (org-safe like Claude MCP). */
  claudeUserSkills: z.boolean().optional(),
  /** LLM-generated titles for new bot threads. Off until explicitly
   * enabled; a one-shot that fails or answers junk leaves the first-message
   * snippet in place. See llmThreadTitlesEnabled. */
  llmThreadTitles: z.boolean().optional(),
  /** Before each turn, passages from the bot's own memory files and earlier
   * conversations that share words with the message ride into the turn.
   * Read-only; on unless explicitly switched off. See autoRecallEnabled. */
  autoRecall: z.boolean().optional(),
  /** Skills referenced by bots instead of per-workspace copies.
   * Available unless explicitly switched off. */
  skillsLibrary: z.boolean().optional(),
  /** Repeat a computer task from its saved steps (no AI). On unless false;
   * macOS host computer only in v1 (see savedStepsEnabled / createSavedSteps). */
  savedSteps: z.boolean().optional(),
  /** Learn from group chats: memory upkeep also reads a member bot's room
   * turns. Off until explicitly enabled; see roomMemoryCaptureEnabled. */
  roomMemoryCapture: z.boolean().optional(),
  /** Connected apps (Composio-style triggers and actions). Off until
   * explicitly enabled in Settings > Developer > Experimental. */
  connectedApps: z.boolean().optional(),
  /** Product insights: anonymous product-usage events
   * (server/insights/events-store.ts), never tied to a person, raw rows
   * kept 7 days. Off unless explicitly enabled; while it is off nothing is
   * captured, nothing is written and no file is created. */
  productInsights: z.boolean().optional(),
});

export type FeatureConfig = z.infer<typeof featureConfigSchema>;

type ConfigWithFeatures = { features?: FeatureConfig };

export function showToolCallsEnabled(cfg: ConfigWithFeatures): boolean {
  return cfg.features?.showToolCalls === true;
}

/** A routine's turns are posted in the conversation that receives its card.
 * Off by default, so scheduled work stays in a hidden thread. */
export function routinesInConversationEnabled(cfg: ConfigWithFeatures): boolean {
  return cfg.features?.routinesInConversation === true;
}

/** The sidebar's Templates entry. Off by default (experimental). */
export function vpsComputerEnabled(cfg: ConfigWithFeatures): boolean {
  return cfg.features?.vpsComputer === true;
}

export function boatComputerEnabled(cfg: ConfigWithFeatures): boolean {
  return cfg.features?.boatComputer === true;
}

/** Settings > Decision model. Off unless explicitly enabled. The decider
 * itself is unchanged: this only shows or hides that Settings section. */
export function decisionModelEnabled(cfg: ConfigWithFeatures): boolean {
  return cfg.features?.decisionModel === true;
}

/** The meeting notetaker. Off by default (experimental); the server
 * enforces it: no join_meeting tool, and the meeting routes, the internal
 * route and the card's answer refuse while it is off. */
export function meetingNotetakerEnabled(cfg: ConfigWithFeatures): boolean {
  return cfg.features?.meetingNotetaker === true;
}

/** The Data window and the chat header's Data button. Off unless
 * explicitly enabled in Settings > Developer > Experimental features. */
export function dataWindowEnabled(cfg: ConfigWithFeatures): boolean {
  return cfg.features?.dataWindow === true;
}

/** Settings > General shows Routines in the conversation and Group turns.
 * Off unless explicitly enabled; display only, never their values. */
export function routineGroupSettingsEnabled(cfg: ConfigWithFeatures): boolean {
  return cfg.features?.routineGroupSettings === true;
}

export function templatesEnabled(cfg: ConfigWithFeatures): boolean {
  return cfg.features?.templates === true;
}

/** Product insights. Off by default; nothing is captured or written while
 * it is off (server/insights/events-store.ts binds this). */
export function productInsightsEnabled(cfg: ConfigWithFeatures): boolean {
  return cfg.features?.productInsights === true;
}
