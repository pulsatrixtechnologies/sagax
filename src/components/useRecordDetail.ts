// The detail of one open record window (M-20261127-101: a ticket, a company,
// a contact): its counts, the
// sections each tab reads (on demand, one read in flight, every page of it
// joined), the choices of a field or a form, the field writes, the title
// written in place and the window's actions (a note, a time entry, an expense,
// a planned entry, a configuration, an attachment,
// shared/record-actions.ts). Mounted for one record and language: another
// record starts clean and an answer for the last one is never shown. Absent
// (`enabled` false), or once the server has no detail route, `detail` and
// `edits` are undefined and the original card is shown.
//
// What the session already read of the record is on hand at once (M-20261129-031,
// M-20261129-035): the counts and the sections live in one map per record, and
// the record's own change stamp (its card's `updated`, which the chip reads
// anyway) is the light check. A window opened again therefore paints from what
// was read, with no loading line, and reads it again behind the screen: at
// once when the stamp moved, and, the stamp unchanged, once what is on hand is
// older than the card's time to live, since a new ticket, note or time entry
// changes a tab and its count without moving the record's own stamp. Inside
// that time, a record whose stamp did not move costs no request. The chip
// warms the same map while the pointer rests on it (prefetchRecordDetail),
// which is also where a record the bot already read with its own tool is seeded.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { RECORD_CARD_TTL_MS, recordCardLanguage } from "@/lib/record-cards";
import { forgetDetailSections, prefetchDetailSections, resetDetailSections, useDetailSections } from "@/components/record-window/useDetailSections";
import {
  attachmentOf, readDetailCounts, readDetailPage, readFieldChoices, readNoteImage, recordImageMarkdown, writeAction, writeField,
  RECORD_TITLE_FIELD, RecordDetailMissing, type DetailPage, type DetailPageOf, type DetailSection, type RecordChoice, type RecordDetailCounts, type RecordEditField,
} from "@/lib/record-detail";
import type { RecordRef } from "../../shared/record-cards";
import type { RecordAction, RecordActionChoice, RecordActionName } from "../../shared/record-actions";
import type { RecordFieldEdit } from "./RecordFieldSelect";

/** Who reads the detail route here: the console's own kinds, apart from a plugin's (useDetailSections.ts). */
export const RECORD_DETAIL_SPACE = "console";
const SEP = "\u0000";

/** A change of one field makes the choices of these stale. */
const DEPENDENTS: Partial<Record<RecordEditField, RecordEditField[]>> = {
  board: ["status", "type", "subtype", "item", "team", "owner"],
  type: ["subtype", "item"],
  subtype: ["item"],
};

/** The sections an action changes: read again once it is written, when the window showed them
 * (a company's sheet says what moved and what comes, so most writes change it too). */
const CHANGES: Record<string, DetailSection[]> = {
  note: ["notes", "sheet"],
  time: ["time"],
  expense: ["expenses"],
  schedule: ["schedule", "activities", "sheet"],
  task: ["tasks"],
  configuration: ["configurations"],
  attachment: ["attachments", "sheet"],
  contact: ["contacts", "sheet"],
  site: ["sites", "sheet"],
  payment: ["payments", "document", "history"],
};

/** What a window of each kind reads the moment it opens: its first tab, and what its own foot or
 * fields column shows (M-20261129-031: one read for the tab on screen, every other one when it opens). */
export const WINDOW_OPEN_SECTIONS: Record<string, readonly DetailSection[]> = {
  ticket: ["notes", "time"],
  company: ["sheet"],
  contact: ["sheet"],
  board: ["tickets", "stats"],
  invoice: ["document"],
};

/** What the counts read answers: the tabs, the ones whose count is a floor ("199+"), the fields the person may
 * write, the actions the console takes. Kept whole as parsed, so whatever the answer carries comes back from the cache. */
export type CountsAnswer = RecordDetailCounts;

interface CountsKept { at: number; stamp?: string; answer: CountsAnswer }

const countsKept = new Map<string, CountsKept>();
const countsFlight = new Map<string, Promise<CountsAnswer>>();

interface DetailScope { record: RecordRef; lang: string }

const countsKey = (scope: DetailScope) => [RECORD_DETAIL_SPACE, scope.lang, `${scope.record.product}/${scope.record.kind}/${scope.record.id}`].join(SEP);

