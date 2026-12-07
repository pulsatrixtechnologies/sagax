// A page's declared data on an interval (#6378): the server re-reads the
// data sources the published version declares, whether or not that page is
// open, and the reads of the person's own connectors it declares
// (connector.call, ConnectWise among them) while that person has the page
// open, as the person who owns that schedule. The person's page list shows
// when it last ran and the last error; the schedule and its record are the
// page's own fields (dataRefresh), kept with the page index.
//
// The same bounds as every other read, the person's own: the organization's
// Deny and Ask first for the action `page_data`, in the person's context;
// their own recorded answer (Allow once holds for a while, Always allow
// stays; Ask first with no answer opens no card, the read waits); the read
// is the very source.read the person's open page runs, with the person's own
// auth: their own teams, their own bots, their own GitHub. A connector read
// is the call that page last made for that declared tool, run again through
// the page's own connector path (runPageConnectorCall): the same verdict,
// Ask first and journal; with nobody there it opens no card and waits, and
// a write is never run (a change needs the reader's click). Nothing else
// runs unattended: no model turn, no tool beyond a declared source or a
// declared connector read.
//
// Sober by design, like the artifacts' refresher: two at once, 30 seconds
// each, and a page whose schedule is not due does nothing. The last error
// carries no secret: secret-shaped text is masked and the line is cut. It
// is shown to the person only.
//
// Storage: the page record (published-pages.json). A page with no schedule
// stores nothing; a deleted page takes its record with it. The connector
// reads to run again are kept in memory only, one per declared tool: the
// page's person makes them again when they next open the page. A connector
// read's answer is not kept: it runs only while that person has the page
// open (their open page reads it again), never for a page nobody has open.
import type { PageDataSchedule } from "../../shared/page-capabilities.ts";
import { redactSecretsInText } from "../redact.ts";

/** Seconds between two refreshes of a page: the artifacts' bounds
 * (ARTIFACT_LIMITS.minInterval, maxInterval). */
export const PAGE_DATA_REFRESH_MIN_SECONDS = 30;
export const PAGE_DATA_REFRESH_MAX_SECONDS = 86_400;
/** The interval a person's switch turns on when they do not name one. */
export const PAGE_DATA_REFRESH_DEFAULT_SECONDS = 600;
/** How long one read may take before it is refused as unavailable. */
export const PAGE_DATA_REFRESH_TIMEOUT_MS = 30_000;

export interface PageDataRefreshRecord {
  /** Whether the person set a schedule. */
  enabled: boolean;
  /** Seconds between two refreshes. */
  intervalSeconds: number;
  /** When the declared data last refreshed, or 0 before the first run. */
  at: number;
  /** The person's last data read needs their answer (an Ask first with no
   * answer yet): the schedule stays, nothing more is read until they answer. */
  waiting: boolean;
  /** The last error, masked and cut; "" when the last run went well. */
  error: string;
}

/** A read of the person's own connector that their page made (#6378): run
 * again on the interval and by Refresh now. `by` is how the page knew that
 * person when they made it (their Ask first answers are keyed by it). */
export interface PageConnectorRead {
  connector: string;
  tool: string;
  arguments: Record<string, unknown>;
  by: string;
}

/** What the schedule needs of one page. */
export interface PageDataRefreshTarget {
  id: string;
  /** The stored schedule, if any. */
  dataRefresh?: PageDataRefreshRecord | null;
  /** The person who owns the schedule: their handle on this page, which is
   * also how their Ask first answers are keyed. "" for a one-person
   * server's owner (their answers are keyed "owner"). */
  person: string;
  /** The version whose declaration decides what is read. */
  version: number;
  /** The page's bot, for the `bot` source. */
  botId: string;
  /** Whether the published version is readable: published, not expired,
   * its person still active. */
  active: boolean;
  /** The data sources that version declares, by name. */
  declared: readonly string[];
  /** The connector tools that version declares (caps.connectors). */
  connectors?: Readonly<Record<string, readonly string[]>>;
  /** The person who owns the schedule, as a server-side auth. Null: no
   * one to read as (a one-person server with no operator session). */
  auth: unknown;
}

