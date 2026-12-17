// M-20261216-012: the personal switches (that request's four, then Hide bot
// avatars), each off by default and changing nothing while off, kept in the
// one synced preference store (USER_PREFERENCE_KEYS, the switches themselves
// in src/lib/personalize-preferences.ts).
// The registry passes its `add`; each row reads back its key from
// /api/me/preferences and writes it as the app sets it (the same shape as
// every appearance pref in settings-actions.ts).

import type { SettingSpec, SettingValue } from "./settings-spec.ts";

export function addPersonalizeSettings(add: (spec: SettingSpec) => void): void {
  const rows: Array<[key: string, storage: string, label: string, where: string]> = [
    ["appearance.sidePanelLibrary", "sagax.sidePanelLibrary.v1", "Open the bot panel on the Library tab and show pages in it (off, the default; on opens the panel on Library and shows pages beside the conversation)", "Settings > General > Appearance > More appearance > Sidebar"],
    ["appearance.composerSuggestions", "sagax.composerSuggestions.v1", "Show follow-up suggestions in the message box (off, the default; on shows the first suggestion in the empty box and Tab or a click puts it in the box without sending)", "Settings > General > Appearance > More appearance > Conversation"],
    ["appearance.projects", "sagax.projects.v1", "Projects (off, the default; on labels each project with its place and folder in the sidebar and the thread picker)", "Settings > General > Appearance > More appearance > Sidebar"],
    ["appearance.lightModelMenu", "sagax.lightModelMenu.v1", "Light model menu (off, the default; on opens one level from the composer's model pill: modes, favorites, More models, then Effort)", "Settings > General > Appearance > More appearance > Conversation"],
    ["appearance.hideSidebarAvatars", "sagax.hideSidebarAvatars.v1", "Hide bot avatars in the sidebar (off, the default; on draws each bot row as its name and role, with a small dot beside the name while it works, waits or failed a step; the collapsed rail keeps its avatars)", "Settings > General > Appearance > More appearance > Sidebar"],
  ];
  for (const [key, storage, label, where] of rows) add({
    key, family: "appearance", target: "none", label, where, value: "enum:on|off" as SettingValue,
    read: () => ({ path: "/api/me/preferences", preference: storage }),
    write: (_ids, v) => ({ ui: "setPreference", input: { key: storage, value: typeof v === "string" ? v : JSON.stringify(v) } }),
  });
}