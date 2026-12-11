// An open page shows its new version and its new data at once
// (M-20261210-015, D-20261210-026): one frame of the app's live stream
// (/api/events), never a second channel and never a timer. Ids and numbers
// only: a client reads what changed with its own rights.
//
//   { kind: "page.changed", pageId, change: "version", version, published }
//     the page got a new version (a bot's revision, the person's own edit)
//     or a version was published; `published` is true when `version` is now
//     the one its readers get. The page's person and editors hear every one;
//     a reader hears the published ones only (server/pages/page-changed-audience.ts).
//   { kind: "page.changed", pageId, change: "data", sources?, connectors?, audience? }
//     what the page reads was read again on the server (its data schedule,
//     or a page that refreshes itself): the open page reads it again, as it
//     would on its own. `audience` is the person whose data it was.
//
// Every refresher raises the data change through `pageDataChanged`, the
// version change through the page store's `onVersion`.

export const PAGE_CHANGED_FRAME = "page.changed";

export type PageChange = "version" | "data";

export interface PageChangedFrame {
  kind: typeof PAGE_CHANGED_FRAME;
  pageId: string;
  change: PageChange;
  /** version: the version that changed (the new one, or the one published). */
  version?: number;
  /** version: it is now the version the page's readers get. */
  published?: boolean;
  /** data: the declared data sources read again; absent: every one it reads. */
  sources?: string[];
  /** data: the connectors whose reads ran again (#6378). */
  connectors?: string[];
  /** data: the person whose data was read again; their streams only. */
  audience?: string;
}

const PAGE_ID = /^[\w-]{1,80}$/;
const NAME_MAX = 200;
const NAMES_MAX = 50;

/** A new version of a page, or a publish. Pure. */
export function pageVersionChanged(pageId: string, version: number, published: boolean): PageChangedFrame {
  return { kind: PAGE_CHANGED_FRAME, pageId, change: "version", version, published };
}

/** What a page reads was read again for `audience`. Pure. */
export function pageDataChanged(pageId: string, input: { audience?: string; sources?: readonly string[]; connectors?: readonly string[] } = {}): PageChangedFrame {
  return {
    kind: PAGE_CHANGED_FRAME,
    pageId,
    change: "data",
    ...(input.sources ? { sources: [...input.sources] } : {}),
    ...(input.connectors ? { connectors: [...input.connectors] } : {}),
    ...(input.audience ? { audience: input.audience } : {}),
  };
}

function names(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter((name): name is string => typeof name === "string" && name.length > 0 && name.length <= NAME_MAX && ![...name].some((char) => char.charCodeAt(0) < 32))
    .slice(0, NAMES_MAX);
}

/** A page.changed frame as a client reads it, checked; null for anything
 * else. Pure. */
export function parsePageChanged(value: unknown): PageChangedFrame | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const frame = value as Record<string, unknown>;
  if (frame.kind !== PAGE_CHANGED_FRAME || typeof frame.pageId !== "string" || !PAGE_ID.test(frame.pageId)) return null;
  if (frame.change === "version") {
    const version = frame.version;
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) return null;
    return pageVersionChanged(frame.pageId, version, frame.published === true);
  }
  if (frame.change !== "data") return null;
  const sources = names(frame.sources);
  const connectors = names(frame.connectors);
  return pageDataChanged(frame.pageId, {
    ...(sources ? { sources } : {}),
    ...(connectors ? { connectors } : {}),
    ...(typeof frame.audience === "string" && frame.audience ? { audience: frame.audience } : {}),
  });
}

/** The message the app's own preview posts while the person has typed in
 * the page and not saved it (server/pages/published-pages-render.ts,
 * keepScrollSource): a new version then waits for their click. Only a flag. */
export const PAGE_TYPING_MESSAGE = "sagax-page-typing";

/** The flag a preview frame posted, or null. Pure. A page's own script can
 * post the same message: it only ever holds a redraw for the person's click. */
export function parseTypingMessage(data: unknown): boolean | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  return record.type === PAGE_TYPING_MESSAGE && record.v === 1 && typeof record.typing === "boolean" ? record.typing : null;
}
