/** The message bar's rings over invented figures (#10385), for the gallery
 * pages that draw a bar without a store: the real MeterScope and seats. */
import { ContextMeter, MeterScope, PlanMeter, type MeterPlaces } from "../components/ComposerMeter";
import type { MeterHalf } from "../components/composer-meter/MeterButton";
import type { MeterFacts } from "../components/composer-meter/panels";
import { MENU_ROW } from "../components/menu-look";
import { t } from "../lib/i18n";
import { usagePill, type UsageAccount } from "../lib/usage-pill";

export function DemoMeter({ accounts, tokens = 84_000, window = 200_000, pending = false, places = { context: true, plan: true, paired: true }, open = null, favorite = null }: {
  accounts: readonly UsageAccount[];
  tokens?: number;
  window?: number;
  pending?: boolean;
  places?: MeterPlaces;
  open?: MeterHalf | null;
  favorite?: string | null;
}) {
  const facts: MeterFacts = {
    context: { tokens, window, percent: Math.round((tokens / window) * 100), parts: [] },
    unmeasured: "next",
    servers: [],
    compact: { busy: false, pending, run: () => undefined },
    accounts,
    values: accounts.length ? usagePill({ accounts }) : null,
    favorite: { id: favorite, onToggle: () => undefined },
    actions: (which) => which === "all" ? <button type="button" role="menuitem" className={MENU_ROW}>{t("sendBlock.switchEngine")}</button> : null,
    onSeeAll: () => undefined,
  };
  return <MeterScope facts={facts} places={places} initialOpen={open && places.paired ? "context" : open}><ContextMeter /><PlanMeter /></MeterScope>;
}
