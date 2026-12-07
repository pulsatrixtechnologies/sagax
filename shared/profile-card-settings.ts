// The person's own profile rows of the settings registry (shared/settings-
// actions.ts calls addProfileCardSettings where the account rows are): their
// photo, and their card on My profile (my profile v2, lot 2;
// shared/profile-card.ts): the banner, the showcase, the animated avatar's
// switch and the sound of an earned achievement. Each row replays the route
// the screen calls, so the server's checks hold for a bot as for a click.
import type { SettingSpec } from "./settings-spec.ts";

const SNAPSHOT = "/api/me/achievements";
const CHANGE = "/api/me/achievements/settings";

export function addProfileCardSettings(add: (spec: SettingSpec) => void): void {
  add({
    key: "account.avatar", family: "account", target: "none", value: "string?", label: "Your photo (a data URL, null removes)", where: "Settings > General",
    write: (_ids, v) => v === null ? { method: "DELETE", path: "/api/me/avatar" } : { method: "PUT", path: "/api/me/avatar", body: { avatarUrl: v } },
  });
  add({
    key: "account.profileBanner", family: "account", target: "none", value: "object?",
    label: "Your banner on My profile, edited like a bot's ({bannerUrl: a stored image you can open, bannerPreset: default, mascot, mascot-deep, dots, grid or waves, bannerZoom: 1 to 3, bannerFocusX and bannerFocusY: 0 to 1, bannerEffects: {blur, darken, grain, animatedGradient, parallax}}; each field optional, null puts one back to its default; null clears the banner)",
    where: "My profile > Banner",
    read: () => ({ path: SNAPSHOT, field: "card.banner" }),
    write: (_ids, v) => ({ method: "PUT", path: CHANGE, body: { card: { banner: v } } }),
  });
  add({
    key: "account.profileShowcase", family: "account", target: "none", value: "object?",
    label: "Your showcase at the top of My profile ({achievements: up to 6 ids of achievements you unlocked, in order; botId: one of your own bots; pageId: one of your own published apps}; each field optional, null removes one; null empties the showcase). Colleagues see the bot and the app only when they may already see them",
    where: "My profile > General > Showcase",
    read: () => ({ path: SNAPSHOT, field: "card.showcase" }),
    write: (_ids, v) => ({ method: "PUT", path: CHANGE, body: { card: { showcase: v } } }),
  });
  add({
    key: "account.profileAvatarMotion", family: "account", target: "none", value: "boolean",
    label: "Your animated avatar moves on your profile and on hover (off: it stays still everywhere)",
    where: "My profile > Profile settings > Animated avatar",
    read: () => ({ path: SNAPSHOT, field: "card", shape: (card) => (card as { avatar?: { animate?: unknown } } | null)?.avatar?.animate !== false }),
    write: (_ids, v) => ({ method: "PUT", path: CHANGE, body: { card: { avatar: { animate: v } } } }),
  });
  add({
    key: "account.achievementSound", family: "account", target: "none", value: "boolean",
    label: "Sound when you earn an achievement",
    where: "My profile > Profile settings > Sound when I earn an achievement",
    read: () => ({ path: SNAPSHOT, field: "settings", shape: (settings) => (settings as { sound?: unknown } | null)?.sound !== false }),
    write: (_ids, v) => ({ method: "PUT", path: CHANGE, body: { settings: { sound: v } } }),
  });
}
