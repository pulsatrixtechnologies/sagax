import { t } from "./i18n";

export interface FeatureFlagConfig {
  features?: { skillAuthoring?: boolean; skillReview?: boolean; skillReviewSteps?: number; showToolCalls?: boolean; browser?: boolean; sharedComputers?: boolean; claudeUserMcp?: boolean; claudeUserSkills?: boolean; routinesInConversation?: boolean; llmThreadTitles?: boolean; templates?: boolean; vpsComputer?: boolean; boatComputer?: boolean; decisionModel?: boolean; dataWindow?: boolean; meetingNotetaker?: boolean; routineGroupSettings?: boolean; skillsLibrary?: boolean; roomMemoryCapture?: boolean; shareBotFiles?: boolean; profilePage?: boolean };
  browserEngine?: { kind: "engine" | "unavailable"; reason?: string; installable?: boolean; installing?: boolean; installError?: string };
}

/** Whether this server can give a bot a browser: the agent-browser engine is
 * installed there. Servers from before the engine report nothing: no browser. */
export function browserAvailable(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.browserEngine?.kind === "engine";
}

/** Why a bot cannot have a browser right now, in the user's words. */
export function browserUnavailableReason(config: FeatureFlagConfig | null | undefined): string {
  const engine = config?.browserEngine;
  if (engine?.kind === "unavailable" && engine.installable) {
    return t("browser.notInstalled", { settings: t("settings.section.developer") });
  }
  if (engine?.kind === "unavailable" && engine.reason) return engine.reason;
  return t("browser.noEngine");
}

/** Bots may draft skills (the Verify card's Save as skill, /learn,
 * skill_manage) for the user's review. On unless the Settings toggle was
 * switched off — the same rule as the server's skillAuthoringEnabled. */
export function skillAuthoringEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.skillAuthoring !== false;
}

export const DEFAULT_SKILL_REVIEW_STEPS = 10;
export const MIN_SKILL_REVIEW_STEPS = 3;
export const MAX_SKILL_REVIEW_STEPS = 100;

/** Learn skills automatically: a background review after enough tool steps
 * may create or update the bot's own learned skills. Off unless switched
 * on, and never while skill authoring is off — mirrors the server's
 * skillReviewEnabled. */
export function skillReviewEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return skillAuthoringEnabled(config) && config?.features?.skillReview === true;
}

/** Tool steps between automatic reviews (server default 10, 3-100). */
export function skillReviewSteps(config: FeatureFlagConfig | null | undefined): number {
  const raw = config?.features?.skillReviewSteps;
  const value = typeof raw === "number" && Number.isFinite(raw) ? Math.round(raw) : DEFAULT_SKILL_REVIEW_STEPS;
  return Math.min(MAX_SKILL_REVIEW_STEPS, Math.max(MIN_SKILL_REVIEW_STEPS, value));
}

/** The engines bots on this server use that cannot run the skill review,
 * by name: it needs a quick background model call and the agents tools,
 * the same two the server checks (server/index.ts, createSkillReview). */
export function skillReviewUnavailableEngines(
  bots: ReadonlyArray<{ modelSelection?: { instanceId?: string } }>,
  instances: ReadonlyArray<{ instanceId: string; displayName: string; capabilities?: { backgroundText?: boolean; agentsMcp?: boolean } }>,
): string[] {
  const used = new Set(bots.map((bot) => bot.modelSelection?.instanceId).filter(Boolean));
  return [...new Set(instances
    .filter((instance) => used.has(instance.instanceId))
    .filter((instance) => instance.capabilities?.backgroundText !== true || instance.capabilities?.agentsMcp !== true)
    .map((instance) => instance.displayName))];
}

/** The review threshold the person typed, or null when it is not a whole
 * number in range. */
export function parseSkillReviewSteps(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const steps = Number(trimmed);
  return steps >= MIN_SKILL_REVIEW_STEPS && steps <= MAX_SKILL_REVIEW_STEPS ? steps : null;
}

/** The experimental built-in browser is unavailable until the person using
 * the app explicitly opts in. Each bot also has its own switch. */
export function builtInBrowserEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.browser === true;
}

