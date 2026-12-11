/** Isolated gallery for the open page's toolbar (D-20261210-029).
 * Not shipped. ?lang=en|fr&skin=<id>&state=collapsed|expanded|<mode>
 * The old row of round icons sits beside the expanding button. */
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Ellipsis, Maximize2, MessageSquare, PinOff, Share } from "lucide-react";

import { PAGE_ROUND_BUTTON } from "../components/PageHeader";
import { PAGE_MODE_LABEL, PAGE_MODES, type PageMode } from "../components/page-toolbar-mode";
import { PAGE_WORD_BUTTON, PageActionCluster, PageModeStatus } from "../components/PageToolbar";
import { cn } from "../lib/cn";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") === "fr" ? "fr" : "en";
await loadLocale(lang);
document.documentElement.lang = lang;

const asked = params.get("state") ?? "collapsed";
const mode = (PAGE_MODES as readonly string[]).includes(asked) ? asked as PageMode : null;
const open = asked === "expanded";
const before = lang === "fr" ? "Avant" : "Before";
const now = lang === "fr" ? "Maintenant" : "Now";

function Round({ label, children }: { label: string; children: ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} className={cn(PAGE_ROUND_BUTTON, "window-no-drag")}>
      {children}
    </button>
  );
}

function ShareButton() {
  return (
    <button type="button" className={cn(PAGE_WORD_BUTTON, "window-no-drag")}>
      <Share size={14} aria-hidden="true" />
      {t("pages.share")}
    </button>
  );
}

function Icons() {
  return (
    <>
      <Round label={t("pages.comments.title")}><MessageSquare size={17} aria-hidden="true" /></Round>
      <Round label={t("pages.unpinFromBar")}><PinOff size={17} aria-hidden="true" /></Round>
      <Round label={t("pages.more")}><Ellipsis size={17} aria-hidden="true" /></Round>
      <Round label={t("pages.fullscreen")}><Maximize2 size={17} aria-hidden="true" /></Round>
    </>
  );
}

const modeLabel = mode ? t(PAGE_MODE_LABEL[mode]) : "";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <div data-gallery-toolbar="" data-gallery-state={asked} className="min-h-screen bg-app p-8 text-ink">
      <p className="mb-6 text-[15px] font-medium">Harbor notes</p>
      <div className="flex flex-wrap items-start gap-10">
        <div>
          <p className="mb-2 text-[12px] text-ink-secondary">{before}</p>
          <div data-gallery-before="" className="flex items-center gap-2">
            <Icons />
            <ShareButton />
          </div>
        </div>
        <div>
          <p className="mb-2 text-[12px] text-ink-secondary">{now}</p>
          <div data-gallery-now="" className="flex items-center gap-2">
            {mode && (
              <PageModeStatus mode={mode} label={modeLabel} done={t("pages.mode.done")}
                doneLabel={t("pages.mode.leave", { name: modeLabel })} onDone={() => undefined} />
            )}
            <PageActionCluster label={t("pages.actions")} open={open} onOpenChange={() => undefined}>
              <Icons />
            </PageActionCluster>
            <ShareButton />
          </div>
        </div>
      </div>
    </div>
  </StrictMode>,
);
