/** The Grok Bot settings choices that can be moved in Customize, alone on a
 * page, so settings-choice-handles.e2e.test.ts can measure them in a browser.
 * Not shipped in the app. */
import { createRoot } from "react-dom/client";
import { ConfirmProvider } from "../../src/components/ConfirmProvider";
import { AppearanceThemeRows } from "../../src/components/settings/AppearanceSettings";
import { ApprovalRulesSections } from "../../src/components/settings/ApprovalRulesSections";
import { UiCustomizeProvider, useUiCustomize } from "../../src/components/ui-customize/UiCustomizeMode";
import { interfaceLayoutChoice } from "../../src/lib/interface-layout";
import { loadLocale } from "../../src/lib/i18n";
import { chooseSkin } from "../../src/lib/skins";
import "../../src/styles.css";

interfaceLayoutChoice.set("grok");
chooseSkin("reference-light", false);
await loadLocale("en");

function Customize() {
  const { begin } = useUiCustomize();
  return <button type="button" data-preview-customize="" onClick={() => begin()}>Customize</button>;
}

createRoot(document.getElementById("root")!).render(
  <ConfirmProvider>
    <UiCustomizeProvider>
      <main className="bg-app p-4 text-ink">
        <Customize />
        <AppearanceThemeRows />
        <ApprovalRulesSections />
      </main>
    </UiCustomizeProvider>
  </ConfirmProvider>,
);
