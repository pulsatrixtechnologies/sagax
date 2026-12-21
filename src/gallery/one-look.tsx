import { InterfacePresets } from "../components/settings/InterfacePresets";
import { flushSync } from "react-dom";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { ConfirmProvider } from "../components/ConfirmProvider";

import { loadLocale } from "../lib/i18n";
import { chooseSkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
chooseSkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin(), false);
await loadLocale("fr");
const view = params.get("view") ?? "a";

flushSync(() => createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConfirmProvider>
      <div id="comparison" data-settings-window="" className="bg-app text-ink p-4 max-w-[760px]">
        {view === "before" ? (
          <img alt="Réglages précédents" src={skinParam === "pulsatrix" ? "/docs/mockups/one-look/before-dark.png" : "/docs/mockups/one-look/before-light.png"} />
        ) : <InterfacePresets />}
      </div>
    </ConfirmProvider>
  </StrictMode>,
));
