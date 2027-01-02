// Floating mode bar + Hidden panel while customizing (D-20261127-004, #5443).
import { ArrowDown, ArrowUp } from "lucide-react";
import { createPortal } from "react-dom";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useActiveDialog } from "@/lib/active-dialog";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { cn } from "@/lib/cn";
import { ZONE_REGISTRY, zoneComponent } from "@/lib/ui-layout/registry";
import type { ZoneId } from "@/lib/ui-layout/types";
import { composerBarIds, ZONE_IDS } from "@/lib/ui-layout/types";
import { PLACES, type PlaceId } from "@/lib/places";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { layoutPieces, visibilityOnly, type Piece, type Position } from "@/lib/compact-positions";
import type { MovableSpec } from "./movable-elements";
import { UiCustomizeTargets } from "./UiCustomizeTargets";
import { useUiCustomize, usePiecePosition } from "./UiCustomizeMode";
import { UiMovable } from "./UiMovable";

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
  tooltips: "ui.customize.tooltips",
  searchFilters: "settings.searchFilters",
  searchTiles: "settings.searchTiles",
  searchDates: "settings.searchDates",
  routineSwitches: "settings.routineSwitches",
  triggerFolders: "routines.group.folder",
  routineStatistics: "settings.routineStatistics",
  routineCalendarView: "connectApps.capabilities.calendar",
  calendarWaits: "settings.calendarWaits",
  calendarCheckBacks: "settings.calendarCheckBacks",
  dockQuestions: "settings.dockQuestions.title",
  approvalLine: "settings.approvalLine",
  bannerDeny: "settings.bannerDeny",
  jumpLatest: "settings.jumpLatest",
  followUpSuggestions: "widget.aria.suggestions",
};

function PiecePosition({ id }: { id: Piece }) {
  const { position } = useUiCustomize();
  const value = usePiecePosition(id);
  const vertical = id === "searchFilters" || id === "routineStatistics" || id === "triggerFolders";
  return <label className="flex items-center justify-between gap-3 py-1 text-[13px] text-ink">
    {id === "triggerFolders" ? `${t("routines.webhooks")} · ` : ""}{t(PIECE_LABELS[id])}
    <select className="rounded-md bg-card p-1 focus-visible:ring-2 focus-visible:ring-focus" data-piece-position={id} value={value}
      onChange={event => position(id, event.target.value as Position)}>
      <option value="start">{id === "dockQuestions" ? t("settings.dockQuestions.docked") : visibilityOnly(id) ? t("settings.appearance.show") : t(vertical ? "ui.position.top" : "ui.position.left")}</option>
      {id === "jumpLatest" && <option value="center">{t("ui.position.center")}</option>}
      {!visibilityOnly(id) && <option value="end">{t(vertical ? "ui.position.bottom" : "ui.position.right")}</option>}
      <option value="hidden">{id === "dockQuestions" ? t("settings.dockQuestions.inline") : t("ui.customize.hidden")}</option>
    </select>
  </label>;
}

/** What this page does not draw now (folded at this width, or with nothing in
 * it) is set from here: its name is the element the bar opens on. */
function NotDrawn({ list }: { list: readonly MovableSpec[] }) {
  if (!list.length) return null;
  return <div data-ui-customize-undrawn="" className="mb-2 mt-1.5 border-b border-hairline-weak pb-2">
    <ul aria-label={t("ui.customize.undrawn")} className="flex max-w-md flex-wrap gap-1.5">
      {list.map(spec => <li key={`${spec.zoneId}:${spec.id}`}>
        <UiMovable {...spec}><span className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-ink touch:min-h-11">
          {spec.label}<span className="text-[11px] text-ink-secondary">{t(ZONE_REGISTRY[spec.zoneId].labelKey as LocaleKey)}</span>
        </span></UiMovable>
      </li>)}
    </ul>
  </div>;
}

