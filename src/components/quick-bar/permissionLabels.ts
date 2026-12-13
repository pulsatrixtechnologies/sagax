import type { LocaleKey } from "@/locales";

// Resolve the system list in the panel's active locale, independently of the settings URL.
export const permissionLabels = {
  accessibility: "osPermission.accessibility.label",
  deviceControl: "quickBar.permission.deviceControl",
  override: "quickBar.permission.override",
  screen: "quickBar.permission.screen",
} as const satisfies Record<string, LocaleKey>;
