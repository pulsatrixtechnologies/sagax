// The types of the settings registry (shared/settings-actions.ts): what one
// row of the table says. They live here, apart from the table, so a file
// that adds rows to it (shared/remote-access-settings.ts) reads the row's
// shape without importing the table that imports it back.
import type { SettingClass } from "./settings-actions-policy.ts";

/** `self`: the change targets the bot that is speaking. `shared` (#1545,
 * engines of an organization server): another person's bot, or the
 * organization's default model, uses the engine the change touches;
 * undefined when that cannot be told. */
export type SettingClassContext = { organization: boolean; self?: boolean; shared?: boolean };

export const SETTING_FAMILIES = [
  "bot", "thread", "routine", "group", "section", "rules", "account", "appearance",
  "notifications", "models", "connections", "credentials", "server", "organization", "computer", "device",
] as const;
export type SettingFamily = (typeof SETTING_FAMILIES)[number];

/** What a setting belongs to: the id `target` names (bot, thread, routine,
 * group, a team name for a section, a rule id), the speaker (self), or
 * nothing. */
export type SettingTarget = "bot" | "thread" | "routine" | "group" | "section" | "rule" | "credential" | "engine" | "self" | "none";

/** `enum:a|b|c`, `string` (short), `text` (long), `boolean`, `number`,
 * `object`, `array`, `string?` (a string or null), `any`. */
export type SettingValue = string;

export type SettingRoute = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  query?: Record<string, string>;
  body?: unknown;
};

/** #1545: a card the bot posts in the conversation for a step the person
 * takes themselves (an OAuth sign-in), never the step itself. */
export type SettingCard = { card: "engineSignIn"; input: { instanceId: string } };

/** #1545 (2026-10-28): a setting kept in the person's open app (desktop or
 * iPhone), read and changed there through the device channel
 * (shared/device-settings.ts); `value` travels as text. */
export type SettingDevice = { device: string; value: string };

/** The ids a change resolved: the bot of a thread or routine included. */
export type SettingIds = { target?: string; botId?: string };

export type SettingRead = {
  path: string;
  query?: Record<string, string>;
  /** The list in the answer the item sits in (`bots`, `routines`, ...), or
   * none when the answer is the item. */
  list?: string;
  /** The item's id field in that list. */
  match?: string;
  /** The value inside the item (dot path); none: the whole item. */
  field?: string;
  /** #1545: a preference kept for the person (`path` is then ignored): read
   * from their own synced preferences on an organization server
   * (/api/me/preferences), from this computer's look on a personal server
   * when it is one of the look's keys (/api/me/appearance). Its stored
   * string is decoded (JSON when it is JSON). */
  preference?: string;
  /** Shapes the value read for the bot (a default filled in, a list made
   * short). */
  shape?: (value: unknown, arg?: unknown) => unknown;
  /** 2026-10-29: a read longer than the default 8,000 characters (a memory
   * file), up to this many. */
  maxChars?: number;
  /** A read the screen makes with POST (the vault's listing), never a change. */
  method?: "POST";
  /** #1545: a setting kept only in the person's open app, read there through
   * the device channel (`path` is then ignored). */
  device?: string;
};

export interface SettingSpec {
  key: string;
  family: SettingFamily;
  target: SettingTarget;
  label: string;
  /** Where a person finds it, English (docs/settings-actions.md has French). */
  where: string;
  value: SettingValue;
  /** `arg` (2026-10-29): get's value, what narrows the read (a page of
   * routines, a memory file's path). */
  read?: (ids: SettingIds, arg?: unknown) => SettingRead;
  /** The route the screen calls, or the screen command for a preference
   * kept on the person's device, or a card the bot posts for a step only the
   * person takes (#1545: an engine's sign-in), or a setting kept only in the
   * person's open app (`device`). A string is a refusal to relay. */
  write: (ids: SettingIds, value: unknown) => SettingRoute | { ui: string; input: Record<string, unknown> } | SettingCard | SettingDevice | string;
  /** What makes the change more than a simple application. Default: own. */
  classes?: (value: unknown, ctx: SettingClassContext) => SettingClass[];
  /** The approval level a change sets, for "up to the bot's own level". */
  approvalTo?: (value: unknown) => string | undefined;
}
