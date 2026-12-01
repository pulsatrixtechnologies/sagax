/** Isolated gallery for headless screenshots of the composer's queued
 * messages (#5981). Not shipped in the app.
 * ?lang=<code>&skin=<id>&n=1|2|5&open=1
 * `n` is how many waiting items; `open=1` expands the multi-item fold. */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { QueuedComposerMessages } from "../components/ComposerQueuedMessages";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "en";
await loadLocale(lang);
const count = Math.max(1, Math.min(5, Number(params.get("n") ?? "2") || 2));
const open = params.get("open") === "1";

const TEXTS = [
  "Check the weekend backups",
  "Also ping the on-call when they finish",
  "Summarize the last three tickets",
  "Draft a short note for the client",
  "Queue a follow-up for Monday morning",
];

const items = TEXTS.slice(0, count).map((text, index) => ({
  queueId: `q${index + 1}`,
  text,
}));

function Scene() {
  useEffect(() => {
    if (!open || count <= 1) return;
    const fold = document.querySelector<HTMLButtonElement>("[data-inline-fold] > button");
    if (fold && fold.getAttribute("aria-expanded") !== "true") fold.click();
  }, []);

  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col justify-end gap-3 bg-app p-6">
      <p className="text-[12px] text-ink-tertiary" data-gallery-meta="">
        {`n=${count}${open ? " open" : ""}`}
      </p>
      <div data-queued-gallery="" data-count={count} data-open={open ? "1" : "0"}>
        <QueuedComposerMessages
          items={items}
          onSteer={() => {}}
          steerMode="all"
          onCancel={() => {}}
          onEdit={() => {}}
        />
      </div>
      <div className="relative z-[2] rounded-2xl border border-hairline/40 bg-raised px-4 py-3 text-[14px] text-ink-tertiary">
        {t("composer.placeholder.bot", { name: "Scout" })}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Scene />
  </StrictMode>,
);