/** Whether the counts on hand still answer with no read: younger than the card's time to live, and, when both
 * sides have a stamp, read under the record's stamp. Not current, they are still shown, and read again behind them
 * (M-20261129-035): a stamp that moved at once, an unchanged one once the time to live is over. */
function countsFresh(entry: CountsKept | undefined, stamp?: string): entry is CountsKept {
  if (!entry) return false;
  if (stamp && entry.stamp && entry.stamp !== stamp) return false;
  return Date.now() - entry.at < RECORD_CARD_TTL_MS;
}

/** The counts on hand for a record, current or not: the tabs and the actions draw from them before any read. */
export function peekRecordCounts(scope: DetailScope): CountsAnswer | undefined {
  return countsKept.get(countsKey(scope))?.answer;
}

/** What a tool already read of one record: its counts, its fields, the actions the console takes.
 * Seeded, the window that opens shows it at once and asks nothing of the detail route: the bot called
 * the ticket, the person opening it does not pay for that call a second time (M-20261129-035). */
export function seedRecordCounts(scope: DetailScope, answer: CountsAnswer, stamp?: string): void {
  countsKept.set(countsKey(scope), { at: Date.now(), ...(stamp ? { stamp } : {}), answer });
}

/** Forget the counts of one record (a Refresh, a write, a sign-out). */
export function forgetRecordCounts(ref: RecordRef, lang?: string): void {
  const part = `${ref.product}/${ref.kind}/${ref.id}`;
  for (const key of countsKept.keys()) {
    const [, which, record] = key.split(SEP);
    if (record === part && (lang === undefined || which === lang)) countsKept.delete(key);
  }
  for (const key of countsFlight.keys()) {
    const [, which, record] = key.split(SEP);
    if (record === part && (lang === undefined || which === lang)) countsFlight.delete(key);
  }
}

/** The counts of one record: the read in flight, else the one on hand when it still answers, else a new read. */
function readRecordCounts(scope: DetailScope, stamp: string | undefined, fresh: boolean): Promise<CountsAnswer> {
  const key = countsKey(scope);
  const flight = countsFlight.get(key);
  if (!fresh && flight) return flight;
  const held = countsKept.get(key);
  if (!fresh && countsFresh(held, stamp)) return Promise.resolve(held.answer);
  const started = readDetailCounts(scope.record, fresh).then((answer) => {
    if (countsFlight.get(key) === started) countsFlight.delete(key);
    countsKept.set(key, { at: Date.now(), ...(stamp ? { stamp } : {}), answer });
    return answer;
  }, (error: unknown) => {
    if (countsFlight.get(key) === started) countsFlight.delete(key);
    throw error;
  });
  countsFlight.set(key, started);
  return started;
}

/** Forget everything the session kept of every record: counts and sections (tests; a sign-out, as resetRecordCards is). */
export function resetRecordDetail(): void {
  countsKept.clear();
  countsFlight.clear();
  resetDetailSections();
}

/** A section read whole: every page of it joined. */
async function readWholeSection(record: RecordRef, tab: DetailSection, fresh: boolean, onDownloadError: () => void): Promise<DetailPage> {
  let page = await readDetailPage(record, tab, 1, fresh, onDownloadError);
  let joined = page.page;
  let next = page.next;
  while (next !== null) {
    page = await readDetailPage(record, tab, next, fresh, onDownloadError);
    joined = { ...joined, lines: [...joined.lines, ...page.page.lines] } as DetailPage;
    if (page.next !== null && page.next <= next) throw new Error("invalid detail page");
    next = page.next;
  }
  return joined;
}

/** Warm what the window of this kind reads at once, while the person only hovers its chip
 * (M-20261129-031), and keep what is read in the same place the window reads from. */
export function prefetchRecordDetail(ref: RecordRef, stamp?: string): void {
  const open = WINDOW_OPEN_SECTIONS[ref.kind];
  // a kind with no window of its own asks nothing of the detail route, hovered or clicked
  if (!open) return;
  const scope: DetailScope = { record: ref, lang: recordCardLanguage() };
  // what is on hand and current is not read again; anything else is, once (M-20261129-035)
  void readRecordCounts(scope, stamp, false).catch(() => {});
  prefetchDetailSections({ ...scope, space: RECORD_DETAIL_SPACE }, stamp, open, (name) => readWholeSection(ref, name, false, () => {}));
}

/** The title written in place: the console listed it as editable. */
export interface RecordTitleEdit {
  save: (value: string) => Promise<void>;
}

