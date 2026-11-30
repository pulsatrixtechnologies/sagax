// Which parts of Claude's usage reply are one model's own limit rather than
// the account's. Pure reading of the reply, no sign-in and no network: the
// plan card in Settings shows what these names say.
//
// Port de OpenMausBot #7788: Claude lists a model's own weekly limit (Fable's,
// for one) in a `limits` list instead of a `seven_day_<model>` key, so a card
// that only reads keys shows that model's week as missing.

/** Model families Claude has always named through their own keys. */
const CLAUDE_MODEL_FAMILIES = ["opus", "sonnet", "haiku"];

/** How a model names itself in the usage reply ("Fable", "Opus 4.5"); anything
 * else is not shown. The name reaches the page as text, so a control character
 * or a secret smuggled in a display name never does. */
const MODEL_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .-]{0,39}$/u;

export interface ClaudeScopedWeekly {
  name: string;
  usedPercent: number;
  resetsAt: unknown;
}

/** "seven_day_oauth_apps" to "Oauth Apps", the label of an extra line. */
export function claudeExtraLabel(key: string): string {
  const suffix = key.startsWith("seven_day_")
    ? key.slice("seven_day_".length)
    : key.replace(/^five_hour_/, "");
  return titleWords(suffix);
}

function titleWords(suffix: string): string {
  const words = suffix.split("_").filter((part) => part.length > 0);
  if (words.length === 0) return "Window";
  return words.map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()).join(" ");
}

/** Opus, Sonnet, and Haiku only. `seven_day_oauth_apps` and other windows stay extra lines. */
export function claudeModelWindow(key: string): { name: string; window: string } | null {
  const weekly = key.startsWith("seven_day_");
  const fiveHour = key.startsWith("five_hour_");
  if (!weekly && !fiveHour) return null;
  const suffix = key.slice(weekly ? "seven_day_".length : "five_hour_".length);
  const lower = suffix.toLowerCase();
  const family = CLAUDE_MODEL_FAMILIES.find((name) => lower === name || lower.startsWith(`${name}_`));
  if (!family) return null;
  return { name: titleWords(suffix), window: weekly ? "Weekly" : "5-hour" };
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  !value || typeof value !== "object" || Array.isArray(value) ? null : value as Record<string, unknown>;

const modelFamily = (name: string): string => name.split(" ")[0].toLowerCase();

/** A model's own weekly limit, such as Fable's, listed in `limits` as `weekly_scoped`
 * with the model's name and a `percent`. A model whose weekly limit already came from
 * a `seven_day_<family>` key (its name is in `keyed`) is left out, so the card lists
 * that week once. */
export function claudeScopedWeekly(limits: unknown, keyed: readonly string[]): ClaudeScopedWeekly[] {
  if (!Array.isArray(limits)) return [];
  const families = new Set(keyed.map(modelFamily));
  const found: ClaudeScopedWeekly[] = [];
  for (const value of limits) {
    const entry = asRecord(value);
    const shown = asRecord(asRecord(entry?.scope)?.model)?.display_name;
    const name = typeof shown === "string" ? shown.trim() : "";
    const percent = entry?.percent;
    if (entry?.kind !== "weekly_scoped" || !MODEL_NAME.test(name) || typeof percent !== "number" || !Number.isFinite(percent)) continue;
    if (families.has(modelFamily(name)) || found.some((limit) => limit.name.toLowerCase() === name.toLowerCase())) continue;
    found.push({ name, usedPercent: percent, resetsAt: entry.resets_at ?? entry.resetsAt });
  }
  return found;
}
