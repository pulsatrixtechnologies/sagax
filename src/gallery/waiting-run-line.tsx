/** Isolated gallery for the waiting run row's server reason (#10599): a
 * routine run that waits on the person, its row's state line. The scene
 * draws the state line exactly as the component does (src/components/
 * RoutineRunCard.tsx, the queued/waiting branch): `before` reads the
 * server's reason raw, the row's English half before the fix; `after`
 * passes it through localizeServerLine, so a known state reads in the
 * app's language. Neutral fictional bot and routine. Not shipped in the app.
 * ?width=<px>&height=<px>&skin=<id>&lang=en|fr&scene=before|after */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TriangleAlert } from "lucide-react";

import { loadLocale, t } from "../lib/i18n";
import { localizeServerLine } from "../lib/routine-history";
import { routineResultText } from "../lib/routine-display";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
const scene = params.get("scene") === "before" ? "before" : "after";

const reason = "Waiting for your approval";
const name = "Quote follow-up";
// The component's queued/waiting branch, as the two revisions wrote it.
const raw = routineResultText(reason).text;
const before = raw;
const after = localizeServerLine(raw);
const line = scene === "before" ? before : after;
const text = line ? t("routineRun.stateLine", { status: t("routines.status.waiting"), reason: line }) : t("routines.status.waiting");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <div className="min-h-screen bg-canvas px-4 py-6 text-ink" data-gallery-scene={scene}>
      <div className="mx-auto w-full max-w-[560px]">
        <span className="flex h-4 min-w-0 max-w-full items-center gap-0.5 text-[12px] leading-4 text-ink-secondary">
          <span role="img" aria-label={t("routines.status.waiting")} title={t("routines.status.waiting")} className="flex shrink-0 text-warning">
            <TriangleAlert size={12} />
          </span>
          <span className="min-w-0 shrink-0 truncate" title={name}>{name}</span>
          <span className="text-ink-tertiary">&middot;</span>
          <span data-gallery-state-line>{text}</span>
        </span>
      </div>
    </div>
  </StrictMode>,
);