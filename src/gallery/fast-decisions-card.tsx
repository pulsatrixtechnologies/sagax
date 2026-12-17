/** Isolated gallery for headless screenshots of the Settings > Fast
 * decisions card (#8178): the real card with a configured key, Details open,
 * beside a synthetic neighbour card so the row rules can be seen next to
 * rows of another card. Synthetic data only. Not shipped in the app.
 * ?skin=<id>&lang=<code>
 * scripts/capture/fast-decisions-card.mjs shoots dark and light. */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";

import { DecisionModelSettings } from "../components/DecisionModelSettings";
import { DescribedRow, Switch, SettingsGroup } from "../components/SettingsPrimitives";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { StoreProvider, useStore } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
// The capture script opens the Details fold itself (as the other settings
// captures do), so the gallery never touches the stored card state.

// The card reads the store: a config with a configured, on key and both jobs.
function Seed() {
  const { dispatch } = useStore();
  useEffect(() => {
    dispatch({
      type: "configStatus",
      config: {
        viewer: { principalId: "pr_demo" },
        decider: { provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true, taskClass: true } },
      },
    } as never);
  }, [dispatch]);
  return null;
}

// The neighbouring card above Fast decisions on the Models page, drawn here
// with two of its rows so the captures show the rules beside another card.
function Neighbour() {
  return (
    <div data-settings-card="engines.botModels">
      <SettingsGroup groupId="enginesBotModels">
        <DescribedRow label="Bot models" rowId="galleryBotModels">
          <span className="text-[12px] text-ink-secondary">3</span>
        </DescribedRow>
        <DescribedRow label="Reply model" rowId="galleryReplyModel">
          <Switch data-testid="gallery-reply-switch" aria-label="Reply model" checked onClick={() => undefined} />
        </DescribedRow>
      </SettingsGroup>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StoreProvider>
      <div data-settings-window="" className="flex min-h-screen flex-col gap-6 bg-app p-6 text-ink" data-gallery-fast-decisions-card="">
        <Seed />
        <Neighbour />
        <DecisionModelSettings />
      </div>
    </StoreProvider>
  </StrictMode>,
);