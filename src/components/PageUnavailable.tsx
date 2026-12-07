// The page's glyph, and what shows in place of a page that cannot be drawn
// (src/components/PageViewer.tsx re-exports both). A deleted app still
// installed on this computer offers Uninstall there (#6602): its entry goes in
// one click, the person's data stays as it is.
import { useState } from "react";
import { Globe } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { setAppInstalled, useInstalledApps } from "@/lib/installed-apps";

/** The page's icon: a globe (a page is shared by a link) on the accent tint,
 * the same on the card, the panel's title pill, the Library and a message
 * about the page. Theme tokens only, so it follows light and dark (#1922);
 * an artifact wears an app window instead. */
export function PageGlyph({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <span aria-hidden="true" data-page-glyph
      className={cn("inline-flex shrink-0 items-center justify-center rounded-[6px] bg-accent/15 text-accent-text", className)}
      style={{ width: size, height: size }}>
      <Globe size={Math.round(size * 0.68)} strokeWidth={2.2} />
    </span>
  );
}

/** In place of the page when it cannot be drawn: deleted, or its preview
 * could not be asked. A neutral line and Close, never a spinner that does
 * not end, never the app. */
export function PageUnavailable({ kind, detail, pageId, onClose }: { kind: "gone" | "failed"; detail?: string; pageId?: string; onClose(): void }) {
  // a deleted app still installed on this computer (#6602): its entry can go in one click
  const installed = useInstalledApps();
  const [busy, setBusy] = useState(false);
  const [failedUninstall, setFailedUninstall] = useState(false);
  const uninstallable = kind === "gone" && pageId !== undefined && installed?.has(pageId) === true;
  const uninstall = async () => {
    setBusy(true);
    const failed = await setAppInstalled({ appId: pageId!, title: "" }, false);
    setBusy(false);
    setFailedUninstall(failed !== null);
    if (!failed) onClose();
  };
  const pill = "window-no-drag rounded-full border border-hairline/60 bg-raised px-4 py-1.5 text-[13px] font-medium text-ink hover:bg-raised-hover";
  return (
    <div data-page-unavailable={kind} role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <PageGlyph size={36} className="rounded-xl opacity-60" />
      <p className="text-[14px] font-medium text-ink">{kind === "gone" ? t("pages.gone") : t("pages.previewUnavailable")}</p>
      {kind === "failed" && detail ? <p className="max-w-md text-[12px] text-ink-secondary">{detail}</p> : null}
      {failedUninstall && <p className="max-w-md text-[12px] text-danger">{t("pages.installFailed")}</p>}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {uninstallable && (
          <button type="button" data-page-unavailable-uninstall disabled={busy} onClick={() => void uninstall()} className={pill}>
            {t("pages.uninstall")}
          </button>
        )}
        <button type="button" data-page-unavailable-close onClick={onClose} className={pill}>
          {t("pages.close")}
        </button>
      </div>
    </div>
  );
}
