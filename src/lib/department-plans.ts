// Department plans on a solo device (#11180). Sub-departments, order and
// folded state live on each device there, so each one applies the plans itself.
import type { AppliedDepartmentPlan, DepartmentLayoutReport } from "../../shared/team-setup";
import {
  loadCollapsedSections, loadSectionOrder, onSectionOrderSaved, saveCollapsedSections, saveSectionOrder,
  SIDEBAR_COLLAPSED_SECTIONS_KEY, SIDEBAR_SECTION_ORDER_KEY,
} from "./sidebar-preferences";
import {
  mapSectionKeys, projectSectionTree, readSectionParents, subscribeSectionParents, undoCollapsed, writeSectionParents,
  type SectionParents,
} from "./section-tree";

interface Layout { order: string[]; tree: SectionParents; collapsed: string[] }

/** The last plan this device applied. */
interface Marker {
  at: number;
  /** Names this device to the server, for this plan only. */
  device?: string;
  /** The layout an undo restores. */
  before?: Layout;
  /** What the plan left here, as `fingerprint` reads it. */
  after?: string;
  /** What the server last heard. */
  reported?: boolean;
}

const DEPARTMENT_PLAN_KEY = "sagax.departmentOrderUndo.v1";

function readMarker(): Marker | null {
  try {
    const value = JSON.parse(localStorage.getItem(DEPARTMENT_PLAN_KEY) ?? "null") as Marker | null;
    return typeof value?.at === "number" ? value : null;
  } catch {
    return null;
  }
}

function writeMarker(marker: Marker): void {
  try { localStorage.setItem(DEPARTMENT_PLAN_KEY, JSON.stringify(marker)); } catch { /* Storage is optional. */ }
}

const readLayout = (): Layout => ({ order: loadSectionOrder(), tree: readSectionParents(), collapsed: loadCollapsedSections() });

/** Order and nesting only: folding a department is not a change (see
 * `revision` in server/team/department-plan.ts, which leaves it out too). */
const fingerprint = ({ order, tree }: Layout) => JSON.stringify([order, Object.entries(tree.parents).sort(([a], [b]) => a < b ? -1 : 1)]);

/** Compared with this device's own layout once its missed plans are applied. */
const editedSince = (marker: Marker | null) => marker?.after !== undefined && marker.after !== fingerprint(readLayout());

function writeLayout({ order, tree, collapsed }: Layout): void {
  writeSectionParents(tree);
  saveCollapsedSections(collapsed);
  saveSectionOrder(order);
  window.dispatchEvent(new StorageEvent("storage", { key: SIDEBAR_COLLAPSED_SECTIONS_KEY, newValue: JSON.stringify(collapsed) }));
  window.dispatchEvent(new StorageEvent("storage", { key: SIDEBAR_SECTION_ORDER_KEY, newValue: JSON.stringify(order) }));
}

/** Put the departments in this order; the sidebar's other sections stay in place. */
function withDepartments(order: string[], sections: readonly string[]): string[] {
  const keys = sections.map(name => "section:" + name);
  return order.flatMap(key => key.startsWith("section:") ? keys.splice(0, 1) : [key]).concat(keys);
}

/** Apply, in order, the plans this device has not applied yet: the live one,
 * or those it missed while closed. */
export function applyDepartmentPlans(plans: readonly AppliedDepartmentPlan[] = []): void {
  const oldest = plans[0];
  if (oldest?.previous !== undefined && oldest.previous > (readMarker()?.at ?? 0)) adoptDepartments(plans.at(-1)!);
  else for (const applied of plans) applyDepartmentPlan(applied);
}

/** The server no longer holds every plan this device missed. Part of them
 * would leave old names behind: take the departments as they are now, and
 * keep only the links and folds whose departments still exist. */
function adoptDepartments({ at, sections }: AppliedDepartmentPlan): void {
  const { order, tree, collapsed } = readLayout();
  const names = new Set(sections);
  const exists = (key: string) => !key.startsWith("section:") || names.has(key.slice(8));
  const marker: Marker = { at, device: crypto.randomUUID() };
  writeMarker(marker);
  writeLayout({
    order: order.length ? withDepartments(order, sections) : order,
    tree: { parents: Object.fromEntries(Object.entries(tree.parents).filter(([child, parent]) => names.has(child) && names.has(parent))) },
    collapsed: collapsed.filter(exists),
  });
  writeMarker({ ...marker, after: fingerprint(readLayout()) });
}

function applyDepartmentPlan({ at, plan, sections }: AppliedDepartmentPlan): void {
  const marker = readMarker();
  if (marker && marker.at >= at) return;
  const current = readLayout();
  const edited = editedSince(marker);
  const mapped = mapSectionKeys(current.order, plan);
  const next: Layout = {
    // The server refuses an undo once a device said it was edited. One that
    // could not say so in time keeps its own order and nesting, renamed.
    order: plan.undoDepartments && edited ? mapped : plan.sectionOrder.length ? withDepartments(mapped, sections) : mapped,
    tree: projectSectionTree(current.tree, plan),
    collapsed: plan.undoDepartments ? undoCollapsed(current.collapsed, marker?.before?.collapsed, plan) : mapSectionKeys(current.collapsed, plan),
  };
  if (plan.undoDepartments && marker?.before && !edited) Object.assign(next, { order: marker.before.order, tree: marker.before.tree });
  // First the marker: another window of this device must not apply it again.
  const applied: Marker = plan.undoDepartments ? { at } : { at, device: crypto.randomUUID(), before: current };
  writeMarker(applied);
  writeLayout(next);
  if (!plan.undoDepartments) writeMarker({ ...applied, after: fingerprint(readLayout()) });
}

/** Tell the server when this device's departments are changed by hand after a
 * plan, or put back, so that an undo is refused as on an organization server. */
export function watchDepartmentLayout(send: (report: DepartmentLayoutReport) => Promise<unknown>): () => void {
  let queue = Promise.resolve();
  const check = async () => {
    const marker = readMarker();
    const edited = editedSince(marker);
    if (!marker?.device || edited === Boolean(marker.reported)) return;
    await send({ at: marker.at, device: marker.device, edited });
    const latest = readMarker();
    if (latest?.at === marker.at) writeMarker({ ...latest, reported: edited });
  };
  // Unreachable: the next change, or the next start, says it again.
  const changed = () => { queue = queue.then(check).catch(() => {}); };
  const stops = [subscribeSectionParents(changed), onSectionOrderSaved(changed)];
  changed();
  return () => { for (const stop of stops) stop(); };
}
