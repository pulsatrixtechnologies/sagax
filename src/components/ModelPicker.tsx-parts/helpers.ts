// Model picker shared helpers (extracted from ModelPicker.tsx, #1383).
import { isDesktopModelId } from "@/lib/local-models";
import { t } from "@/lib/i18n";
import { effortLabel } from "@/lib/effort-label";
import { needsCli, hasSavedApiKey } from "../EngineSetup";
import { catalogModelId } from "@/lib/model-health";
import { needsSignIn } from "@/lib/engine-sign-in";
import { saveViewerBotOverride } from "@/lib/viewer-bot-overrides";
import type { ViewerBotOverridePatch } from "../../../shared/viewer-bot-overrides";
import type { Bot, InstanceInfo, ModelSelection } from "@/state/store";
import { displayedEffort } from "@/lib/effort-pick";
import { modelEffortLevels } from "../../../shared/model-capabilities";
import { effortAcceptedByEngine } from "../../../shared/ultracode-effort";

export type ModelOption = InstanceInfo["models"]["options"][number];

export function modelLabel(instance: InstanceInfo | undefined, model: string): string {
  const id = catalogModelId(instance, model);
  return instance?.models?.options.find((option) => option.id === id)?.label ?? model;
}

/** Asked by the desktop mascot's balloon (FloatingBots.tsx): `detail.botId`'s composer chip opens its picker. */
export const COMPOSER_MODEL_EVENT = "omb:composer-model";

/** What the composer's + menu shows on its Model row (2026-10-18): the
 * label the chip read, its tooltip, and whether the menu is open. */
export interface ComposerModelChip {
  label: string;
  title: string;
  busy: boolean;
  ultracode: boolean;
  open: boolean;
}

/** How the + menu's Model row opens the model menu of a `headless` picker:
 * beside `anchor` (the row), and `onDone` once a pick or Edit… closes it. */
export interface ComposerModelMenuControl {
  toggle: (anchor: HTMLElement | null, onDone?: () => void) => void;
  close: () => void;
}

/** Keep the chip and its tooltip in sync with the picker without changing the stored choice. */
export function pickerSelection(active: InstanceInfo | undefined, selection: ModelSelection): ModelSelection {
  if (!selection.effort) return selection;
  const option = active?.models.options.find((candidate) => candidate.id === selection.model);
  const levels = modelEffortLevels(option, active?.capabilities?.effortLevels);
  const effort = displayedEffort(levels, selection.effort);
  return effort === selection.effort ? selection : { ...selection, effort };
}

/**
 * What the composer's model chip reads for a bot (its model, and its effort
 * when set), for the desktop mascot's balloon, which shows the same chip.
 */
export function composerModelLabel(instances: readonly InstanceInfo[], selection: Bot["modelSelection"]): string {
  const active = instances.find((instance) => instance.instanceId === selection.instanceId);
  const { effort } = pickerSelection(active, selection);
  return [modelLabel(active, selection.model), effort ? effortLabel(effort) : ""].filter(Boolean).join(" ");
}

export function modelProvider(instance: InstanceInfo | undefined, model: string): string | undefined {
  return instance?.models.options.find((option) => option.id === model)?.provider;
}

export function saveViewerChoice(
  dispatch: (action: { type: "error"; message: string }) => void,
  botId: string,
  patch: ViewerBotOverridePatch,
): void {
  void saveViewerBotOverride(botId, patch).then((ok) => {
    if (!ok) dispatch({ type: "error", message: t("botPanel.viewerLocal.saveError") });
  });
}

export function engineStatus(instance: InstanceInfo): string {
  if (needsCli(instance)) return t("model.setupRequired");
  if (needsSignIn(instance)) return t("model.signInRequired");
  // #6256: an unread list, or the last good one kept after a failed refresh,
  // says why in the status the rail already shows.
  if (instance.models.issue && (instance.models.options.length === 0 || instance.models.kept === "last")) {
    return t(`model.listIssue.${instance.models.issue}`);
  }
  return instance.snapshot.version ?? t("model.ready");
}

/** Sign-in required, no access yet, or not installed: hidden in the rail unless the person asked to see them. */
export function providerRailUnready(instance: InstanceInfo, status?: { attention: boolean }): boolean {
  if (status) return status.attention;
  return needsCli(instance) || needsSignIn(instance);
}

/** A desktop bridge inject id (desk host, then ::, then the model). Organization mode shows only these in Custom. */
export function isDesktopLocalModel(id: string): boolean {
  return isDesktopModelId(id);
}

export { effortLabel };

/** Switching models must not carry an opaque variant from the previous model.
 * D-20261222-004: the chosen level is remembered across a model change. It
 * stays in the selection even when the new model does not take it (the model's
 * own default runs meanwhile and the row shows the choice as unavailable), and
 * a model that takes it again finds it active. A level the new engine does not
 * take at all cannot be kept: the server would refuse it.
 * (shared/model-capabilities.ts; grok-4.5 has no X-High.) */
export function modelSelectionForPick(selection: ModelSelection, instance: InstanceInfo, model: string): ModelSelection {
  const next: ModelSelection = { instanceId: instance.instanceId, model };
  if (instance.capabilities?.modelVariants) {
    if (instance.instanceId === selection.instanceId && model === selection.model && selection.variant !== undefined) next.variant = selection.variant;
    return next;
  }
  if (selection.effort === undefined) return next;
  if (instance.instanceId !== selection.instanceId && !effortAcceptedByEngine(selection.effort, instance.capabilities?.effortLevels ?? [])) return next;
  next.effort = selection.effort;
  return next;
}

/** The config section of a pasted provider key, for the key engines that run
 * on exactly one (server/config.ts API_KEY_FLEET and the key drivers):
 * removing it is PUT /api/config with an empty key, as Settings does. */
const KEY_SECTION: Record<string, "anthropic" | "openai" | "xai" | "openrouter" | "mistral" | "cerebras" | "groq"> = {
  claudeApi: "anthropic", openai: "openai", xaiApi: "xai", openrouter: "openrouter", mistral: "mistral", cerebras: "cerebras", groq: "groq",
};

export function removableKeySection(instance: InstanceInfo): (typeof KEY_SECTION)[string] | null {
  return hasSavedApiKey(instance) ? KEY_SECTION[instance.instanceId] ?? null : null;
}

/** The small action at the end of a provider's row in the model window:
 * Disconnect a signed-in subscription, or remove a saved key. */
export interface RailRowAction {
  kind: "signOut" | "removeKey";
  /** "Disconnect Grok", "Remove the xAI key": the tooltip and the name. */
  label: string;
  busy: boolean;
  run: () => void;
}

/** What Tab may land on inside the modal, in document order. */
export const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';


/** The window's rail entry that is not an engine: Auto. */

/** The composer's model menu: a popover above the chip, never wider than the window. */
/** #2963: larger, flat menu (engines, then their models, all open). */
export const MENU_WIDTH = 360;
export const MENU_MAX_HEIGHT = 520;

/** #3116: the list of a chat-bar menu never shows fewer than about seven
 * rows. The fixed chrome (search field, settings, Manage) is about
 * MENU_CHROME px; the footer scrolls when the window has less room. */
export const MIN_LIST_HEIGHT = 240;
export const MENU_CHROME = 180;

/** The list's floor inside a menu `menuHeight` px tall: MIN_LIST_HEIGHT
 * when the menu has room, else what is left over the chrome, never under
 * 120 px (a short window still shows the search and a few rows). */
export function menuListMinHeight(menuHeight: number): number {
  return Math.max(120, Math.min(MIN_LIST_HEIGHT, menuHeight - MENU_CHROME));
}

