import { t } from "@/lib/i18n";

/** The bar's one field placeholder (M-20261216-001): the Quick bar's input and the point layer's bar
 * both read this, so no second text exists and a bot without a title adds no dangling dot. */
export function barPlaceholder(bot: { name: string; title?: string }, following: boolean): string {
  return following ? t("quickBar.follow", { name: bot.name })
    : t("quickBar.message", { name: bot.name }) + (bot.title ? " · " + bot.title : "");
}