// Floating mode bar + Hidden panel while customizing (D-20261127-004, #5443).
import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { cn } from "@/lib/cn";
import { ZONE_REGISTRY, zoneComponent } from "@/lib/ui-layout/registry";
import type { ZoneId } from "@/lib/ui-layout/types";
import { composerBarIds, ZONE_IDS } from "@/lib/ui-layout/types";
import { PLACES, type PlaceId } from "@/lib/places";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { layoutPieces, visibilityOnly, type Piece, type Position } from "@/lib/compact-positions";
import { useUiCustomize, usePiecePosition } from "./UiCustomizeMode";

function labelFor(zoneId: ZoneId, id: string): string {
  if (zoneId === "appForm" && /^field[0-9]+$/.test(id)) return t("teach.field.field") + " " + id.slice(5);
  const spec = zoneComponent(zoneId, id);
  if (spec) {
    if (spec.labelKey === "ui.customize.item.section") {
      return id.startsWith("section:") ? id.slice("section:".length) : t(spec.labelKey as LocaleKey);
    }
    return t(spec.labelKey as LocaleKey);
  }
  if (id.startsWith("section:")) return id.slice("section:".length);
  return id;
}

// Whole keys: a key built from its family alone hides every unread key of that family from the scan.
const PIECE_LABELS: Record<Piece, LocaleKey> = {
  searchFilters: "settings.searchFilters",
  searchTiles: "settings.searchTiles",
  searchDates: "settings.searchDates",
  routineSwitches: "settings.routineSwitches",
  routineStatistics: "settings.routineStatistics",
  routineCalendarView: "connectApps.capabilities.calendar",
  calendarWaits: "settings.calendarWaits",
  calendarCheckBacks: "settings.calendarCheckBacks",
  dockQuestions: "settings.dockQuestions.title",
  approvalLine: "settings.approvalLine",
  jumpLatest: "settings.jumpLatest",
  followUpSuggestions: "widget.aria.suggestions",
};

function PiecePosition({ id }: { id: Piece }) {
  const { position } = useUiCustomize();
  const value = usePiecePosition(id);
  const vertical = id === "searchFilters" || id === "routineStatistics";
  return <label className="flex items-center justify-between gap-3 py-1 text-[13px] text-ink">
    {t(PIECE_LABELS[id])}
    <select className="rounded-md bg-card p-1 focus-visible:ring-2 focus-visible:ring-focus" data-piece-position={id} value={value}
      onChange={event => position(id, event.target.value as Position)}>
      <option value="start">{id === "dockQuestions" ? t("settings.dockQuestions.docked") : visibilityOnly(id) ? t("settings.appearance.show") : t(vertical ? "ui.position.top" : "ui.position.left")}</option>
      {id === "jumpLatest" && <option value="center">{t("ui.position.center")}</option>}
      {!visibilityOnly(id) && <option value="end">{t(vertical ? "ui.position.bottom" : "ui.position.right")}</option>}
      <option value="hidden">{id === "dockQuestions" ? t("settings.dockQuestions.inline") : t("ui.customize.hidden")}</option>
    </select>
  </label>;
}

// Native modal dialogs make the rest of the document inert. Follow dialogs
// opened or removed while the person is already customizing.
function useCustomizeDialog(active: boolean) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  useLayoutEffect(() => {
    if (!active) return;
    const update = () => {
      const focused = document.activeElement?.closest<HTMLDialogElement>("dialog[open]");
      setDialog(focused ?? Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).at(-1) ?? null);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ["open"] });
    document.addEventListener("focusin", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("focusin", update);
    };
  }, [active]);
  return dialog;
}

