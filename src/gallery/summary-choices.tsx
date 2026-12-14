/** Gallery for the summary choice, the compaction line and accepted choices.
 * Synthetic names only. ?lang=en|fr &theme=light|dark &phase=before|after */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { CompactionChip } from "../components/DigestChip";
import { EffortSegments } from "../components/ModelMenuSettings";
import { ProviderModels, type ActiveProvider } from "../components/settings/ModelSwitchesSettings";
import { requestSettingsCard } from "../components/settings-card-state";
import { loadLocale, t } from "../lib/i18n";
import { applySkin } from "../lib/skins";
import type { Message } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const after = params.get("phase") === "after";
applySkin(params.get("theme") === "dark" ? "pulsatrix" : "pulsatrix-light");
await loadLocale(params.get("lang") ?? "en");

const provider: ActiveProvider = {
  id: "demo",
  label: "Demo",
  kind: "account",
  models: [
    { id: "demo-chat", label: "Demo chat", engines: [{ instanceId: "demo", harness: "demo", model: "demo-chat" }], keys: ["demo/demo-chat"] },
    { id: "demo-brief", label: "Demo brief", engines: [{ instanceId: "demo", harness: "demo", model: "demo-brief" }], keys: ["demo/demo-brief"] },
  ],
};
const cardId = "providers.page.models.demo";
requestSettingsCard(cardId);

const message = {
  id: "m1",
  role: "bot",
  kind: "compaction",
  text: "",
  at: 1,
  compaction: { summary: "Demo kept the open question and the latest correction.", firstKeptId: "m0", foldedThroughId: "m0", tokensBefore: 1200, by: "person" },
} as Message;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <div className="min-h-screen bg-app px-6 py-6 text-ink" data-lot-02="">
      <div className="mx-auto flex max-w-[720px] flex-col gap-6">
        <section data-lot-02-summaries="" className="rounded-2xl border border-hairline bg-panel p-2">
          <ProviderModels
            provider={provider}
            switches={{ org: [], mine: [] }}
            mayEdit
            onToggle={() => {}}
            busy={false}
            inPage
            summary={after ? {
              choice: { instanceId: "desk", model: "nimbus-local" },
              onChoose: () => {},
              heading: true,
              leading: [{ instanceId: "desk", model: "nimbus-local", label: "Nimbus", local: true, list: "providers" }],
            } : undefined}
          />
        </section>
        <section data-lot-02-compaction="">
          <CompactionChip message={message} open={after} />
        </section>
        <section data-lot-02-choices="" className="rounded-2xl border border-hairline bg-panel p-3">
          <EffortSegments title={t("model.thinkingEffort")} levels={["low", "medium"]} value="max" onPick={() => {}} />
        </section>
      </div>
    </div>
  </StrictMode>,
);