export interface PageDataRefreshDeps {
  /** Every page with its schedule, as the refresher reads it. */
  targets(): Iterable<PageDataRefreshTarget>;
  /** The person's new schedule, kept on the page record. */
  save(pageId: string, record: PageDataRefreshRecord): void;
  /** The organization's Deny and Ask first for `page_data`, the person's context. */
  orgRule(auth: unknown, name: string): "none" | "ask" | "deny";
  /** The person's recorded answer for this read (their Allow once, or
   * Always allow). */
  allowed(ask: { person: string; pageId: string; version: number; source: string }): boolean;
  /** One declared read, as the person's open page runs it. */
  read(auth: unknown, input: { name: string; pageId: string; botId: string }): Promise<unknown>;
  /** One connector read, through the page's own connector path, with no
   * card: "waiting" when it needs the person's answer. Throws on a refusal
   * (`code: "denied"` for a rule's Deny, with `reason: "person_rule"` when
   * the rule is the person's own) or a failed call. */
  readConnector?(target: PageDataRefreshTarget, read: PageConnectorRead): Promise<"ok" | "waiting">;
  /** Whether this person has the page open now (page-live). A connector
   * read's answer is kept nowhere: it is read again by that person's open
   * page only, so with no page of theirs open it is not run. */
  isOpen?(pageId: string, person: string): boolean;
  /** A run ended. `via`: what started it, the interval or the person's
   * Refresh now. The person sets the schedule on the page itself
   * (PATCH /api/pages/:id, setPageDataRefresh). */
  onChange?(change: { kind: "run"; pageId: string; at: number; via: "interval" | "now" }): void;
  now?(): number;
  log?(line: string): void;
  /** How long a read may take. */
  timeoutMs?: number;
}

export interface PageDataRefresh {
  /** The page's person asks for a read now, outside the interval (their
   * click in the page): the declared sources and connector reads run as
   * them, and the run is recorded like a scheduled one. The organization's
   * rules and their own answers apply the same way. A page that is not
   * readable (unpublished, expired, its person gone) is refused with
   * `code: "not_found"`; a run already going is waited for, never doubled. */
  refreshNow(pageId: string): Promise<PageDataRefreshRecord>;
  /** A connector read the page's person just made (its route): the one the
   * schedule runs again for that tool. */
  noteConnectorRead(pageId: string, read: PageConnectorRead): void;
  /** One pass of the scheduler (the timer calls it; tests too). */
  tick(): Promise<void>;
  start(): void;
  stop(): void;
}

const ERROR_CHARS = 200;
const MAX_CONCURRENT = 2;
const TICK_MS = 5_000;

const off = (): PageDataRefreshRecord => ({ enabled: false, intervalSeconds: PAGE_DATA_REFRESH_DEFAULT_SECONDS, at: 0, waiting: false, error: "" });

/** A stored schedule, checked; an unusable number reads as the default and
 * anything unusable as never set (null). Pure. */
export function pageDataRefreshRecord(value: unknown): PageDataRefreshRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Partial<PageDataRefreshRecord>;
  const seconds = typeof record.intervalSeconds === "number" && Number.isSafeInteger(record.intervalSeconds)
    && record.intervalSeconds >= PAGE_DATA_REFRESH_MIN_SECONDS && record.intervalSeconds <= PAGE_DATA_REFRESH_MAX_SECONDS
    ? record.intervalSeconds : PAGE_DATA_REFRESH_DEFAULT_SECONDS;
  return {
    enabled: record.enabled === true,
    intervalSeconds: seconds,
    at: typeof record.at === "number" && Number.isSafeInteger(record.at) && record.at >= 0 ? record.at : 0,
    waiting: record.waiting === true,
    error: typeof record.error === "string" ? record.error.slice(0, ERROR_CHARS) : "",
  };
}

/** What the page's person is shown of their schedule (the page list, the
 * reader's bar): the stored one, or the default when never set; `at` null
 * before the first run. Pure. */
export function pageDataSchedule(stored: unknown): PageDataSchedule {
  const record = pageDataRefreshRecord(stored) ?? off();
  return { enabled: record.enabled, intervalSeconds: record.intervalSeconds, at: record.at > 0 ? record.at : null, waiting: record.waiting, error: record.error };
}

/** One short line of an error: secret-shaped text masked (the server's own
 * pass, which also scrubs the values this server holds), line breaks out,
 * cut to 200 characters. Pure. */