export function UiCustomizeChrome({ jiggleFrame = false }: { jiggleFrame?: boolean } = {}) {
  const api = useUiCustomize();
  const layout = useInterfaceLayout();
  const composer = layout.composer;
  const hiddenEntries = useMemo(() => {
    const rows: { zoneId: ZoneId; id: string; label: string; zoneLabel: string }[] = [];
    for (const zoneId of ZONE_IDS) {
      if (zoneId === "reviewChoices" && layout.settingsChoices !== "tiles") continue;
      const zone = api.draft.zones[zoneId];
      for (const id of zone.hidden) {
        // The preset grid and classic colours are available even without choice tiles.
        if (zoneId === "appearanceChoices" && layout.settingsChoices !== "tiles"
          && id !== "interfacePresets" && id !== "classicPalette") continue;
        if (zoneId === "composerBar" && !composerBarIds(composer).includes(id)) continue;
        const place = zoneId === "places" ? PLACES[id as PlaceId]?.as?.[layout.left] : undefined;
        rows.push({
          zoneId,
          id,
          label: place ? t(place.label) : labelFor(zoneId, id),
          zoneLabel: t(ZONE_REGISTRY[zoneId].labelKey as LocaleKey),
        });
      }
    }
    return rows;
  }, [api.draft, composer, layout.left, layout.settingsChoices]);

  // #10232: the trays float over the app's foot; the shell reserves their
  // measured height while the mode is on, so they cover no row of the app.
  const dialog = useCustomizeDialog(api.active);
  const chromeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!api.active || typeof document === "undefined") return;
    const root = document.documentElement;
    root.dataset.uiCustomizeActive = "";
    const node = chromeRef.current;
    const measure = () => root.style.setProperty("--ui-customize-chrome", `${node?.offsetHeight ?? 0}px`);
    measure();
    const observer = typeof ResizeObserver === "function" && node ? new ResizeObserver(measure) : null;
    if (node && observer) observer.observe(node);
    return () => {
      observer?.disconnect();
      delete root.dataset.uiCustomizeActive;
      root.style.removeProperty("--ui-customize-chrome");
    };
  }, [api.active, dialog]);

  if (!api.active) return null;
  const split = layout.search === "split";
  if (typeof document === "undefined" || !document.body) return null;

  return createPortal(
    <div
      ref={chromeRef}
      data-ui-customize-chrome=""
      data-ui-customize="1"
      data-ui-jiggle-frame={jiggleFrame ? "1" : undefined}
      className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 px-3 pb-3"
    >
      <details className="pointer-events-auto max-h-[45vh] overflow-auto rounded-xl border border-hairline bg-panel px-3 py-2 shadow-lg">
        <summary className="cursor-pointer text-[13px] text-ink">{split && <>{t("settings.search")} · </>}{t("routines.title")} · {t("settings.group.conversation")}</summary>
        {layoutPieces(split).map(id => <PiecePosition key={id} id={id} />)}
      </details>
      {hiddenEntries.length > 0 && (
        <div
          data-ui-customize-hidden=""
          className="pointer-events-auto max-h-[35dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-hairline bg-panel/95 p-3 shadow-lg backdrop-blur"
        >
          <div className="mb-2 text-[12px] font-medium text-ink-secondary">{t("ui.customize.hidden")}</div>
          <ul className="flex flex-col gap-1">
            {hiddenEntries.map((row) => (
              <li key={`${row.zoneId}:${row.id}`} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[13px] text-ink">
                  {row.label}
                  <span className="ml-1 text-[11px] text-ink-tertiary">{row.zoneLabel}</span>
                </span>
                <button
                  type="button"
                  data-ui-customize-restore={row.id}
                  onClick={() => api.restore(row.zoneId, row.id)}
                  className="rounded-full px-2.5 py-1 text-[12px] text-ink-secondary hover:bg-menu-hover hover:text-ink"
                >
                  {t("ui.customize.restore")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div
        data-ui-customize-toolbar=""
        className={cn(
          "pointer-events-auto flex items-center gap-2 rounded-full border border-hairline bg-panel/95 px-2 py-1.5 shadow-lg backdrop-blur",
        )}
      >
        <button
          type="button"
          data-ui-customize-reset=""
          onClick={() => api.requestReset()}
          className="rounded-full px-2.5 py-1 text-[12px] text-ink-secondary hover:bg-menu-hover hover:text-ink"
        >
          {t("ui.customize.reset")}
        </button>
        <button
          type="button"
          data-ui-customize-cancel=""
          onClick={() => api.cancel()}
          className="rounded-full px-2.5 py-1 text-[12px] text-ink-secondary hover:bg-menu-hover hover:text-ink"
        >
          {t("ui.customize.cancel")}
        </button>
        <button
          type="button"
          data-ui-customize-save=""
          onClick={() => api.save()}
          className="rounded-full bg-accent px-2.5 py-1 text-[12px] text-accent-ink hover:brightness-110"
        >
          {t("ui.customize.save")}
        </button>
      </div>
    </div>,
    dialog ?? document.body,
  );
}
