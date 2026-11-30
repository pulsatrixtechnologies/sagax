// The sections a record window reads through the record's detail route, for
// every kind (a ticket's tabs, useRecordDetail.ts; another plugin's,
// usePluginDetail.ts): each read on demand, one read in flight per section,
// never an answer of the record before shown for the next one (the source's
// token), and Refresh reading again the sections the window showed. How a
// section is read (its pages joined, its parse) and what a failure means are
// the caller's.
//
// What was read is kept for the session (M-20261129-031, M-20261129-035): one
// map, per space, language, record and section, of what is on hand and of the
// record's own change stamp when it was read. A window opened again shows what
// is on hand at once, with no loading line, and reads it again behind the
// screen when it may be stale: at once when the record's stamp moved (the
// stamp of the card it reads anyway is the light check), and, the stamp
// unchanged, once the entry is older than the card's time to live. The stamp
// is the record's own last change: it does not move when what a tab lists
// changes elsewhere (a company's new ticket, note, activity or invoice, a time
// entry someone else added), so a matching stamp only spares the read inside
// that time. The same map is what a chip's hover warms
// before the click (prefetchDetailSections) and what anyone already holding a
// section seeds (seedDetailSection: the bot read the record with its own tool,
// a write answered with the new page).
import { useCallback, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { RECORD_CARD_TTL_MS } from "@/lib/record-cards";
import type { RecordRef } from "../../../shared/record-cards";

/** One record read by a window: a new token is a new record (or language), nothing of the last one kept.
 * `space` tells who reads (the console's own kinds, or one plugin); `stamp` is the record's last change, as its card says it. */
export interface DetailSource { token: object; record: RecordRef; space: string; lang: string; stamp?: string }

/** What it takes to look a section up, with or without a window open: the kept pages live outside the window. */
export type DetailScope = Pick<DetailSource, "record" | "space" | "lang">;

export interface SectionState<V> {
  page?: V;
  loading: boolean;
  error: string;
  /** the console does not serve this section for the record */
  refused?: boolean;
}

/** What a failed read is: the route is not there (the caller's own state), the console refuses the section, or a failure to show. */
export type SectionFailure = "missing" | "refused" | "failed";

/** A section on hand, and the record's stamp when it was read. */
interface Kept<V> { at: number; stamp?: string; page: V }

const SEP = "\u0000";
const kept = new Map<string, Kept<unknown>>();
const flights = new Map<string, Promise<unknown>>();
/** The most sections kept, the least recently written dropped first. */
export const DETAIL_CACHE_MAX = 400;

const partOf = (scope: DetailScope) => `${scope.record.product}/${scope.record.kind}/${scope.record.id}`;
const sectionKey = (scope: DetailScope, name: string) => [scope.space, scope.lang, partOf(scope), name].join(SEP);

/** Whether what is on hand still answers for the record with no read: younger than the card's time to live, and,
 * when both sides have a stamp, read under the record's stamp. Not current, it is still shown, and read again behind
 * it (M-20261129-035): a stamp that moved at once, an unchanged one once the time to live is over. */
function stillKept<V>(entry: Kept<V> | undefined, stamp?: string): entry is Kept<V> {
  if (!entry) return false;
  if (stamp && entry.stamp && entry.stamp !== stamp) return false;
  return Date.now() - entry.at < RECORD_CARD_TTL_MS;
}

function keep<V>(key: string, entry: Kept<V>): void {
  kept.delete(key);
  kept.set(key, entry);
  while (kept.size > DETAIL_CACHE_MAX) {
    const oldest = kept.keys().next().value as string | undefined;
    if (oldest === undefined || oldest === key) break;
    kept.delete(oldest);
  }
}

/** The section on hand for a record, read or seeded, current or not. */
export function peekDetailSection<V>(scope: DetailScope, name: string): V | undefined {
  return (kept.get(sectionKey(scope, name)) as Kept<V> | undefined)?.page;
}

/** A section someone already read elsewhere: the bot's own tool, a write's answer. It shows at once,
 * under the record's stamp, so the window that opens next does not read it again (M-20261129-035). */
export function seedDetailSection<V>(scope: DetailScope, name: string, page: V, stamp?: string): void {
  keep(sectionKey(scope, name), { at: Date.now(), ...(stamp ? { stamp } : {}), page });
}

/** Forget everything kept and every read of one record, in every space: a record gone, a sign-out, a Refresh. */
export function forgetDetailSections(ref: RecordRef, lang?: string): void {
  const part = partOf({ record: ref, space: "", lang: "" });
  const mine = (key: string) => {
    const [, which, record] = key.split(SEP);
    return record === part && (lang === undefined || which === lang);
  };
  for (const key of kept.keys()) if (mine(key)) kept.delete(key);
  for (const key of flights.keys()) if (mine(key)) flights.delete(key);
}

/** Forget every section kept of every record (tests; a sign-out, like the cards'). */
export function resetDetailSections(): void {
  kept.clear();
  flights.clear();
}

/** Read one section now: the read in flight when there is one, else a new read, whose answer is kept. `fresh` ignores what is kept. */
export function readDetailSection<V>(scope: DetailScope, name: string, stamp: string | undefined, fresh: boolean, read: () => Promise<V>): Promise<V> {
  const key = sectionKey(scope, name);
  const flight = flights.get(key);
  if (!fresh && flight) return flight as Promise<V>;
  const started = read().then((page) => {
    if (flights.get(key) === started) flights.delete(key);
    keep(key, { at: Date.now(), ...(stamp ? { stamp } : {}), page });
    return page;
  }, (error: unknown) => {
    if (flights.get(key) === started) flights.delete(key);
    throw error;
  });
  flights.set(key, started);
  return started;
}

/** Warm the sections a window is about to need, while the person only rests the pointer on its chip:
 * a section still current is not read, any other is read once (the read in flight when there is one). */
export function prefetchDetailSections<S extends string, V>(scope: DetailScope, stamp: string | undefined, names: readonly S[], read: (name: S) => Promise<V>): void {
  for (const name of names) {
    if (stillKept(kept.get(sectionKey(scope, name)) as Kept<V> | undefined, stamp)) continue;
    void readDetailSection(scope, name, stamp, false, () => read(name)).catch(() => {});
  }
}

export function useDetailSections<S extends string, V>(
  source: DetailSource | undefined,
  read: (record: RecordRef, name: S, fresh: boolean) => Promise<V>,
  failure: (error: unknown) => SectionFailure,
  onMissing: () => void,
) {
  // the window's own state starts on the record it opened, so a section already kept answers
  // from the first render (its token is set, nothing has to be read)
  const [pages, setPages] = useState<{ token?: object; map: Partial<Record<S, SectionState<V>>> }>(() => ({ token: source?.token, map: {} }));
  const wanted = useRef(new Set<S>());
  const live = useRef(source?.token);
  if (live.current !== source?.token) {
    // another record: this window keeps nothing of the last one's state (before any child asks for a section)
    wanted.current = new Set();
    setPages({ token: source?.token, map: {} });
  }
  live.current = source?.token;
  const reader = useRef(read);
  reader.current = read;
  const classify = useRef(failure);
  classify.current = failure;
  const missing = useRef(onMissing);
  missing.current = onMissing;

  const load = useCallback((name: S, fresh: boolean) => {
    if (!source) return;
    const token = source.token;
    const held = kept.get(sectionKey(source, name)) as Kept<V> | undefined;
    // what is on hand and still current is the answer: no read, no loading line; on hand but
    // older (its stamp moved, or past the card's time to live), it stays shown while read again
    if (!fresh && stillKept(held, source.stamp)) return;
    const put = (next: (before?: SectionState<V>) => SectionState<V>) => setPages((now) => {
      const map: Partial<Record<S, SectionState<V>>> = now.token === token ? now.map : {};
      return { token, map: { ...map, [name]: next(map[name]) } };
    });
    // a page already on screen stays there while the new one is read behind it (M-20261129-035);
    // nothing on hand, or an explicit Refresh, says so with the loading line
    put((before) => ({ ...before, loading: before?.page === undefined && (held?.page === undefined || fresh), error: "" }));
    readDetailSection(source, name, source.stamp, fresh, () => reader.current(source.record, name, fresh)).then((page) => {
      if (live.current !== token) return;
      put(() => ({ page, loading: false, error: "" }));
    }, (error: unknown) => {
      if (live.current !== token) return;
      const kind = classify.current(error);
      if (kind === "missing") { missing.current(); return; }
      put((before) => kind === "refused" ? { loading: false, error: "", refused: true } : { ...before, loading: false, error: t("recordCard.related.loadFailed") });
    });
  }, [source]);

  /** Read these sections now (a tab opened); `now` false only notes them, for a read once the window may. */
  const want = useCallback((names: readonly S[], now = true) => {
    for (const name of names) {
      wanted.current.add(name);
      if (!now) continue;
      load(name, false);
    }
  }, [load]);

  /** Forget everything kept and read again the sections the window showed (`now` false: forget only). */
  const refresh = useCallback((now = true) => {
    if (source) forgetDetailSections(source.record, source.lang);
    if (now) for (const name of wanted.current) load(name, true);
  }, [source, load]);

  /** Read the sections the window asked for that it does not have yet (once the window may read). */
  const loadWanted = useCallback(() => {
    if (!source) return;
    for (const name of wanted.current) if (!stillKept(kept.get(sectionKey(source, name)) as Kept<V> | undefined, source.stamp)) load(name, false);
  }, [source, load]);

  /** A section changed by a write: read again if the window showed it. */
  const reread = useCallback((names: readonly S[]) => {
    for (const name of names) if (wanted.current.has(name)) load(name, true);
  }, [load]);

  /** What a section holds now: what this window read, else what the session already has of this record. */
  const section = useCallback((name: S): SectionState<V> | undefined => {
    if (!source || pages.token !== source.token) return undefined;
    const mine = pages.map[name];
    if (mine?.page !== undefined || mine?.refused || mine?.error) return mine;
    const held = kept.get(sectionKey(source, name)) as Kept<V> | undefined;
    if (held) return { page: held.page, loading: Boolean(mine?.loading), error: mine?.error ?? "" };
    return mine;
  }, [source, pages]);

  return { section, pages, want, load, refresh, loadWanted, reread, live };
}
