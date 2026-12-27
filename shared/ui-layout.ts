// Older clients send version and zones only. Omission leaves a field alone,
// arrays replace the previous list, and pageBar: null is an explicit reset.
export const UI_LAYOUT_KEY = "sagax.uiLayout.v1";

type Fields = Record<string, unknown>;

function fields(value: unknown): value is Fields {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function read(raw: string | undefined | null): (Fields & { zones: Fields }) | undefined {
  try {
    const value: unknown = raw && JSON.parse(raw);
    if (fields(value) && value.version === 1 && fields(value.zones)) return { ...value, zones: value.zones };
  } catch { /* Ignore damaged layouts. */ }
  return undefined;
}

const ids = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const count = (value: unknown): number => (typeof value === "number" ? value : 0);
const knowsContext = (bar: Fields) => ids(bar.order).includes("context") || ids(bar.hidden).includes("context");

/** The message bar as this app writes it (#10385): `contextKept` says the bar
 * it writes holds the context's place or its hiding, or that it removed it on
 * purpose (`previous`: the bar it replaces). An app from before the context
 * had a place drops it from both lists as it saves, and keeps the fields it
 * does not know: `keepContext` then puts it back. */
export function markContext<T>(layout: T, previous: unknown): T {
  const next = layout as Fields & { zones: Fields };
  const bar = next.zones.composerBar;
  if (!fields(bar)) return layout;
  const was = fields(previous) && fields(previous.zones) ? previous.zones.composerBar : undefined;
  const marked = bar.contextKept !== undefined || (fields(was) && was.contextKept !== undefined);
  if (!knowsContext(bar) && !marked) return layout;
  return { ...next, zones: { ...next.zones, composerBar: { ...bar, contextKept: knowsContext(bar) || null } } } as T;
}

/** `bar`, merged over `old`, with the context back where `old` had it when the
 * write dropped it without saying so: on its side of the field, after the same
 * button. */
function keepContext(old: Fields, bar: Fields): Fields {
  if (bar.contextKept !== true || knowsContext(bar)) return bar;
  if (ids(old.hidden).includes("context")) return { ...bar, hidden: [...ids(bar.hidden), "context"] };
  const was = ids(old.order);
  const at = was.indexOf("context");
  if (at < 0) return bar;
  const order = [...ids(bar.order)];
  const left = count(bar.left);
  const onLeft = at < count(old.left);
  const before = was.slice(0, at).reverse().find((id) => order.includes(id));
  const after = before === undefined ? 0 : order.indexOf(before) + 1;
  order.splice(Math.min(onLeft ? left : order.length, Math.max(onLeft ? 0 : left, after)), 0, "context");
  return { ...bar, order, left: onLeft ? left + 1 : left };
}

export function mergeUiLayout(stored: string | undefined | null, incoming: string, person?: string): string {
  const previous = read(stored);
  const update = read(incoming);
  if (!update) return previous && stored ? stored : incoming;
  const zones = { ...previous?.zones, ...update.zones };
  for (const [id, zone] of Object.entries(update.zones)) {
    const old = previous?.zones[id];
    if (!fields(old) || !fields(zone)) continue;
    zones[id] = id === "composerBar" ? keepContext(old, { ...old, ...zone }) : { ...old, ...zone };
  }
  const result: Fields = { ...previous, ...update, zones };
  const oldBar = previous?.pageBar;
  const bar = update.pageBar;
  if (fields(oldBar) && fields(bar) && oldBar.person === bar.person) {
    result.pageBar = { ...oldBar, ...bar };
  }
  // A shared browser may offer the previous viewer's layout on first sync.
  if (person && fields(result.pageBar) && result.pageBar.person !== person) {
    if (fields(oldBar) && oldBar.person === person) result.pageBar = oldBar;
    else delete result.pageBar;
  }
  return JSON.stringify(result);
}