export function pageDataRefreshErrorText(text: string): string {
  const line = redactSecretsInText(String(text).replace(/[\r\n\t]+/g, " ")).replace(/\s+/g, " ").trim();
  return line.length > ERROR_CHARS ? `${line.slice(0, ERROR_CHARS - 1)}…` : line;
}

/** #6378: the person's `dataRefresh` field of PATCH /api/pages/:id, as
 * the route reads it: `{ intervalSeconds }` (a whole number of seconds,
 * bounded like an artifact's, PAGE_DATA_REFRESH_MIN_SECONDS to
 * PAGE_DATA_REFRESH_MAX_SECONDS) turns the schedule on, null turns it
 * off. Pure. */
export type PageDataRefreshChange = { intervalSeconds: number } | null;
export function parsePageDataRefresh(value: unknown): { ok: true; value: PageDataRefreshChange } | { ok: false; error: string } {
  const shape = `dataRefresh: { intervalSeconds } (a whole number from ${PAGE_DATA_REFRESH_MIN_SECONDS} to ${PAGE_DATA_REFRESH_MAX_SECONDS} seconds) or null.`;
  if (value === null) return { ok: true, value: null };
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: shape };
  const seconds = (value as { intervalSeconds?: unknown }).intervalSeconds;
  if (typeof seconds !== "number" || !Number.isSafeInteger(seconds) || seconds < PAGE_DATA_REFRESH_MIN_SECONDS || seconds > PAGE_DATA_REFRESH_MAX_SECONDS) return { ok: false, error: shape };
  return { ok: true, value: { intervalSeconds: seconds } };
}

/** The person's schedule on their page: the record the refresher keeps
 * (when it ran, the last error) stays; null turns the schedule off. Pure
 * of side effects beyond the page store's own write. */
export function setPageDataRefresh(pages: Pick<import("./published-pages.ts").PublishedPages, "dataRefresh" | "setDataRefresh">, page: { id: string }, change: PageDataRefreshChange): import("./published-pages.ts").PageRecord | import("./published-pages.ts").PageError {
  const record = pageDataRefreshRecord(pages.dataRefresh(page.id)) ?? off();
  return pages.setDataRefresh(page.id, change === null ? { ...record, enabled: false } : { ...record, enabled: true, intervalSeconds: change.intervalSeconds });
}

