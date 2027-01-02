// Unified synced preference sagax.uiLayout.v1 (D-20261127-004, #5443).
// Absorbs sagax.composerBarLayout.v1 and sagax.usagePillPlacement.v1 on first
// read; mirrors them on every save so Appearance rows and old readers keep working.
import { useSyncExternalStore } from "react";

import { markContext, mergeUiLayout } from "../../../shared/ui-layout";
import { localIds, withElementIds, type LoadedLayout } from "../ui-schema/pages";
import { fillMissingAtDefault } from "./ordered-of";
import { defaultZoneOrder } from "./registry";
import type { UiLayoutV1, UsagePlacement, ZoneId, ZoneLayout } from "./types";
import {
  COMPOSER_BAR_COMPONENT_IDS,
  COMPOSER_BAR_KNOWN_IDS,
  UI_LAYOUT_KEY,
  USAGE_PLACEMENTS,
  ZONE_IDS,
} from "./types";

export const COMPOSER_BAR_LAYOUT_LEGACY_KEY = "sagax.composerBarLayout.v1";
export const USAGE_PILL_PLACEMENT_LEGACY_KEY = "sagax.usagePillPlacement.v1";

export function defaultUiLayout(): LoadedLayout {
  return withElementIds({
    version: 1,
    zones: {
      composerBar: {
        order: defaultZoneOrder("composerBar"),
        hidden: [],
        left: 1,
        usagePlacement: "inBar",
      },
      composerContext: { order: defaultZoneOrder("composerContext"), hidden: [] },
      home: { order: defaultZoneOrder("home"), hidden: [] },
      library: { order: defaultZoneOrder("library"), hidden: [] },
      sidebar: {
        order: defaultZoneOrder("sidebar"),
        sidebarOrderV2: true,
        hidden: [],
      },
      conversationHeader: {
        order: defaultZoneOrder("conversationHeader"),
        hidden: [],
      },
      botPage: {
        order: defaultZoneOrder("botPage"),
        hidden: [],
      },
      botPanelSections: {
        order: defaultZoneOrder("botPanelSections"),
        hidden: [],
      },
      botPanelButtons: {
        order: defaultZoneOrder("botPanelButtons"),
        hidden: [],
      },
      teamMenu: { order: defaultZoneOrder("teamMenu"), hidden: [] },
      routineNotice: { order: defaultZoneOrder("routineNotice"), hidden: [] },
      inbox: { order: defaultZoneOrder("inbox"), hidden: [] },
      appForm: { order: defaultZoneOrder("appForm"), hidden: [] },
      waitingActions: { order: defaultZoneOrder("waitingActions"), hidden: [] },
      mascotPoint: { order: defaultZoneOrder("mascotPoint"), hidden: [] },
      mascotHover: { order: defaultZoneOrder("mascotHover"), hidden: [] },
      desktopFolderControls: { order: defaultZoneOrder("desktopFolderControls"), hidden: [] },
      appearanceChoices: { order: defaultZoneOrder("appearanceChoices"), hidden: [] },
      projectTabs: { order: defaultZoneOrder("projectTabs"), hidden: [] },
      creationTools: { order: defaultZoneOrder("creationTools"), hidden: [] },
      creationFilters: { order: defaultZoneOrder("creationFilters"), hidden: [] },
      creationRow: { order: defaultZoneOrder("creationRow"), hidden: [] },
      projectHead: { order: defaultZoneOrder("projectHead"), hidden: [] },
      projectPage: { order: defaultZoneOrder("projectPage"), hidden: [] },
      projectFacts: { order: defaultZoneOrder("projectFacts"), hidden: [] },
      projectDetails: { order: defaultZoneOrder("projectDetails"), hidden: [] },
      projectList: { order: defaultZoneOrder("projectList"), hidden: [] },
      inboxPage: { order: defaultZoneOrder("inboxPage"), hidden: [] },
      inboxPanes: { order: defaultZoneOrder("inboxPanes"), hidden: [] },
      emailApproval: { order: defaultZoneOrder("emailApproval"), hidden: [] },
      applicationGrant: { order: defaultZoneOrder("applicationGrant"), hidden: [] },
      appAccess: { order: defaultZoneOrder("appAccess"), hidden: [] },
      planFigures: { order: defaultZoneOrder("planFigures"), hidden: [] },
      botLimits: { order: defaultZoneOrder("botLimits"), hidden: [] },
      accountEmail: { order: defaultZoneOrder("accountEmail"), hidden: [] },
      permissionRow: { order: defaultZoneOrder("permissionRow"), hidden: [] },
      appConnections: { order: defaultZoneOrder("appConnections"), hidden: [] },
      drawing: { order: defaultZoneOrder("drawing"), hidden: [] },
      achievementJournal: { order: defaultZoneOrder("achievementJournal"), hidden: [] },
      achievementFilters: { order: defaultZoneOrder("achievementFilters"), hidden: [] },
      achievementCategories: { order: defaultZoneOrder("achievementCategories"), hidden: [] },
      usageBreakdown: { order: defaultZoneOrder("usageBreakdown"), hidden: [] },
      backupOptions: { order: defaultZoneOrder("backupOptions"), hidden: [] },
      reviewChoices: { order: defaultZoneOrder("reviewChoices"), hidden: [] },
      tableTools: { order: defaultZoneOrder("tableTools"), hidden: [] },
      codeTools: { order: defaultZoneOrder("codeTools"), hidden: [] },
      widgetTools: { order: defaultZoneOrder("widgetTools"), hidden: [] },
      messageActions: { order: defaultZoneOrder("messageActions"), hidden: [] },
      messageExtras: { order: defaultZoneOrder("messageExtras"), hidden: [] },
      videoTools: { order: defaultZoneOrder("videoTools"), hidden: [] },
      keptParts: { order: defaultZoneOrder("keptParts"), hidden: [] },
      keptTools: { order: defaultZoneOrder("keptTools"), hidden: [] },
      keptBulk: { order: defaultZoneOrder("keptBulk"), hidden: [] },
      keptRow: { order: defaultZoneOrder("keptRow"), hidden: [] },
      pdfTools: { order: defaultZoneOrder("pdfTools"), hidden: [] },
      diagramTools: { order: defaultZoneOrder("diagramTools"), hidden: [] },
      places: {
        order: defaultZoneOrder("places"),
        hidden: [],
      },
    },
  });
}

