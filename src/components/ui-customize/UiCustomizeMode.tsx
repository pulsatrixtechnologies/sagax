// Whole-app customize mode context (D-20261127-004, #5443).
// Draft edits until Save; Escape / Cancel discard; Reset confirms in-page.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { useConfirm } from "../ConfirmProvider";
import { t } from "@/lib/i18n";
import {
  cloneLayout,
  hideInZone,
  moveInZone,
  nudgeInZone,
  placeComposerResearch,
  restoreInZone,
  setComposerSide,
  setUsagePlacement,
} from "@/lib/ui-layout/draft";
import {
  defaultUiLayout,
  getUiLayout,
  resetLayoutDraft,
  resetUiLayoutToDefaults,
  setUiLayout,
  subscribeUiLayout,
} from "@/lib/ui-layout/preference";
import { mergeSidebarSections } from "@/lib/ui-layout/sidebar-order";
import { seated, unseated } from "@/lib/composer-meter-seats";
import { stepComposerItem, stepInList } from "@/lib/ui-layout/bot-panel-order";
import { defaultPositions, pieces, positions, savePositions, type Piece, type Position, type PositionDraft } from "@/lib/compact-positions";
import { composerBarIds, type UiLayoutV1, type UsagePlacement, type ZoneId } from "@/lib/ui-layout/types";
import { useInterfaceLayout } from "@/lib/interface-layout";

/** What the gesture (or the keyboard) pointed at: one element of a zone, or the
 * zone itself when the point landed on its surface and not on an element (M-20261129-029). */
export type UiSelection = { zoneId: ZoneId; id: string | null };

export type UiCustomizeApi = {
  active: boolean;
  draft: UiLayoutV1;
  positions: PositionDraft;
  position: (id: Piece, value: Position) => void;
  /** Enter the mode, optionally with the element the person pointed at held
   * selected and highlighted (M-20261129-029). Re-entering while the mode is
   * open keeps the draft and only moves the selection. */
  begin: (selected?: UiSelection | null) => void;
  /** Move the highlight without touching the draft. */
  select: (selected: UiSelection | null) => void;
  /** The highlighted element, or the zone whose surface was clicked. */
  selected: UiSelection | null;
  save: () => void;
  cancel: () => void;
  /** Opens ConfirmDialog; on confirm resets draft (and persisted on save path via resetDefaults). */
  requestReset: () => void;
  /** Persist defaults immediately and leave mode (after confirm). */
  resetAndLeave: () => void;
  hide: (zoneId: ZoneId, id: string) => void;
  restore: (zoneId: ZoneId, id: string) => void;
  move: (zoneId: ZoneId, id: string, toIndex: number) => void;
  nudge: (zoneId: ZoneId, id: string, delta: -1 | 1) => void;
  /** One step among the items a surface draws (`list`): a neighbour the
   * surface does not draw (a section that does not apply to this bot) is
   * stepped over, so every press moves the item on screen (M-20261203-037). */
  step: (zoneId: ZoneId, id: string, delta: -1 | 1, list: readonly string[]) => void;
  setSide: (id: string, side: "left" | "right") => void;
  setPlacement: (placement: UsagePlacement) => void;
  /** Merge live sidebar section ids into the draft order while customizing. */
  ensureSidebarSections: (sectionIds: string[]) => void;
  /** Give Research its place in the draft while the message bar offers it. */
  ensureComposerResearch: () => void;
  dragging: { zoneId: ZoneId; id: string } | null;
  setDragging: (next: { zoneId: ZoneId; id: string } | null) => void;
};

const UiCustomizeContext = createContext<UiCustomizeApi | null>(null);

