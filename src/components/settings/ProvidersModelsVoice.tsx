// Settings > Providers, the card between Accounts and Advanced (#4457, the
// owner 2026-11-16): Voice (who speaks and who listens, Live calls one page
// further). The Models card is hidden (#5987, the owner 2026-11-30): its
// "Models and context size" row is a row of the folded Advanced section
// (ModelsPageRow), the defaults for new bots open that page, and Generated
// conversation titles is a switch of General > Advanced > Experimental
// features again.
import { useStore } from "@/state/store";
import { t } from "@/lib/i18n";
import { SettingsGroup } from "../SettingsPrimitives";
import { StatusText } from "./SettingsPatterns";
import { useSettingsPage } from "../SettingsSubPage";
import { SubPageEntry } from "./sub-page-entry";
import { VoiceProviderSettings } from "./VoiceProviderSettings";

/** The state of the installation's live calls, on the Live calls row. */
function LiveCallsState() {
  const { state } = useStore();
  const live = state.config?.live;
  const on = Boolean(live?.enabled && live.configured);
  return <StatusText tone={on ? "success" : "neutral"}>{t(on ? "settings.card.on" : "settings.card.off")}</StatusText>;
}

/** "Models and context size", one page further (#4457). #5987: no longer a
 * Models card of the page; a row of Providers > Advanced, or the page's last
 * row for someone who has no provider list. */
export function ModelsPageRow() {
  const scope = useSettingsPage();
  if (!scope.allowed("engines")) return null;
  return (
    <div data-settings-card="providers.models">
      <SettingsGroup groupId="providersModels">
        <SubPageEntry id="providers.models" summary={t("settings.intro.engines")} />
      </SettingsGroup>
    </div>
  );
}

export function ProvidersModelsVoice({ modelsRow = false }: {
  /** Draws the "Models and context size" row here (no Advanced section holds it). */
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
      {modelsRow && <ModelsPageRow />}
    </>
  );
}