function isUsagePlacement(value: unknown): value is UsagePlacement {
  return typeof value === "string" && (USAGE_PLACEMENTS as readonly string[]).includes(value);
}

function normalizeComposerOrder(raw: unknown): string[] {
  const seen = new Set<string>();
  const order: string[] = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry !== "string") continue;
      if (!(COMPOSER_BAR_COMPONENT_IDS as readonly string[]).includes(entry)) continue;
      if (seen.has(entry)) continue;
      seen.add(entry);
      order.push(entry);
    }
  }
  for (const id of COMPOSER_BAR_COMPONENT_IDS) {
    if (!seen.has(id)) order.push(id);
  }
  return order;
}

/** The saved split less the entries left of it that the bar no longer has
 * (its Stop, D-20261204-015): they leave their side without moving the
 * other buttons across the field. */
function leftWithoutDropped(rawOrder: unknown, savedLeft: number, kept: readonly string[] = COMPOSER_BAR_KNOWN_IDS): number {
  if (!Array.isArray(rawOrder)) return savedLeft;
  const dropped = rawOrder.slice(0, Math.max(0, savedLeft))
    .filter((entry) => typeof entry === "string" && !kept.includes(entry)).length;
  return savedLeft - dropped;
}

function normalizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string" || !entry || seen.has(entry)) continue;
    seen.add(entry);
    out.push(entry);
  }
  return out;
}

/** The split of the message bar, counted on the saved order, kept on the same
 * button once the buttons a saved layout lacked are back at their default
 * place: the saved left side stays the left side, and a button put back right
 * after its last item sits on the right. */
function composerLeftAfterFill(saved: readonly string[], filled: readonly string[], leftRaw: number): number {
  if (!saved.length) return Math.max(0, Math.min(filled.length, leftRaw));
  const left = Math.max(0, Math.min(saved.length, leftRaw));
  if (left === 0) return 0;
  return filled.indexOf(saved[left - 1]!) + 1;
}

