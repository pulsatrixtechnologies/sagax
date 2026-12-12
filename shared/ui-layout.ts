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

export function mergeUiLayout(stored: string | undefined | null, incoming: string, person?: string): string {
  const previous = read(stored);
  const update = read(incoming);
  if (!update) return previous && stored ? stored : incoming;
  const zones = { ...previous?.zones, ...update.zones };
  for (const [id, zone] of Object.entries(update.zones)) {
    const old = previous?.zones[id];
    if (fields(old) && fields(zone)) zones[id] = { ...old, ...zone };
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
