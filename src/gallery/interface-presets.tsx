/** Isolated gallery for headless screenshots of Settings > Appearance >
 * Presets: the real InterfacePresets inside a settings card, in the worn
 * skin. Not shipped in the app. ?skin=<id>&lang=<code> */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { InterfacePresets } from "../components/settings/InterfacePresets";
import { ConfirmProvider } from "../components/ConfirmProvider";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConfirmProvider>
      <div data-settings-card="appearance.presets" style={{ padding: 16, maxWidth: 860 }}>
        <InterfacePresets />
      </div>
    </ConfirmProvider>
  </StrictMode>,
);