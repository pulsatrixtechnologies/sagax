import type { Bot } from "@/state/store";
import { t } from "@/lib/i18n";

/** True when nobody else can see the bot: no grants and no widened
 * visibility (everyone / admins / listed people). Absent visibility is
 * private. Does not compare translated strings. */
export function botIsPrivate(bot: Pick<Bot, "visibility" | "grants" | "directGrants">): boolean {
  const grants = bot.grants?.length ?? bot.directGrants?.length ?? 0;
  if (grants > 0) return false;
  if (bot.visibility === "everyone" || bot.visibility === "admins") return false;
  if (bot.visibility && typeof bot.visibility === "object") return false;
  return true;
}

/** "Sharing" in the summary: the grants when there are any, else who may
 * see it, else not shared. */
export function personaSharingSummary(bot: Bot): string {
  if (!botIsPrivate(bot)) {
    const grants = bot.grants?.length ?? bot.directGrants?.length ?? 0;
    if (grants > 0) return t("persona.overview.sharedCount", { count: String(grants) });
    if (bot.visibility === "everyone") return t("botSettings.visibility.everyone");
    if (bot.visibility === "admins") return t("botSettings.visibility.admins");
    if (bot.visibility && typeof bot.visibility === "object") return t("botSettings.visibility.people");
  }
  return t("botSettings.sharing.empty");
}
