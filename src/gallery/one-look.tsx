import { SkinPicker } from "../components/SkinPicker";
import { SettingsGroup } from "../components/SettingsPrimitives";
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

import { flushSync } from "react-dom";
flushSync(() => createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConfirmProvider>
      <div id="comparison" data-settings-window="" className="bg-app text-ink p-4 max-w-[760px]">
        <style>{`
          [data-skin-family="duet"] { display: none }
          [data-skin-grid] { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)) }
          [data-skin-grid]::after { content: "Ton choix applique les couleurs, la disposition et les réglages associés."; grid-column: 1 / -1; font-size: 12px; color: var(--ink-secondary) }
        `}</style>
        {view === "b" && <style>{`
          [data-skin-grid] { grid-template-columns: repeat(3, 1fr) }
          [data-skin-grid]::before, [data-skin-grid]::after { grid-column: 1 / -1 }
          [data-skin-grid]::before { content: "Sagax"; font-size: 13px }
          [data-skin-family="claude"] { grid-column-start: 1 }
        `}</style>}
        <SettingsGroup title="Apparence" groupId="theme">
          <div className="px-3 pb-1 pt-2"><SkinPicker only="themes" customizeOpen={false} /></div>
        </SettingsGroup>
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
