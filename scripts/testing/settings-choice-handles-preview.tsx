/** The settings choices that can be moved in Customize, alone on a
 * page, so settings-choice-handles.e2e.test.ts can measure them in a browser.
 * Not shipped in the app. */
import { createRoot } from "react-dom/client";
import { ConfirmProvider } from "../../src/components/ConfirmProvider";
import { AppearanceThemeRows } from "../../src/components/settings/AppearanceSettings";
import { ApprovalRulesSections } from "../../src/components/settings/ApprovalRulesSections";
import { SettingsGroup } from "../../src/components/SettingsPrimitives";
import { UiCustomizeChrome, UiCustomizeProvider, useUiCustomize } from "../../src/components/ui-customize";
import { interfaceLayoutChoice } from "../../src/lib/interface-layout";
import { loadLocale } from "../../src/lib/i18n";
import { applySettingsSearch } from "../../src/lib/settings-search";
import { chooseSkin } from "../../src/lib/skins";
import "../../src/styles.css";

interfaceLayoutChoice.set("grok");
document.documentElement.dataset.interfaceLayout = "grok";
chooseSkin("reference-light", false);
await loadLocale("en");

function Customize() {
  const { begin } = useUiCustomize();
  return <button type="button" onClick={() => begin()}>Customize</button>;
}

createRoot(document.getElementById("root")!).render(
  <ConfirmProvider>
    <UiCustomizeProvider>
      <main data-settings-window="" className="bg-app p-4 text-ink">
        <Customize />
        <input aria-label="Search" onChange={(event) => applySettingsSearch(event.currentTarget.closest("main")!, event.currentTarget.value)} />
        <SettingsGroup title="Appearance" groupId="generalAppearance"><AppearanceThemeRows /></SettingsGroup>
        <ApprovalRulesSections />
      </main>
      <UiCustomizeChrome />
    </UiCustomizeProvider>
  </ConfirmProvider>,
);