// Only this shipped default had both Projects and Unread. The six earlier
// ones get Unread in its new place through fillMissingAtDefault (#11758).
const previousSidebar = [
  "collapse", "search", "new", "pinnedTiles", "projects", "placesPinned", "unreadFilter",
  "dots-work", "dots-work-date", "dots-roster", "library", "builtin:general",
  "builtin:integrated", "accountUsage", "placesInbox",
];

function normalizeZone(zoneId: ZoneId, raw: unknown, fallback: ZoneLayout): ZoneLayout {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...fallback, order: [...fallback.order], hidden: [...fallback.hidden] };
  const fields = raw as Record<string, unknown>;
  const record = {
    ...fields, order: localIds(zoneId, fields.order), hidden: localIds(zoneId, fields.hidden),
    left: fields.left, usagePlacement: fields.usagePlacement,
  };
  let order = normalizeStringList(record.order);
  let hidden = normalizeStringList(record.hidden);
  if (zoneId === "composerBar") {
    // Hidden composer items stay out of order; fill missing visibles at default place.
    const hiddenSet = new Set(hidden.filter((id) => (COMPOSER_BAR_KNOWN_IDS as readonly string[]).includes(id)));
    hidden = [...hiddenSet];
    const seen = new Set<string>();
    const fromRaw: string[] = [];
    if (Array.isArray(record.order)) {
      for (const entry of record.order) {
        if (typeof entry !== "string") continue;
        if (!(COMPOSER_BAR_KNOWN_IDS as readonly string[]).includes(entry)) continue;
        if (hiddenSet.has(entry) || seen.has(entry)) continue;
        seen.add(entry);
        fromRaw.push(entry);
      }
    }
    const leftRaw = leftWithoutDropped(record.order, typeof record.left === "number" && Number.isFinite(record.left)
      ? Math.trunc(record.left)
      : (fallback.left ?? 1));
    order = fillMissingAtDefault(fromRaw, hidden, COMPOSER_BAR_COMPONENT_IDS);
    const left = composerLeftAfterFill(fromRaw, order, leftRaw);
    const usagePlacement = isUsagePlacement(record.usagePlacement)
      ? record.usagePlacement
      : (fallback.usagePlacement ?? "inBar");
    return { ...record, order, hidden, left, usagePlacement };
  }
  if (zoneId === "sidebar") {
    // the names on Claude's rows were hidden here; the Recents menu holds that choice, off by default (#10941)
    order = order.filter((id) => id !== "threadOwner");
    hidden = hidden.filter((id) => id !== "threadOwner");
  }
  if (order.length === 0 && hidden.length === 0) {
    order = [...fallback.order];
  }
  // Drop ids that appear in both lists (hidden wins); fill missing known defaults at default place.
  const hiddenSet = new Set(hidden);
  order = fillMissingAtDefault(
    order.filter((id) => !hiddenSet.has(id)),
    hidden,
    fallback.order,
  );
  return { ...raw, order, hidden, ...(zoneId === "sidebar" ? { sidebarOrderV2: true } : {}) };
}

/** Parse stored JSON. Missing or broken values become the default. */
export function parseUiLayout(raw: string | null | undefined): LoadedLayout {
  return decodeLayout(raw);
}