export interface DetailSectionState<K extends DetailSection> {
  page?: DetailPageOf<K>;
  loading: boolean;
  error: string;
}

export interface RecordDetail {
  counts: Partial<Record<DetailSection, number>>;
  /** the tabs whose count is a floor ("199+"); absent: none */
  floors?: ReadonlySet<DetailSection>;
  /** the counts answer came: the tabs it names can be drawn (a company's tabs wait for it) */
  known: boolean;
  countError: string;
  /** the counts answered: the tabs and the actions the console takes are known */
  ready: boolean;
  /** the console takes this action for the record (a console that lists none: any is tried) */
  can: (action: RecordActionName, requireAdvertised?: boolean) => boolean;
  section: <K extends DetailSection>(tab: K) => DetailSectionState<K>;
  /** read these sections now (a tab opened) */
  want: (tabs: readonly DetailSection[]) => void;
  write: (action: RecordAction) => Promise<void>;
  choices: (field: RecordActionChoice) => Promise<RecordChoice[]>;
  attachImage?: (file: File) => Promise<string>;
  /** a note's image, read as the person through the card's detail route (never the product from the browser) */
  readImage?: (src: string) => Promise<Blob>;
  /** an attachment that could not be downloaded */
  notice?: string;
}

/** No tab's count is a floor: a console that names none, or counts not read yet. */
const NO_FLOORS: ReadonlySet<DetailSection> = new Set();

