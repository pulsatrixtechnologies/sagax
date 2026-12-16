/** Isolated gallery for screenshots of the quick bar (QuickPanel.tsx): the pill right after opening
 * (picking allowed), and with one pick; typing is typed into the field by the capture. Fixtures only.
 * Not shipped in the app. ?mode=bar|picks&lang=en|fr&skin=<id> (M-20261216-001) */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QuickBar } from "../components/quick-bar/QuickPanel";
import type { QuickView } from "../components/quick-bar/protocol";
import { loadLocale } from "../lib/i18n";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
const skin = skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : "midnight";
applySkin(skin);
const lang = params.get("lang") ?? "en";
await loadLocale(lang);
document.documentElement.lang = lang;
const mode = params.get("mode") ?? "bar";
const view: QuickView = {
  bots: [{ id: "wren", name: "Wren", title: "Research", color: "purple" }],
  selected: "wren", locale: lang, app: "Sagax",
  permission: { state: "entry", canPick: true, needs: false, relaunch: false, drag: false, failed: false },
  voice: { engine: "native", offer: true, dictation: { phase: "idle", seconds: 0, levels: [] } } as QuickView["voice"],
  picks: mode === "picks" ? [{ id: "1", app: "Mail", label: "Q4 budget review", quoted: false }] : undefined,
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <div className="w-[760px]">
      <QuickBar view={view} input={() => {}} />
    </div>
  </StrictMode>,
);