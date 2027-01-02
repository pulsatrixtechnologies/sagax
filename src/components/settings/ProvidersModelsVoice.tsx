// Settings > Providers, the card after Accounts (#4457, the
// owner 2026-11-16): Voice (who speaks and who listens, Live calls one page
// further). The Models card is hidden (#5987, the owner 2026-11-30): its
// Advanced row opens the models sub-page from the Accounts card
// (M-20261208-064, M-20261208-065, M-20261208-093), and Generated
// conversation titles is a switch of General > Advanced > Experimental
// features again.
import { ChevronRight, SlidersHorizontal } from "lucide-react";
import { useStoreFields } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import { SettingsGroup } from "../SettingsPrimitives";
import { StatusText } from "./SettingsPatterns";
import { useSettingsPage } from "../SettingsSubPage";
import { SubPageEntry } from "./sub-page-entry";
import { VoiceProviderSettings } from "./VoiceProviderSettings";

/** The state of the installation's live calls, on the Live calls row. */
function LiveCallsState() {
  const state = useStoreFields("config");
  const live = state.config?.live;
  const on = Boolean(live?.enabled && live.configured);
  return <StatusText tone={on ? "success" : "neutral"}>{t(on ? "settings.card.on" : "settings.card.off")}</StatusText>;
}

/** The row that opens the bots' models, in the accounts card and in its rows' form (a tile, a name, a grey
 * summary, a chevron), M-20261208-065. */
export function ModelsPageRow() {
  const scope = useSettingsPage();
  if (!scope.allowed("engines")) return null;
  return (
    <div data-settings-card="providers.models" className="px-1.5 pb-1">
      <button type="button" data-models-page-open="" onClick={() => scope.openSubPage("providers.models")}
        className="group/add flex min-h-16 w-full min-w-0 items-center gap-3 rounded-2xl p-3 text-left outline-none transition-colors hover:bg-ink/[0.05] focus-visible:bg-ink/[0.05] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/70 motion-reduce:transition-none">
        <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-ink/[0.06] text-ink-secondary group-hover/add:text-ink">
          <SlidersHorizontal size={18} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium leading-[18px] text-ink">{t("settings.sub.botModels")}</span>
          <span className="block wrap-anywhere text-[13px] leading-[18px] text-ink-secondary">{t("settings.sub.botModels.summary")}</span>
        </span>
        <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-ink-tertiary transition-colors group-hover/add:text-ink motion-reduce:transition-none" />
      </button>
    </div>
  );
}

export function ProvidersModelsVoice({ modelsRow = false }: {
  /** Draws the Advanced models row when the Accounts card is unavailable. */
  modelsRow?: boolean;
}) {
  const scope = useSettingsPage();
  return (
    <>
      {scope.allowed("voice") && (
        <VoiceProviderSettings
          title={t("settings.section.voice")}
          after={<SubPageEntry id="providers.voice" summary={<LiveCallsState />} />}
        />
      )}
      {modelsRow && scope.allowed("engines") && (
        <SettingsGroup groupId="providersModels">
          <ModelsPageRow />
        </SettingsGroup>
      )}
    </>
  );
}
