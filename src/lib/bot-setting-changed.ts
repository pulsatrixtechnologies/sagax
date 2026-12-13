// A settings row is changed when the selected bot's value is not the default.
// The default is the new-bot template when it sets the field, otherwise the
// product value an absent field already means. A hand-set marker is not a change.

/** Absent means this. A switch that stays off until turned on is false.
 * A switch that stays on until turned off is true. */
const ABSENT_BOT_SETTING: Record<string, unknown> = {
  autoStartVps: false,
  keepDesktopRunning: false,
  approvePeerComms: false,
  grokAccountConnectors: false,
  cloudBackend: "box",
  browser: true,
  notifications: true,
  "automaticRecovery.enabled": false,
  voiceNotes: true,
  memoryEnabled: true,
  loopGuard: true,
  collaboratorsCreateRoutines: true,
  emailDrafts: true,
  memoryUpkeep: true,
  skillLearning: true,
};

export function resolvedBotSetting(field: string, value: unknown): unknown {
  if (value === undefined || value === null) {
    return Object.hasOwn(ABSENT_BOT_SETTING, field) ? ABSENT_BOT_SETTING[field] : null;
  }
  return value;
}

/** True when this bot's field is not the template, and not the product default. */
export function botSettingDiffers(field: string, current: unknown, template: unknown): boolean {
  return JSON.stringify(resolvedBotSetting(field, current)) !== JSON.stringify(resolvedBotSetting(field, template));
}

// Search ids are stable UI identifiers. Some controls edit a differently
// named field, or just one part of a setting.
const ROW_FIELDS = new Map([
  ["botKeepWarm", "cacheKeepWarm"],
  ["botNotifyMe", "notifications"],
  ["botCollaboratorsCreateRoutines", "collaboratorsCreateRoutines"],
  ["approvalLevel", "approvalMode"],
  ["askBeforeContact", "approvePeerComms"],
  ["botThreads", "maxConcurrentThreads"],
  ["botPerPerson", "maxParallelPerPerson"],
  ["botFinishUntilRounds", "finishUntilMaxRounds"],
  ["botPayerMode", "turnPayer"],
  ["botRecoveryEnabled", "automaticRecovery.enabled"],
]);

function rowField(id: string): string {
  if (id.startsWith("botTurnLimit-")) return id.replace("botTurnLimit-", "turnLimits.");
  const backup = /^botBackup\.(\d+)$/.exec(id);
  if (backup) return `fallback.${Number(backup[1]) - 1}`;
  return ROW_FIELDS.get(id) ?? id;
}

function fieldValue(source: object | undefined, field: string): unknown {
  return field.split(".").reduce<unknown>((value, key) =>
    value && typeof value === "object" && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined, source);
}

/** Recompute markers for both surfaces, including rows mounted after search opens. */
export function markChangedSettingRows(root: ParentNode, bot: object, defaults?: object): void {
  for (const row of root.querySelectorAll<HTMLElement>("[data-settings-row]")) {
    const field = rowField(row.dataset.settingsRow ?? "");
    const changed = field && botSettingDiffers(field, fieldValue(bot, field), fieldValue(defaults, field));
    row.toggleAttribute("data-settings-changed", Boolean(changed));
  }
}
