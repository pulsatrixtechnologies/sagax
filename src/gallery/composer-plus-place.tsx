/** Isolated gallery for headless captures of the composer's + menu in the
 * window (#8289): the message box's real shell (chatComposerShellClass, which
 * clips on x), its capsule (COMPOSER_PILL) and the real + menu open, with the
 * + left of the field (the default) or right of it (Customize), and a side
 * panel beside the chat or not. Not shipped in the app.
 * ?skin=<id>&lang=<code>&side=left|right&panel=0|1 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ArrowUp, Ear, ImagePlay, Mic } from "lucide-react";
import { COMPOSER_PILL } from "../components/Composer.tsx-parts/ComposerEditor";
import { ATTACH_ICON, ComposerPlusMenu, RecordMark, SECONDARY_CIRCLE, SECONDARY_GLYPH, type PlusMenuItem } from "../components/ComposerControls";
import { usePlusPointing } from "../components/Composer.tsx-parts/usePlusPointing";
import { chatComposerShellClass } from "../lib/chat-bubble-width";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
const right = params.get("side") === "right";
const panel = params.get("panel") === "1";

const items: PlusMenuItem[] = [
  { id: "attach", group: "add", label: t("composer.plus.attach"), icon: ATTACH_ICON, onSelect: () => {} },
  { id: "gif", group: "add", label: t("composer.plus.gif"), icon: <ImagePlay size={16} aria-hidden="true" />, onSelect: () => {} },
  { id: "teach", group: "add", label: t("composer.plus.teach"), icon: <RecordMark />, hint: "/learn", onSelect: () => {} },
  { id: "listen", group: "add", label: t("listening.menu"), icon: <Ear size={16} aria-hidden="true" />, onSelect: () => {} },
];

function Bar() {
  // #9689: the real pointing row, with the + menu's own open (a no-op here)
  const pointing = usePlusPointing(() => {});
  const shown: PlusMenuItem[] = pointing ? [items[0]!, pointing, ...items.slice(1)] : items;
  const plus = <ComposerPlusMenu initialOpen items={shown} align={right ? "end" : "start"} />;
  return (
    <div data-composer-shell="" className={chatComposerShellClass("reading")}>
      <div className="pointer-events-auto relative w-full">
        <div data-tour="composer" className={COMPOSER_PILL}>
          <div className="flex items-end gap-1">
            {!right && plus}
            <textarea rows={1} placeholder={t("composer.placeholder.bot", { name: "Christopher" })} className="block min-h-6 w-full flex-1 resize-none bg-transparent chat-input-text px-1 py-1.5 placeholder:text-ink-secondary focus:outline-none" />
            <div className="ml-auto flex items-center gap-2">
              <span className="whitespace-nowrap rounded-full px-2 text-[13px] text-ink-secondary">Claude Opus 5.5</span>
              <span className={SECONDARY_CIRCLE}><Mic size={SECONDARY_GLYPH} aria-hidden="true" /></span>
              {right && plus}
              <span className="flex size-7 items-center justify-center rounded-full bg-ink text-app"><ArrowUp size={16} aria-hidden="true" /></span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Gallery() {
  return (
    <div className="flex h-screen bg-app text-ink">
      <div className="flex min-w-0 flex-1 flex-col justify-end">
        <Bar />
      </div>
      {panel && <aside className="w-[360px] shrink-0 border-l border-hairline bg-raised p-4 text-[13px] text-ink-secondary">Panel</aside>}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