export function useRecordDetail(ref: RecordRef, enabled: boolean, onChanged: () => void, stamp?: string) {
  const { product, kind, id } = ref;
  const lang = recordCardLanguage();
  const [answers, setAnswers] = useState<{ token?: object; answer?: CountsAnswer }>({});
  const [countError, setCountError] = useState("");
  const [missing, setMissing] = useState(false);
  const [saved, setSaved] = useState<Partial<Record<RecordEditField, string>>>({});
  const [stamps, setStamps] = useState<Partial<Record<RecordEditField, number>>>({});
  const [downloadError, setDownloadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const choiceCache = useRef(new Map<string, { at: number; read: Promise<RecordChoice[]> }>());
  const source = useMemo(() => {
    if (!enabled) return undefined;
    return { token: {}, record: { product, kind, id } as RecordRef, space: RECORD_DETAIL_SPACE, lang, ...(stamp ? { stamp } : {}) };
    // the language and the record's stamp are part of the key: either moving reads again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, product, kind, id, lang, stamp]);
  const scope: DetailScope = useMemo(() => ({ record: { product, kind, id } as RecordRef, lang }), [product, kind, id, lang]);
  // the sections read, for one record: a page of another record (the one before) is never shown (the shared core)
  const sections = useDetailSections<DetailSection, DetailPage>(
    source,
    (record, tab, fresh) => readWholeSection(record, tab, fresh, () => setDownloadError(true)),
    (failure) => failure instanceof RecordDetailMissing ? "missing" : "failed",
    () => setMissing(true),
  );
  const { live, want, section, reread } = sections;
  const choiceToken = useRef(source?.token);
  if (choiceToken.current !== source?.token) choiceCache.current = new Map();
  choiceToken.current = source?.token;
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const applied = useRef(0);
  // what the session already has of this record shows at once, read again behind it only if it moved
  const held = source ? answers.token === source.token ? answers.answer : peekRecordCounts(scope) : undefined;
  // another record: nothing of the last one stays in the window's own state
  const [lastSource, setLastSource] = useState(source);
  if (lastSource !== source) {
    setLastSource(source);
    setAnswers({});
    setMissing(false);
    setSaved({});
    setStamps({});
    setDownloadError(false);
  }

  // the counts (and with them the editable fields, the title and the actions the console takes):
  // skipped whole when what is on hand still answers for the record
  useEffect(() => {
    if (!source) return;
    let current = true;
    // one read per Refresh, not one per render after it: what it answers is kept like any other answer
    const fresh = revision > applied.current;
    applied.current = revision;
    if (fresh) { forgetRecordCounts(source.record, source.lang); forgetDetailSections(source.record, source.lang); }
    setCountError("");
    readRecordCounts({ record: source.record, lang: source.lang }, source.stamp, fresh).then((answer) => {
      if (!current) return;
      setAnswers({ token: source.token, answer });
    }, (failure: unknown) => {
      if (!current) return;
      if (failure instanceof RecordDetailMissing) setMissing(true);
      else setCountError(t("recordCard.related.loadFailed"));
    });
    return () => { current = false; };
  }, [source, revision]);

  const counts = held?.counts ?? {};
  const floors = held?.floors ?? NO_FLOORS;
  const fields = held?.fields ?? [];
  const actions = held?.actions;
  const titleEditable = held?.title ?? false;

  /** Refresh forgets every kept section and reads again the ones the window showed. */
  const { refresh: refreshSections } = sections;
  const refresh = useCallback(() => {
    choiceCache.current.clear();
    setRevision((value) => value + 1);
    refreshSections();
  }, [refreshSections]);

  const edit = useCallback((field: RecordEditField): RecordFieldEdit => ({
    selected: saved[field],
    stamp: stamps[field] ?? 0,
    load: () => {
      if (!source) return Promise.resolve([]);
      const known = choiceCache.current.get(field);
      if (known && Date.now() - known.at < RECORD_CARD_TTL_MS) return known.read;
      const read = readFieldChoices(source.record, field, known !== undefined || (stamps[field] ?? 0) > 0);
      choiceCache.current.set(field, { at: Date.now(), read });
      read.catch(() => { if (choiceCache.current.get(field)?.read === read) choiceCache.current.delete(field); });
      return read;
    },
    save: async (value: string) => {
      if (!source) return;
      await writeField(source.record, field, value);
      // a changed record is not touched by the answer of the one before it
      if (live.current !== source.token) return;
      const dependents = DEPENDENTS[field] ?? [];
      for (const stale of [field, ...dependents]) choiceCache.current.delete(stale);
      setSaved((now) => {
        const next = { ...now, [field]: value };
        for (const stale of dependents) delete next[stale];
        return next;
      });
      setStamps((now) => {
        const next = { ...now };
        for (const stale of [field, ...dependents]) next[stale] = (next[stale] ?? 0) + 1;
        return next;
      });
      changed.current();
    },
  }), [source, saved, stamps, live]);

  // the title goes through the same write path, as text; the card is read again after
  const title = useMemo<RecordTitleEdit | undefined>(() => {
    if (!source || missing || !titleEditable) return undefined;
    return {
      save: async (value: string) => {
        await writeField(source.record, RECORD_TITLE_FIELD, value);
        if (live.current !== source.token) return;
        changed.current();
      },
    };
  }, [source, missing, titleEditable, live]);

  const edits = useMemo(() => {
    if (!source || missing || !fields.length) return undefined;
    return Object.fromEntries(fields.map((field) => [field, edit(field)])) as Partial<Record<RecordEditField, RecordFieldEdit>>;
  }, [source, missing, fields, edit]);

  const detail = useMemo<RecordDetail | undefined>(() => {
    if (!source || missing) return undefined;
    const write = async (action: RecordAction) => {
      const result = await writeAction(source.record, action);
      if (live.current !== source.token) return result;
      reread(CHANGES[action.action.split(".")[0]!] ?? []);
      // the counts, the card's own facts (its hours) and a note's time follow the write
      forgetRecordCounts(source.record, source.lang);
      setRevision((value) => value + 1);
      changed.current();
      return result;
    };
    return {
      counts,
      floors,
      known: Boolean(held),
      countError,
      ready: Boolean(held),
      can: (action, requireAdvertised = false) => actions?.has(action) ?? !requireAdvertised,
      // what the session already read of this record shows at once, the window's own state over it (M-20261129-031)
      section: <K extends DetailSection>(tab: K) => (section(tab) ?? { loading: true, error: "" }) as unknown as DetailSectionState<K>,
      want,
      write: async (action) => { await write(action); },
      attachImage: async (file) => {
        const { document } = await write({ action: "attachment.add", set: await attachmentOf(file) });
        return recordImageMarkdown(source.record, document);
      },
      choices: (field) => {
        const known = choiceCache.current.get(field);
        if (known && Date.now() - known.at < RECORD_CARD_TTL_MS) return known.read;
        const read = readFieldChoices(source.record, field, false);
        choiceCache.current.set(field, { at: Date.now(), read });
        read.catch(() => { if (choiceCache.current.get(field)?.read === read) choiceCache.current.delete(field); });
        return read;
      },
      readImage: (src) => readNoteImage(source.record, src),
      notice: downloadError ? t("recordCard.related.downloadFailed") : undefined,
    };
  }, [source, missing, counts, floors, held, countError, actions, section, want, reread, live, downloadError]);

  return { detail, edits, title, refresh, missing };
}
