/** Isolated gallery for the time field. Not shipped in the app.
 * ?skin=<id>&lang=<code>&motion=reduce */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { TimeField } from "../components/TimeField";
import { activeLocale, loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { scheduleOrderGuard } from "../lib/time-block";
import { clockValue, parseTimeOfDay } from "../lib/time-of-day";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
if (params.get("motion") === "reduce") document.documentElement.dataset.reducedMotion = "true";
await loadLocale(params.get("lang") ?? "en");

const SAMPLES = ["930", "9 h 30", "21.30", "9h37", "midi", "9pm"];

function Gallery() {
  const french = activeLocale().startsWith("fr");
  const [routine, setRoutine] = useState("09:30");
  const [start, setStart] = useState("09:30");
  const [end, setEnd] = useState("10:00");
  const order = scheduleOrderGuard(start, end);
  const trySample = (sample: string) => {
    const parsed = parseTimeOfDay(sample);
    if (typeof parsed === "number") setRoutine(clockValue(parsed));
  };
  return (
    <div data-time-gallery="" className="min-h-screen bg-canvas p-8 text-ink">
      <p className="mb-4 text-[12px] text-ink-tertiary">Not shipped in the app</p>
      <div className="mb-6 w-[420px] space-y-3 rounded-2xl bg-elevated p-4">
        <div>
          <div className="text-[15px] font-medium">{french ? "Suivi des billets" : "Ticket follow-up"}</div>
          <div className="text-[12px] text-ink-secondary">{french ? "Routine de Nimbus" : "Nimbus routine"}</div>
        </div>
        <div className="text-[12px] font-medium text-ink-secondary">{french ? "Quand l'exécuter" : "When it runs"}</div>
        <div className="flex items-start gap-2">
          <span className="pt-1.5 text-[13px]">{french ? "À" : "At"}</span>
          <TimeField ariaLabel={french ? "Heure de la routine" : "Routine time"} value={routine} onChange={setRoutine} />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SAMPLES.map((sample) => (
            <button key={sample} type="button" onClick={() => trySample(sample)} className="rounded-full bg-inset px-2.5 py-1 text-[12px] text-ink">{sample}</button>
          ))}
        </div>
      </div>
      <div className="w-[420px] space-y-3 rounded-2xl bg-elevated p-4">
        <div>
          <div className="text-[15px] font-medium">{french ? "Entrée de temps" : "Time entry"}</div>
          <div className="text-[12px] text-ink-secondary">Ada</div>
        </div>
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
          <span className="text-[12px] font-medium text-ink-secondary">{t("recordWindow.schedule.start")}</span>
          <TimeField ariaLabel={t("recordWindow.schedule.start")} value={start} onChange={setStart} />
          <span className="text-[12px] font-medium text-ink-secondary">{t("recordWindow.schedule.end")}</span>
          <span data-time-end=""><TimeField ariaLabel={t("recordWindow.schedule.end")} value={end} onChange={setEnd} /></span>
          <span className="text-[12px] font-medium text-ink-secondary">{french ? "Durée" : "Duration"}</span>
          <span className="text-[13px] tabular-nums">{order?.note ?? "-"}</span>
        </div>
        {order?.error && <p data-time-order="" role="alert" className="text-[12.5px] text-danger">{order.error}</p>}
        <div className="flex justify-end">
          <button type="button" disabled={Boolean(order?.error)} className="rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-accent-ink disabled:opacity-40">{french ? "Ajouter" : "Add"}</button>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
