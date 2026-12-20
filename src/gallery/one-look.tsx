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
        {view === "b" && <style>{`
          [data-skin-grid] { grid-template-columns: repeat(3, 1fr) }
          [data-skin-grid]::before { grid-column: 1 / -1 }
          [data-skin-grid]::before { content: "Sagax"; font-size: 13px }
          [data-skin-family="claude"] { grid-column-start: 1 }
        `}</style>}
      </div>
    </ConfirmProvider>
  </StrictMode>,
));
if (view === "b") {
  const heading = document.createElement("h3");
  heading.className = "col-span-full text-[13px]";
  heading.textContent = "Inspirées d’autres apps";
  document.querySelector('[data-skin-family="claude"]')?.before(heading);
}