export function UiCustomizeChrome() {
  const api = useUiCustomize();
  const layout = useInterfaceLayout();
  const composer = layout.composer;
  const hiddenEntries = useMemo(() => {
    const rows: { zoneId: ZoneId; id: string; label: string; zoneLabel: string }[] = [];
    for (const zoneId of ZONE_IDS) {
      if (zoneId === "reviewChoices" && layout.settingsChoices !== "rows") continue;
      const zone = api.draft.zones[zoneId];
      for (const id of zone.hidden) {
        // The preset grid and classic colours are available in every layout.
        if (zoneId === "appearanceChoices" && layout.settingsChoices !== "rows"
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

  const dialog = useActiveDialog(api.active);
  const chromeRef = useRef<HTMLDivElement>(null);
  const resetRef = useRef<HTMLButtonElement>(null);
  const [atTop, setAtTop] = useState(false);
  const [missing, setMissing] = useState<readonly MovableSpec[]>([]);
  const onUndrawn = useCallback((next: MovableSpec[]) => {
    const names = (list: readonly MovableSpec[]) => list.map(spec => `${spec.zoneId}:${spec.id}:${spec.label}`).join();
    setMissing(now => (names(now) === names(next) ? now : next));
  }, []);
  const Move = atTop ? ArrowDown : ArrowUp;
  const moveLabel = t(atTop ? "sidebar.section.moveDown" : "sidebar.section.moveUp");
  useLayoutEffect(() => {
    if (!api.active) {
      setAtTop(false);
      return;
    }
    const node = chromeRef.current;
    if (!node || dialog) return;
    // Follow the composer as the draft grows. Only the portal moves.
    const align = () => {
      const box = document.querySelector("[data-composer-box]")?.getBoundingClientRect();
      const foot = document.querySelector("[data-sidebar-foot]")?.getBoundingClientRect();
      // The home composer sits in the middle with a greeting above it.
      // Use the free space below it instead of covering the greeting.
      const home = document.querySelector("[data-home-above]");
      // Always leave the line where "Jump to latest" shows, at its tallest on
      // touch, and the plan's free place above the box: the trays then stay put when the button comes and goes.
      const top = Math.min(!home && box?.height ? box.top - 92 : innerHeight, foot?.height ? foot.top : innerHeight);
      node.style.bottom = atTop ? "auto" : `${Math.max(0, Math.min(innerHeight * 0.6, innerHeight - top))}px`;
      node.style.top = atTop ? "0.75rem" : "auto";
    };
    align();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(align) : null;
    document.querySelectorAll("[data-composer-dock], [data-composer-box], [data-sidebar-foot], [data-home-above]").forEach(el => observer?.observe(el));
    window.addEventListener("resize", align);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", align);
    };
  }, [api.active, dialog, atTop]);

  if (!api.active) return null;
  const split = layout.search === "split";
  if (typeof document === "undefined" || !document.body) return null;

  return <>{createPortal(
    <div
      ref={chromeRef}
      data-ui-customize-chrome=""
      data-ui-customize="1"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 px-3 pb-3"
    >
      <details className="pointer-events-auto min-h-10 overflow-auto overscroll-contain rounded-xl border border-hairline bg-panel px-3 py-2 shadow-lg">
        <summary className="cursor-pointer text-[13px] text-ink">{missing.length > 0 && <>{t("ui.customize.undrawnCount", { count: missing.length })} · </>}{split && <>{t("settings.search")} · </>}{t("routines.title")} · {t("settings.group.conversation")}</summary>
        <div className="flex flex-col">
          <NotDrawn list={missing} />
          {layoutPieces(split).map(id => <PiecePosition key={id} id={id} />)}
        </div>
      </details>
      {hiddenEntries.length > 0 && (
        <div
          data-ui-customize-hidden=""
          className="pointer-events-auto min-h-0 max-h-[35dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-hairline bg-panel/95 p-3 shadow-lg backdrop-blur"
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
                  data-ui-customize-restore-zone={row.zoneId}
                  onClick={event => {
                    const at = hiddenEntries.indexOf(row);
                    api.restore(row.zoneId, row.id);
                    const keyboard = event.detail === 0;
                    // The button leaves with its row: the next Restore takes the focus, then the toolbar.
                    requestAnimationFrame(() => {
                      if (row.zoneId === "teamMenu" && keyboard) return document.querySelector<HTMLElement>("[data-team-map-add] summary")?.focus();
                      const rest = chromeRef.current?.querySelectorAll<HTMLElement>("[data-ui-customize-restore]");
                      (rest?.[Math.min(at, rest.length - 1)] ?? chromeRef.current?.querySelector<HTMLElement>("[data-ui-customize-save]"))?.focus({ preventScroll: !keyboard });
                    });
                  }}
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
          "pointer-events-auto flex shrink-0 items-center gap-2 rounded-full border border-hairline bg-panel/95 px-2 py-1.5 shadow-lg backdrop-blur",
        )}
      >
        {!dialog && (
          <button type="button" data-ui-customize-move="" aria-label={moveLabel} title={moveLabel}
            className="inline-flex size-7 items-center justify-center rounded-full text-ink-secondary hover:bg-menu-hover"
            onClick={() => setAtTop(value => !value)}>
            <Move size={16} aria-hidden="true" />
          </button>
        )}
        <button
          ref={resetRef}
          type="button"
          data-ui-customize-reset=""
          onClick={() => api.requestReset(resetRef)}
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
  )}
    <UiCustomizeTargets host={dialog ?? document.body} onUndrawn={onUndrawn} />
  </>;
}