function decodeLayout(raw: string | null | undefined, migrated?: (value: string) => void): LoadedLayout {
  const fallback = defaultUiLayout();
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fallback;
    const record = parsed as { version?: unknown; zones?: unknown };
    if (record.version !== 1 || !record.zones || typeof record.zones !== "object" || Array.isArray(record.zones)) {
      return fallback;
    }
    const zonesRaw = record.zones as Record<string, unknown>;
    const sidebar = zonesRaw.sidebar as Partial<ZoneLayout> | undefined;
    if (sidebar && !sidebar.sidebarOrderV2 && Array.isArray(sidebar.hidden) && !sidebar.hidden.length
      && Array.isArray(sidebar.order) && sidebar.order.length === previousSidebar.length
      && sidebar.order.every((id, index) => id === previousSidebar[index])) {
      zonesRaw.sidebar = { ...sidebar, ...fallback.zones.sidebar };
      migrated?.(JSON.stringify(parsed));
    }
    const zones = { ...zonesRaw } as UiLayoutV1["zones"];
    for (const zoneId of ZONE_IDS) {
      zones[zoneId] = normalizeZone(zoneId, zonesRaw[zoneId], fallback.zones[zoneId]);
    }
    const layout = { ...parsed, version: 1 as const, zones } as UiLayoutV1;
    const bar = layout.pageBar;
    if (typeof bar?.person === "string") {
      const order = normalizeStringList(bar.order);
      const shown = normalizeStringList(bar.shown).filter((id) => order.includes(id));
      layout.pageBar = { ...bar, order, shown };
    } else if (bar !== null) {
      delete layout.pageBar;
    }
    return withElementIds(layout);
  } catch {
    return fallback;
  }
}

export function serializeUiLayout(layout: UiLayoutV1): string {
  const normalized = parseUiLayout(JSON.stringify(layout));
  return JSON.stringify(normalized);
}

function storage(): Storage | undefined {
  try { return globalThis.localStorage; } catch { return undefined; }
}

function readLegacyComposer(): { order: string[]; left: number } | null {
  let raw: string | null = null;
  try { raw = storage()?.getItem(COMPOSER_BAR_LAYOUT_LEGACY_KEY) ?? null; } catch { raw = null; }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as { order?: unknown; left?: unknown };
    const order = normalizeComposerOrder(record.order);
    const leftRaw = leftWithoutDropped(record.order, typeof record.left === "number" && Number.isFinite(record.left) ? Math.trunc(record.left) : 1, COMPOSER_BAR_COMPONENT_IDS);
    return { order, left: Math.max(0, Math.min(order.length, leftRaw)) };
  } catch {
    return null;
  }
}

function readLegacyUsagePlacement(): UsagePlacement | null {
  let raw: string | null = null;
  try { raw = storage()?.getItem(USAGE_PILL_PLACEMENT_LEGACY_KEY) ?? null; } catch { raw = null; }
  return isUsagePlacement(raw) ? raw : null;
}

/** Build uiLayout from legacy keys when uiLayout is missing. */
export function migrateFromLegacy(): LoadedLayout {
  const base = defaultUiLayout();
  const composer = readLegacyComposer();
  const placement = readLegacyUsagePlacement();
  if (composer) {
    base.zones.composerBar.order = composer.order;
    base.zones.composerBar.left = composer.left;
  }
  if (placement) {
    base.zones.composerBar.usagePlacement = placement;
  }
  return base;
}

function mirrorLegacy(layout: UiLayoutV1): void {
  const zone = layout.zones.composerBar;
  const order = normalizeComposerOrder(zone.order.concat(zone.hidden.filter((id) =>
    (COMPOSER_BAR_COMPONENT_IDS as readonly string[]).includes(id))));
  // Legacy order stores every item (including ones hidden in uiLayout) so old
  // readers still see a full list; hide is a uiLayout-only concern.
  const fullOrder = normalizeComposerOrder([...zone.order, ...zone.hidden]);
  const left = Math.max(0, Math.min(fullOrder.length, leftWithoutDropped(zone.order, zone.left ?? 1, COMPOSER_BAR_COMPONENT_IDS)));
  const composerRaw = JSON.stringify({ order: fullOrder.length ? fullOrder : order, left });
  const placement = zone.usagePlacement ?? "inBar";
  try {
    const local = storage();
    local?.setItem(COMPOSER_BAR_LAYOUT_LEGACY_KEY, composerRaw);
    local?.setItem(USAGE_PILL_PLACEMENT_LEGACY_KEY, placement);
  } catch {
    // session still holds the visible choice through uiLayout
  }
}

// ── store ───────────────────────────────────────────────────────────────