export function createPageDataRefresh(options: PageDataRefreshDeps): PageDataRefresh {
  const now = (): number => options.now ? options.now() : Date.now();
  const timeoutMs = options.timeoutMs ?? PAGE_DATA_REFRESH_TIMEOUT_MS;
  const running = new Map<string, Promise<void>>();
  let timer: ReturnType<typeof setInterval> | null = null;

  const targetOf = (pageId: string) => [...options.targets()].find((target) => target.id === pageId) ?? null;
  const recordOf = (pageId: string): PageDataRefreshRecord => pageDataRefreshRecord(targetOf(pageId)?.dataRefresh) ?? off();

  /** Whether a page is due: its schedule on, the page readable, and its
   * interval passed since the last run (or it never ran). */
  const due = (pageId: string): { target: PageDataRefreshTarget; record: PageDataRefreshRecord } | null => {
    if (running.has(pageId)) return null;
    const target = targetOf(pageId);
    if (!target?.active) return null;
    const record = pageDataRefreshRecord(target.dataRefresh);
    // Ask first with no answer yet: the read waits for the person, and
    // each interval tries their answer again (a new one is read then).
    if (!record?.enabled) return null;
    return now() - record.at >= record.intervalSeconds * 1000 ? { target, record } : null;
  };

  const connectorReads = new Map<string, Map<string, PageConnectorRead>>();
  /** The recorded reads of the tools this version still declares. */
  const connectorReadsOf = (target: PageDataRefreshTarget): PageConnectorRead[] =>
    [...(connectorReads.get(target.id)?.values() ?? [])].filter((read) => target.connectors?.[read.connector]?.includes(read.tool) === true);

  const runOne = async (target: PageDataRefreshTarget, record: PageDataRefreshRecord, via: "interval" | "now") => {
    const { id: pageId } = target;
    const names = target.declared;
    // a connector read runs only while the person who made it has the page
    // open: that page reads it again; with none open nobody would see it
    const reads = options.readConnector ? connectorReadsOf(target).filter((read) => options.isOpen?.(pageId, read.by) !== false) : [];
    let error = "";
    let waiting = false;
    // a Deny says whose rule it is: the person's own, or the organization's
    const refused = (cause: unknown) => (cause as { code?: unknown })?.code !== "denied"
      ? pageDataRefreshErrorText(cause instanceof Error ? cause.message : "This data could not be read now.")
      : (cause as { reason?: unknown }).reason === "person_rule" ? "Your own rule refuses this page's data read." : "Your organization refuses this page's data read.";
    if (!target.auth || (!names.length && !reads.length)) {
      // nothing declared, or nobody to read as: the schedule stays, idle
    } else {
      let ok = true;
      for (const name of names) {
        try {
          const rule = options.orgRule(target.auth, name);
          if (rule === "deny") throw Object.assign(new Error("Your organization refuses this page's data read."), { code: "denied" });
          if (rule === "ask" && !options.allowed({ person: target.person, pageId, version: target.version, source: name })) {
            // Ask first with no answer: no card is opened for a person who
            // is not there; the read waits for their answer.
            waiting = true;
            continue;
          }
          await withTimeout(options.read(target.auth, { name, pageId, botId: target.botId }), timeoutMs);
        } catch (cause) {
          ok = false;
          error = refused(cause);
          break;
        }
      }
      // the page's declared connector reads, the same way (ConnectWise among them)
      for (const read of ok ? reads : []) {
        try {
          if (await withTimeout(options.readConnector!(target, read), timeoutMs) === "waiting") waiting = true;
        } catch (cause) {
          ok = false;
          error = refused(cause);
          break;
        }
      }
      if (ok && !waiting) error = "";
    }
    const at = now();
    options.save(pageId, { ...record, at, waiting, error });
    options.onChange?.({ kind: "run", pageId, at, via });
  };

  /** One run of a page at a time, whoever starts it: the tick and Refresh
   * now share this. */
  const start = (target: PageDataRefreshTarget, record: PageDataRefreshRecord, via: "interval" | "now"): Promise<void> => {
    const work = runOne(target, record, via)
      .catch((cause: unknown) => options.log?.(`[pages] data refresh failed: ${cause instanceof Error ? cause.message : "error"}`))
      .finally(() => running.delete(target.id));
    running.set(target.id, work);
    return work;
  };

  const withTimeout = <T,>(work: Promise<T>, ms: number) => new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error("The read took longer than its limit."), { code: "unavailable" })), ms);
    timer.unref?.();
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });

  const tick = async () => {
    const targets = [...options.targets()];
    // a page that is gone takes its connector reads with it
    for (const pageId of connectorReads.keys()) if (!targets.some((target) => target.id === pageId)) connectorReads.delete(pageId);
    // the oldest first, two at a time: a page with a long interval never
    // starves one with a short one
    const ready = targets
      .map((target) => due(target.id))
      .filter((entry): entry is { target: PageDataRefreshTarget; record: PageDataRefreshRecord } => entry !== null)
      .sort((a, b) => a.record.at - b.record.at)
      .slice(0, Math.max(0, MAX_CONCURRENT - running.size));
    await Promise.all(ready.map((entry) => start(entry.target, entry.record, "interval")));
  };

  return {
    async refreshNow(pageId) {
      const target = targetOf(pageId);
      // an unpublished, expired or orphaned page is not read, by a click either
      if (!target?.active) throw Object.assign(new Error("This page does not exist."), { code: "not_found" });
      // a run already going (the interval's, or another click) is the read:
      // wait for it and answer what it recorded, never a second read
      const going = running.get(pageId);
      if (going) {
        await going;
        return recordOf(pageId);
      }
      // their click is their own read: it runs whatever the schedule says,
      // and its run is recorded like a scheduled one
      await start(target, recordOf(pageId), "now");
      return recordOf(pageId);
    },
    noteConnectorRead(pageId, read) {
      const kept = connectorReads.get(pageId) ?? new Map<string, PageConnectorRead>();
      kept.set(`${read.connector}\u0000${read.tool}`, read);
      connectorReads.set(pageId, kept);
    },
    tick,
    start() {
      if (timer) return;
      timer = setInterval(() => {
        void tick().catch((error: unknown) => options.log?.(`[pages] data refresh pass failed: ${error instanceof Error ? error.message : "error"}`));
      }, TICK_MS);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}