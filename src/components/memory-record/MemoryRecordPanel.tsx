// The live record panel: one record of this person, corrected once.
import { useEffect, useRef, useState } from "react";

import { activeLocale, t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { api } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { RECORD_PANEL_BOUNDS, useDockedPanelWidth } from "@/components/DockedPanelResize";
import { useDockedPanelEntrance } from "@/lib/docked-panel-entrance";
import { useOpenMotion } from "@/lib/open-motion";
import { RecordPanelFace, type RecordChangeFace, type RecordFaceModel, type RecordFactFace } from "./RecordPanelFace";

interface FactSource { source: string; quote: string | null }
interface FactRow { mark: string; date: string; source: string; text: string; struck: boolean; sources: FactSource[] }
interface ApiRecord { id: string; kind: string; title: string; facts: FactRow[] }
interface ChangeRow {
  id: string;
  at: number;
  actor: string;
  label: string;
  canRevert: boolean;
  summary?: { from?: string; to?: string; erased?: string };
}

const KIND_LABEL: Record<string, LocaleKey> = {
  me: "memoryManager.records.me",
  person: "people.title",
  company: "cw.companies",
  project: "memoryManager.records.project",
  decision: "memoryManager.records.decision",
  promise: "memoryManager.records.promise",
  document: "botPanel.files.filter.document",
  group: "backup.groups",
};

function shortDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat(activeLocale(), { month: "short", day: "numeric", timeZone: "UTC" }).format(date);
}

/** The identity of a fact on screen: its mark, or its wording for a
 * hand-written line that carries none, so two such lines stay apart. */
const factKey = (fact: { mark: string; text: string }) => fact.mark || fact.text.trim();

function faceFacts(facts: FactRow[], correctedMark: string | null): RecordFactFace[] {
  return facts.filter((fact) => !fact.struck).map((fact) => {
    const quote = fact.sources.find((item) => item.quote)?.quote ?? null;
    const mail = fact.source === "email" || fact.source === "mail" || fact.sources.some((item) => item.source === "mail" || item.source === "email");
    const sourceLine = fact.source === "you"
      ? t("memoryManager.record.youWrote")
      : t(mail ? "memoryManager.record.fromEmail" : "memoryManager.record.fromSource", { date: shortDate(fact.date) });
    return { key: factKey(fact), text: fact.text, sourceLine, quote, corrected: factKey(fact) === correctedMark };
  });
}

function changeWhat(row: ChangeRow): string {
  if (row.summary?.from && row.summary.to) return t("memoryManager.record.became", { from: row.summary.from, to: row.summary.to });
  if (row.summary?.erased) return t("memoryManager.record.erasedLine", { text: row.summary.erased });
  return row.label;
}

function changeWhen(row: ChangeRow): string {
  const when = new Intl.DateTimeFormat(activeLocale(), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(row.at));
  return row.actor === "person" ? `${when}, ${t("memoryManager.record.byYou")}` : when;
}

/** `factMark`: the fact to open the record at (a chip under a reply). A
 * fact since erased or corrected away opens the record with nothing open. */