/** Tool-run chips in the transcript. Off by default — the mascot already
 * shows that work is happening. */
export function showToolCallsEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.showToolCalls === true;
}

/** Whether the other readers of a conversation may download the files this
 * person's bots cite there (D-20261130-003). On until the person turns it off
 * (D-20261202-010). The server checks it again on every download
 * (server/index-leaves/botFileGrant.ts); this value only mirrors the choice the
 * person made, so nothing here decides access. */
export function shareBotFilesEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.shareBotFiles !== false;
}

/** Routine turns are written into the conversation that receives the run card.
 * Off by default — the run stays in a hidden thread and the chat only gets the card. */
export function routinesInConversationEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.routinesInConversation === true;
}

/** The former Experimental switch for the sidebar's Browse Bots row, stored
 * under the server's long-standing `templates` feature key. The row now
 * follows Settings > Appearance > Sidebar shortcuts; this value only seeds
 * that setting for a person who never chose (sidebar-shortcuts-preferences). */
export function browseBotsEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.templates === true;
}

/** VPS Computer: a bot's computer on the person's own SSH-reachable VPS
 * (Settings > Connections VPS, Settings > Computer's VPS card, the Cloud
 * backend picker). Experimental: off until switched on in Settings >
 * Experimental features; mirrors the server's vpsComputerEnabled. */
export function vpsComputerEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.vpsComputer === true;
}

/** Boat Computer: a hosted cloud computer (Settings > Connections Boat key,
 * Settings > Computer's Boat card, the Cloud place, Team map's "Boat
 * computer"). Experimental: off until switched on; mirrors the server's
 * boatComputerEnabled. */
export function boatComputerEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.boatComputer === true;
}

/** Legacy experimental flag for Decision model (#2093: the Models card
 * always shows; its master switch is the only control). Kept for older
 * servers that still send the feature bit. Absent means off. */
export function decisionModelEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.decisionModel === true;
}

/** The Data window: the chat header's Data button opens a bot's Data
 * results in a window of their own. Experimental: off until switched on in
 * Settings > Developer > Experimental features; mirrors the server's dataWindowEnabled.
 * While off there is no Data button and the window refuses to open. */
/** The meeting notetaker (a bot joins a Google Meet and takes notes).
 * Experimental, off until switched on in Settings > Developer > Experimental features;
 * mirrors the server's meetingNotetakerEnabled, which enforces it. */
export function meetingNotetakerEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.meetingNotetaker === true;
}

export function dataWindowEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.dataWindow === true;
}

/** Opt-in computer sharing — lending this desktop's folders, terminal or
 * computer control to a connected workspace. Off unless this server was
 * explicitly switched on in its config.json; there is no Settings toggle, so
 * the controls simply are not offered. */
export function sharedComputersEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.sharedComputers === true;
}

/** Claude bots also see the MCP servers of this machine's own Claude Code
 * setup (Plugins → MCP servers). The server sends the effective value
 * (claudeUserMcpEnabled: on by default solo, off on an organization server). */
export function claudeUserMcpEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.claudeUserMcp === true;
}

export function claudeUserSkillsEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.claudeUserSkills === true;
}

/** Generated thread titles, and with them the thread menu's Regenerate
 * title. Off unless this server was switched on in its config.json; mirrors
 * the server's llmThreadTitlesEnabled. */
export function llmThreadTitlesEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.llmThreadTitles === true;
}

/** The skills library is available unless explicitly switched off. */
export function skillsLibraryEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.skillsLibrary !== false;
}

/** Learn from group chats: memory upkeep also reads a member bot's room
 * turns. Off until switched on (a bot's Memory settings) — mirrors the
 * server's roomMemoryCaptureEnabled. */
export function roomMemoryCaptureEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.roomMemoryCapture === true;
}

/** My profile (#6129): the Tools menu pages drawn as one profile page, with
 * one My profile row in the account menu in place of Tools ›. Off unless the
 * server's config says true; there is no Settings row while the redesign
 * lands in lots (tests and galleries turn it on through PATCH /api/config).
 * Mirrors the server's profilePageEnabled. */
export function profilePageEnabled(config: FeatureFlagConfig | null | undefined): boolean {
  return config?.features?.profilePage === true;
}