export function UiCustomizeProvider({ children }: { children: ReactNode }) {
  const confirm = useConfirm();
  const layout = useInterfaceLayout();
  const composer = layout.composer;
  const meter = composer.meter;
  const compact = layout.search === "split";
  const [changes, setChanges] = useState<PositionDraft>({});
  const position = useCallback((id: Piece, value: Position) => {
    setChanges(current => ({ ...current, [id]: value }));
  }, []);
  const [active, setActive] = useState(false);
  const [draft, setDraft] = useState<UiLayoutV1>(() => cloneLayout(getUiLayout()));
  const [dragging, setDragging] = useState<{ zoneId: ZoneId; id: string } | null>(null);
  const [selected, setSelected] = useState<UiSelection | null>(null);

  // Keep draft aligned with store when not customizing (another window / bot set).
  useEffect(() => {
    return subscribeUiLayout(() => {
      if (active) return;
      setDraft(cloneLayout(getUiLayout()));
    });
  }, [active]);

  const begin = useCallback((selected?: UiSelection | null) => {
    // Already in the mode: the draft is the person's work, keep it and only
    // move the highlight to what they pointed at (M-20261129-029).
    if (selected !== undefined) setSelected(selected);
    if (!active) {
      setChanges({});
      // the context and the plan take their place in the draft, so both can move
      setDraft(seated(cloneLayout(getUiLayout()), meter));
      setDragging(null);
    }
    setActive(true);
  }, [active, meter]);

  const select = useCallback((next: UiSelection | null) => setSelected(next), []);

  const save = useCallback(() => {
    savePositions(changes);
    setUiLayout(unseated(draft, meter));
    setDragging(null);
    setSelected(null);
    setActive(false);
  }, [draft, changes, meter]);

  const cancel = useCallback(() => {
    setDraft(cloneLayout(getUiLayout()));
    setDragging(null);
    setSelected(null);
    setActive(false);
  }, []);

  const resetAndLeave = useCallback(() => {
    if (compact) savePositions(defaultPositions());
    const next = resetUiLayoutToDefaults();
    setDraft(cloneLayout(next));
    setDragging(null);
    setSelected(null);
    setActive(false);
  }, [compact]);

  const requestReset = useCallback(() => {
    void confirm({
      title: t("ui.customize.resetConfirm.title"),
      body: t("ui.customize.resetConfirm.body"),
      confirmLabel: t("ui.customize.resetConfirm.confirm"),
      tone: "neutral",
    }).then((ok) => {
      if (!ok) return;
      // Reset draft to defaults while staying in mode so the person can Save or keep editing.
      if (compact) setChanges(defaultPositions());
      setDraft((current) => seated(resetLayoutDraft(current), meter));
      setDragging(null);
    });
  }, [confirm, compact, meter]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (active) root.setAttribute("data-ui-customize", "1");
    else root.removeAttribute("data-ui-customize");
    return () => root.removeAttribute("data-ui-customize");
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const onKey = (event: Event) => {
      const key = (event as globalThis.KeyboardEvent).key;
      if (key !== "Escape") return;
      // ConfirmDialog handles its own Escape; skip when a dialog is open.
      // A dialog, and the context menu that opened the mode, answer Escape first.
      if (document.querySelector("[data-confirm-dialog], [role='alertdialog'], [data-ui-customize-menu]")) return;
      event.preventDefault();
      event.stopPropagation();
      setDraft(cloneLayout(getUiLayout()));
      setDragging(null);
      setSelected(null);
      setActive(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active]);

  const hide = useCallback((zoneId: ZoneId, id: string) => {
    setDraft((current) => hideInZone(current, zoneId, id));
  }, []);
  const restore = useCallback((zoneId: ZoneId, id: string) => {
    setDraft((current) => restoreInZone(current, zoneId, id));
  }, []);
  const move = useCallback((zoneId: ZoneId, id: string, toIndex: number) => {
    setDraft((current) => moveInZone(current, zoneId, id, toIndex));
  }, []);
  const nudge = useCallback((zoneId: ZoneId, id: string, delta: -1 | 1) => {
    setDraft((current) => zoneId === "composerBar"
      ? stepComposerItem(current, id, delta, composerBarIds(composer))
      : nudgeInZone(current, zoneId, id, delta));
  }, [composer]);
  const step = useCallback((zoneId: ZoneId, id: string, delta: -1 | 1, list: readonly string[]) => {
    setDraft((current) => stepInList(current, zoneId, id, delta, list));
  }, []);
  const setSide = useCallback((id: string, side: "left" | "right") => {
    setDraft((current) => setComposerSide(current, id, side));
  }, []);
  const setPlacement = useCallback((placement: UsagePlacement) => {
    setDraft((current) => setUsagePlacement(current, placement));
  }, []);

  const ensureSidebarSections = useCallback((sectionIds: string[]) => {
    setDraft((current) => {
      const merged = mergeSidebarSections(current.zones.sidebar, sectionIds);
      if (
        merged.order.length === current.zones.sidebar.order.length
        && merged.order.every((id, index) => id === current.zones.sidebar.order[index])
      ) return current;
      return {
        ...current,
        zones: { ...current.zones, sidebar: merged },
      };
    });
  }, []);

  const ensureComposerResearch = useCallback(() => setDraft(placeComposerResearch), []);

  const api = useMemo<UiCustomizeApi>(() => ({
    active,
    positions: changes,
    position,
    draft,
    begin,
    select,
    selected,
    save,
    cancel,
    requestReset,
    resetAndLeave,
    hide,
    restore,
    move,
    nudge,
    step,
    setSide,
    setPlacement,
    ensureSidebarSections,
    ensureComposerResearch,
    dragging,
    setDragging,
  }), [
    active, changes, position, draft, begin, select, selected, save, cancel, requestReset, resetAndLeave,
    hide, restore, move, nudge, step, setSide, setPlacement, ensureSidebarSections, ensureComposerResearch, dragging,
  ]);

  return (
    <UiCustomizeContext.Provider value={api}>
      {children}
    </UiCustomizeContext.Provider>
  );
}

/** Stable no-op when a surface mounts outside UiCustomizeProvider (gallery / isolated tests). */
const NOOP_CUSTOMIZE: UiCustomizeApi = {
  active: false,
  positions: {},
  position: () => undefined,
  draft: defaultUiLayout(),
  begin: () => undefined,
  select: () => undefined,
  selected: null,
  save: () => undefined,
  cancel: () => undefined,
  requestReset: () => undefined,
  resetAndLeave: () => undefined,
  hide: () => undefined,
  restore: () => undefined,
  move: () => undefined,
  nudge: () => undefined,
  step: () => undefined,
  setSide: () => undefined,
  setPlacement: () => undefined,
  ensureSidebarSections: () => undefined,
  ensureComposerResearch: () => undefined,
  dragging: null,
  setDragging: () => undefined,
};

export function usePiecePosition(id: Piece): Position {
  const api = useUiCustomize();
  const shown = pieces[id].use() === "on";
  const saved = positions[id].use();
  return (api.active && api.positions[id]) || (shown ? saved : "hidden");
}

export function useUiCustomize(): UiCustomizeApi {
  const ctx = useContext(UiCustomizeContext);
  return ctx ?? NOOP_CUSTOMIZE;
}

/** What a zone's own container spreads (M-20261129-029): it wears
 * `data-ui-customize-zone` so a right click or a long press can find the zone,
 * and `data-ui-zone-selected` while the gesture landed on the zone's surface
 * instead of on one of its registered elements. */
export function useUiZoneProps(zoneId: ZoneId): {
  "data-ui-customize-zone": ZoneId;
  "data-ui-zone-selected"?: "";
} {
  const { selected } = useUiCustomize();
  return selected?.zoneId === zoneId && selected.id === null
    ? { "data-ui-customize-zone": zoneId, "data-ui-zone-selected": "" }
    : { "data-ui-customize-zone": zoneId };
}
