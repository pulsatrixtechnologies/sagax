/** Gallery of the shared skeleton and the illustrated empty states.
 * Not shipped. ?part=skeletons|empty|all &lang=fr|en &skin=<id>
 * Fictional copy comes from the catalogs. Nothing here names a real person. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { EmptyState } from "../components/EmptyState";
import { SkeletonInbox, SkeletonRecord, SkeletonRows } from "../components/Skeleton";
import { t, loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
const part = params.get("part") ?? "all";

function Gallery() {
  return (
    <main data-gallery-skeletons="" className="min-h-screen bg-app p-6 text-ink">
      {(part === "all" || part === "skeletons") && (
        <div className="grid gap-3 md:grid-cols-3">
          <section className="rounded-xl border border-hairline-weak bg-panel p-3" data-gallery-skeleton="library"><SkeletonRows label={t("botPanel.library.loading")} rows={4} /></section>
          <section className="rounded-xl border border-hairline-weak bg-panel p-3" data-gallery-skeleton="inbox"><SkeletonInbox label={t("approvals.loading")} /></section>
          <section className="rounded-xl border border-hairline-weak bg-panel p-3" data-gallery-skeleton="record"><SkeletonRecord label={t("recordCard.loading")} /></section>
        </div>
      )}
      {(part === "all" || part === "empty") && (
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <EmptyState art="inbox" title={t("approvals.empty.title")} action={{ label: t("empty.inbox.history"), onClick: () => {} }}>{t("approvals.empty.body")}</EmptyState>
          <EmptyState art="routine" title={t("routines.empty")} action={{ label: t("routinesOverview.new"), onClick: () => {} }}>{t("routinesProfile.emptyLine")}</EmptyState>
          <EmptyState art="calendar" title={t("empty.calendar.title")} action={{ label: t("empty.calendar.action"), onClick: () => {} }}>{t("empty.calendar.body")}</EmptyState>
          <EmptyState art="library" title={t("empty.library.title")} action={{ label: t("empty.library.action"), onClick: () => {} }}>{t("botPanel.library.empty")}</EmptyState>
        </div>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