let session: LoadedLayout | null = null;
let cachedRaw: string | null | undefined;
let cachedValue: LoadedLayout = defaultUiLayout();
let migratedThisSession = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function ensureMigrated(raw: string | null): LoadedLayout {
  if (raw) return parseUiLayout(raw);
  if (migratedThisSession && session) return session;
  const migrated = migrateFromLegacy();
  migratedThisSession = true;
  // Persist uiLayout and keep legacy mirrors aligned.
  const serialized = serializeUiLayout(migrated);
  try {
    storage()?.setItem(UI_LAYOUT_KEY, serialized);
  } catch { /* session holds it */ }
  mirrorLegacy(migrated);
  cachedRaw = serialized;
  cachedValue = migrated;
  return migrated;
}

function read(): LoadedLayout {
  if (session) return session;
  let raw: string | null = null;
  try { raw = storage()?.getItem(UI_LAYOUT_KEY) ?? null; } catch { raw = null; }
  if (raw === cachedRaw && cachedRaw !== undefined) return cachedValue;
  if (!raw) {
    const migrated = ensureMigrated(null);
    return migrated;
  }
  cachedRaw = raw;
  cachedValue = decodeLayout(raw, upgraded => {
    try {
      storage()?.setItem(UI_LAYOUT_KEY, upgraded);
      cachedRaw = upgraded;
    } catch { /* The normalized order still applies in this window. */ }
  });
  return cachedValue;
}

function onStorage(event: StorageEvent): void {
  if (
    event.key !== UI_LAYOUT_KEY
    && event.key !== COMPOSER_BAR_LAYOUT_LEGACY_KEY
    && event.key !== USAGE_PILL_PLACEMENT_LEGACY_KEY
    && event.key !== null
  ) return;
  if (event.storageArea && event.storageArea !== storage()) return;
  session = null;
  cachedRaw = undefined;
  migratedThisSession = false;
  emit();
}

export function getUiLayout(): LoadedLayout {
  return read();
}

export function setUiLayout(next: UiLayoutV1): void {
  // A draft may predate a field added by another window or device.
  const current = read();
  const normalized = parseUiLayout(mergeUiLayout(JSON.stringify(current), JSON.stringify(markContext(next, current))));
  session = normalized;
  const raw = JSON.stringify(normalized);
  try {
    const local = storage();
    local?.setItem(UI_LAYOUT_KEY, raw);
    if (local?.getItem(UI_LAYOUT_KEY) === raw) session = null;
  } catch {
    // session still holds the visible choice
  }
  mirrorLegacy(normalized);
  cachedRaw = raw;
  cachedValue = normalized;
  emit();
}

/** Reset the fields this client owns. A missing bar on the wire means
 * "unchanged" to clients that also accept writes from older phones. */
export function resetLayoutDraft(layout: UiLayoutV1): UiLayoutV1 {
  const defaults = defaultUiLayout();
  const zones = { ...layout.zones };
  for (const id of ZONE_IDS) zones[id] = { ...zones[id], ...defaults.zones[id] };
  // the reset says the context's place goes on purpose, from a copy that
  // predates it as well (#10518 C)
  zones.composerBar = { ...zones.composerBar, ringPins: null, contextKept: null };
  return { ...layout, zones, pageBar: null };
}

export function resetUiLayoutToDefaults(): UiLayoutV1 {
  const next = resetLayoutDraft(getUiLayout());
  setUiLayout(next);
  return next;
}

export function subscribeUiLayout(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

export function useUiLayout(): UiLayoutV1 {
  return useSyncExternalStore(subscribeUiLayout, getUiLayout, defaultUiLayout);
}

/** Test helper: drop session and storage so the next read migrates fresh. */
export function resetUiLayoutStoreForTests(): void {
  session = null;
  cachedRaw = undefined;
  cachedValue = defaultUiLayout();
  migratedThisSession = false;
  try {
    const local = storage();
    local?.removeItem(UI_LAYOUT_KEY);
    local?.removeItem(COMPOSER_BAR_LAYOUT_LEGACY_KEY);
    local?.removeItem(USAGE_PILL_PLACEMENT_LEGACY_KEY);
  } catch { /* */ }
  emit();
}

export function usagePlacementFromUi(layout: UiLayoutV1): UsagePlacement {
  return layout.zones.composerBar.usagePlacement ?? "inBar";
}
