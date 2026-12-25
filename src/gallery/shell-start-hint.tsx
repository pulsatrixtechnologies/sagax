/** Isolated gallery for the app's never-connected screen (#10407): the
 * loading block of App.tsx-parts/ShellLayout.tsx before a server ever
 * answered — the spinner, the connecting line and the start hint. Mirrors
 * that block's markup (drag strip and waiting sends left out: nothing to
 * show there in a gallery). Not shipped in the app.
 * Captured by scripts/capture/french-leftovers-10407.mjs.
 * ?skin=<id>&lang=<code>&hint=before|after: hint=before keeps the hardcoded
 * English line the screen carried before #10407 (the before capture); the
 * default reads the catalog's app.startHint. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Loader2 } from "lucide-react";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");
const hint = params.get("hint") === "before" ? "Start it with" : t("app.startHint");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <main className="relative flex h-screen min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-app text-ink-secondary">
      <Loader2 size={20} className="animate-spin" />
      <div className="text-[14px]">{t("app.connecting")}</div>
      <div className="text-[12px]">
        {hint} <code className="rounded bg-raised px-1.5 py-0.5">pnpm dev:server</code>
      </div>
    </main>
  </StrictMode>,
);