export function MemoryRecordPanel({ recordId, factMark }: { recordId: string; factMark?: string | null }) {
  const dispatch = useStoreDispatch();
  const panel = useDockedPanelWidth(RECORD_PANEL_BOUNDS);
  const asideRef = useRef<HTMLElement | null>(null);
  const motion = useOpenMotion(asideRef, "sheet", useDockedPanelEntrance("memory-record"));
  const [record, setRecord] = useState<ApiRecord | null>(null);
  const [missing, setMissing] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [showQuote, setShowQuote] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [undoId, setUndoId] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [changes, setChanges] = useState(false);
  const [rows, setRows] = useState<RecordChangeFace[]>([]);
  const [busy, setBusy] = useState(false);
  const [correctedMark, setCorrectedMark] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setRecord(null);
    setMissing(false);
    setOpenKey(null);
    setEditing(false);
    setToast(null);
    void api<{ record: ApiRecord }>(`/api/me/memory-records/record?id=${encodeURIComponent(recordId)}`)
      .then((body) => {
        if (!live) return;
        setRecord(body.record);
        if (factMark && body.record.facts.some((fact) => !fact.struck && fact.mark === factMark)) setOpenKey(factMark);
      })
      .catch(() => { if (live) setMissing(true); });
    return () => { live = false; };
  }, [recordId, factMark]);

  // a record opened at a fact shows that fact, even far down a long record
  const openedAt = Boolean(factMark) && openKey === factMark;
  useEffect(() => {
    if (openedAt) asideRef.current?.querySelector("[data-record-open]")?.scrollIntoView?.({ block: "nearest" });
  }, [openedAt]);

  const close = () => dispatch({ type: "openMemoryRecord", id: null });

  async function reload() {
    try {
      const body = await api<{ record: ApiRecord }>(`/api/me/memory-records/record?id=${encodeURIComponent(recordId)}`);
      setRecord(body.record);
      setMissing(false);
    } catch {
      setRecord(null);
      setMissing(true);
    }
  }

  async function loadChanges() {
    const body = await api<{ changes: ChangeRow[] }>("/api/me/memory-records/changes?limit=20");
    setRows(body.changes.map((row) => ({ id: row.id, when: changeWhen(row), what: changeWhat(row), canUndo: row.canRevert })));
  }

  async function correct(erase: boolean) {
    if (!openKey || busy) return;
    // The mark ties the request to one fact; a hand-written line has none,
    // so its wording on screen is the fact identity the server matches on.
    const fact = record?.facts.find((item) => factKey(item) === openKey);
    const identity = fact?.mark ? { mark: fact.mark } : { previous: fact?.text.trim() ?? "" };
    setBusy(true);
    try {
      const body = await api<{ changed: boolean; record: ApiRecord | null; change: { id: string } | null }>("/api/me/memory-records/record-fact", {
        method: "POST",
        body: JSON.stringify({ id: recordId, ...identity, ...(erase ? { erase: true } : { text: draft }) }),
      });
      if (body.record) setRecord(body.record);
      setEditing(false);
      setOpenKey(null);
      setShowQuote(false);
      if (body.changed) {
        setToast(erase ? t("memoryManager.record.erased") : t("memoryManager.saved"));
        setUndoId(body.change?.id ?? null);
        const live = body.record?.facts.find((fact) => !fact.struck && fact.text.trim() === draft.trim());
        setCorrectedMark(erase ? null : live?.mark ?? null);
      }
    } catch {
      setMissing(true);
    } finally {
      setBusy(false);
    }
  }

  async function eraseFile() {
    if (busy) return;
    setBusy(true);
    setMenu(false);
    try {
      const body = await api<{ change: { id: string } | null }>(`/api/me/memory-records/record?id=${encodeURIComponent(recordId)}`, { method: "DELETE" });
      setRecord(null);
      setMissing(true);
      setToast(t("memoryManager.record.erased"));
      setUndoId(body.change?.id ?? null);
    } catch {
      setMissing(true);
    } finally {
      setBusy(false);
    }
  }

  async function undo(id: string | null) {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/me/memory-records/undo", { method: "POST", body: JSON.stringify(id ? { id } : {}) });
      setToast(null);
      setUndoId(null);
      setCorrectedMark(null);
      await reload();
      if (changes) await loadChanges();
    } catch {
      setMissing(true);
    } finally {
      setBusy(false);
    }
  }

  const model: RecordFaceModel = {
    title: record?.title || t("memoryManager.collections.untitled"),
    subtitle: record ? t(KIND_LABEL[record.kind] ?? "memoryManager.records.me") : "",
    square: record?.kind === "company",
    facts: record ? faceFacts(record.facts, correctedMark) : [],
    openKey,
    editing,
    draft,
    showQuote,
    toast,
    menu,
    changes,
    changeRows: rows,
    busy,
    missing,
  };

  return (
    <RecordPanelFace
      model={model}
      panel={panel}
      motion={motion}
      asideRef={asideRef}
      actions={{
        onClose: close,
        onOpen: (key) => {
          setMenu(false);
          setEditing(false);
          setShowQuote(false);
          setOpenKey((current) => current === key ? null : key);
        },
        onCorrect: () => {
          const fact = record?.facts.find((item) => factKey(item) === openKey);
          setDraft(fact?.text ?? "");
          setEditing(true);
        },
        onDraft: setDraft,
        onSave: () => { void correct(false); },
        onKeep: () => setEditing(false),
        onErase: () => { void correct(true); },
        onSeeEmail: () => setShowQuote((value) => !value),
        onMenu: () => setMenu((value) => !value),
        onChanges: () => { setMenu(false); setChanges(true); void loadChanges(); },
        onEraseFile: () => { void eraseFile(); },
        onUndoToast: () => { void undo(undoId); },
        onUndoChange: (id) => { void undo(id); },
        onDone: () => setChanges(false),
      }}
    />
  );
}
