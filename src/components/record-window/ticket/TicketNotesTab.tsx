// A ticket's Notes tab (M-20261127-101, M-20261127-137, M-20261127-136): the
// filters Discussion, Internal, Resolution and All with their counts, on the
// row of "+ New note" at the right. Writing opens only on that click
// (M-20261127-110): a discussion, an internal note or a resolution, a file
// attached and time added with it. No "Customer notified". Every note shows
// its whole text in the chat's Markdown with its images, newest first; a long
// one folds on "Less"; one the console lets the person change has edit and
// remove at its right.
//
// A note is written and edited in a sheet inside the window (RecordSheet,
// M-20261129-033), in the app's one markdown editor (MarkdownEditor: its
// toolbar, Write, Preview and Side by side), the kind of note beside it. The
// text goes out as it was typed: the editor adds no escape, so a note saved
// again unchanged is the same text.
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Clock, Paperclip, Plus } from "lucide-react";
import { MarkdownEditor } from "@/components/markdown/MarkdownEditor";
import { PillTabCount, PillTabs } from "@/components/PillTabs";
import { RecordMarkdown } from "@/components/RecordMarkdown";
import { PILL } from "@/components/SettingsPrimitives";
import { RECORD_ACTION, RecordAvatar, RecordRowActions } from "@/components/record-window/RecordBlocks";
import { RecordSheet, useRecordSheet } from "@/components/record-window/RecordSheet";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { actionFailure, attachmentOf, type TicketNote } from "@/lib/record-detail";
import type { RecordDetail } from "@/components/useRecordDetail";
import { RECORD_NOTE_KINDS, RECORD_NOTE_MAX, RECORD_BILLING, type RecordNoteKind } from "../../../../shared/record-actions";
import { BillingTag, NoteKindTag, RecordName } from "./parts";

const FILTERS = ["discussion", "internal", "resolution", "all"] as const;
type Filter = (typeof FILTERS)[number];

/** The kind a note reads as: a description or an issue is the discussion's first note. */
export function noteKind(note: TicketNote): RecordNoteKind | null {
  if (note.kind === "description" || note.kind === "issue" || note.kind === "discussion") return "discussion";
  return note.kind === "internal" || note.kind === "resolution" ? note.kind : null;
}

/** Newest first, the instant when both have one. */
export function newestFirst(notes: readonly TicketNote[]): TicketNote[] {
  return [...notes].sort((a, b) => {
    if (a.timestamp && b.timestamp) {
      const delta = Date.parse(b.timestamp) - Date.parse(a.timestamp);
      if (Number.isFinite(delta)) return delta;
    }
    return b.date.localeCompare(a.date);
  });
}

const NOTE_LONG_LINES = 8;
const NOTE_LINE_PX = 22;

function Note({ note, detail }: { note: TicketNote; detail: RecordDetail }) {
  const body = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(true);
  const [long, setLong] = useState(false);
  const [editing, setEditing] = useState(false);
  useLayoutEffect(() => {
    const node = body.current;
    if (!node || !expanded) return;
    const measure = () => setLong(node.scrollHeight > 2 + NOTE_LONG_LINES * NOTE_LINE_PX + 1);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [expanded, note.body]);
  const name = note.author || t("recordCard.related.unknownAuthor");
  const kind = noteKind(note);
  const id = note.id;
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-xl bg-popover-field p-3.5" data-record-note="" data-note-kind={kind ?? undefined}>
      <div className="flex min-w-0 items-start gap-3">
        <RecordAvatar name={name} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-medium"><RecordName name={name} recordRef={note.authorRef} /></span>
            {kind && <NoteKindTag kind={kind} />}
          </span>
          <span className="text-[13px] leading-[18px] text-popover-ink-secondary">{note.date}</span>
        </div>
        <RecordRowActions name={t("recordWindow.notes.noteOf", { name })}
          onEdit={id && detail.can("note.update") ? () => setEditing(true) : undefined}
          onRemove={id && detail.can("note.remove") ? () => detail.write({ action: "note.remove", id }) : undefined} />
      </div>
      <div ref={body} data-record-note-body="" className={expanded ? "" : "line-clamp-3"}><RecordMarkdown text={note.body} readImage={detail.readImage} /></div>
      {(!expanded || long) && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="self-start text-[13px] leading-[18px] text-popover-accent hover:underline">{t(expanded ? "recordCard.related.less" : "recordCard.related.more")}</button>}
      {editing && id && <NoteSheet detail={detail} edit={{ id, text: note.body, kind: kind ?? "discussion", author: name }} onDone={() => setEditing(false)} />}
    </li>
  );
}

/** A file and time with a note, in a narrow window: their icon alone (named for a screen reader), so the sheet's
 * actions keep one row. */
const NARROW_LABEL = "@max-[40rem]:sr-only";

/** The editor of a note, in the sheet: its own Escape leaves the sheet (asked first when the text changed). */
function NoteEditor({ text, onText, placeholder, readOnly }: { text: string; onText: (text: string) => void; placeholder: string; readOnly?: boolean }) {
  const { leave, compact } = useRecordSheet();
  return (
    <MarkdownEditor value={text} onChange={onText} onEscape={leave} ariaLabel={t("recordWindow.notes.text")} placeholder={placeholder}
      maxLength={RECORD_NOTE_MAX} minHeight={64} fillModal compact={compact} autoFocus readOnly={readOnly} dataField="record-note" />
  );
}

/** A note in the sheet: the one to edit (its text and kind), or a new one, written with its kind, a file and
 * time with it. A new note, once written, is never written again: a retry after a failed file or time sends the rest. */
function NoteSheet({ detail, edit, initial = "discussion", onDone }: {
  detail: RecordDetail;
  edit?: { id: string; text: string; kind: RecordNoteKind; author: string };
  initial?: RecordNoteKind;
  onDone: () => void;
}) {
  const [kind, setKind] = useState<RecordNoteKind>(edit?.kind ?? initial);
  const [text, setText] = useState(edit?.text ?? "");
  const [file, setFile] = useState<File>();
  const [withTime, setWithTime] = useState(false);
  const [hours, setHours] = useState("");
  const [billing, setBilling] = useState<(typeof RECORD_BILLING)[number]>("B");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const id = useId();
  const hoursValue = Number(hours.replace(",", "."));
  const ready = text.trim().length > 0 && (!withTime || (Number.isFinite(hoursValue) && hoursValue > 0 && hoursValue <= 24));
  // what this sheet already wrote: a retry after a failed file or time never writes the note again
  const [written, setWritten] = useState<{ note?: boolean; file?: boolean; time?: boolean }>({});
  const dirty = edit ? text !== edit.text || kind !== edit.kind : text.trim().length > 0 || Boolean(file) || (withTime && hours.trim().length > 0);
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      if (edit) {
        await detail.write({ action: "note.update", id: edit.id, set: { text, kind } });
        onDone();
        return;
      }
      // the file is read and checked before anything is written
      const attachment = file && !written.file ? await attachmentOf(file) : undefined;
      if (!written.note) {
        await detail.write({ action: "note.add", set: { kind, text } });
        setWritten((now) => ({ ...now, note: true }));
      }
      // the file and the time go with the note, each its own write
      if (attachment) {
        await detail.write({ action: "attachment.add", set: attachment });
        setWritten((now) => ({ ...now, file: true }));
      }
      if (withTime && !written.time) {
        await detail.write({ action: "time.add", set: { hours: hoursValue, note: text.slice(0, 4000), billing } });
        setWritten((now) => ({ ...now, time: true }));
      }
      onDone();
    } catch (failure) {
      setError(actionFailure(failure));
    } finally {
      setBusy(false);
    }
  };
  const placeholder = t(kind === "internal" ? "recordWindow.notes.writeInternal" : kind === "resolution" ? "recordWindow.notes.writeResolution" : "recordWindow.notes.writeDiscussion");
  const tools = (
    <>
      <label className="sr-only" htmlFor={`${id}-kind`}>{t("recordWindow.notes.kind")}</label>
      <select id={`${id}-kind`} value={kind} disabled={written.note} onChange={(event) => setKind(event.target.value as RecordNoteKind)} className={cn(PILL, "pe-2")} data-record-composer-kind="">
        {RECORD_NOTE_KINDS.map((value) => <option key={value} value={value}>{t(`recordWindow.notes.${value}` as "recordWindow.notes.internal")}</option>)}
      </select>
      {!edit && detail.can("attachment.add") && (
        <>
          <input ref={fileInput} type="file" className="hidden" onChange={(event) => setFile(event.target.files?.[0])} aria-hidden="true" tabIndex={-1} />
          <button type="button" className={PILL} onClick={() => fileInput.current?.click()} data-record-composer-attach="" title={t("recordWindow.notes.attach")}><Paperclip size={14} aria-hidden="true" /><span className={NARROW_LABEL}>{t("recordWindow.notes.attach")}</span></button>
        </>
      )}
      {!edit && detail.can("time.add") && (
        <button type="button" className={cn(PILL, withTime && "bg-accent/15 text-accent-text")} aria-pressed={withTime} onClick={() => setWithTime(!withTime)} data-record-composer-addtime="" title={t("recordWindow.time.add")}><Clock size={14} aria-hidden="true" /><span className={NARROW_LABEL}>{t("recordWindow.time.add")}</span></button>
      )}
      {file && <span className="text-[13px] leading-[18px] text-ink-secondary" data-record-composer-file="">{t("recordWindow.notes.attached", { name: file.name })}</span>}
    </>
  );
  return (
    <RecordSheet
      title={edit ? t("recordWindow.edit", { name: t("recordWindow.notes.noteOf", { name: edit.author }) }) : t("recordWindow.notes.new")}
      dirty={dirty}
      busy={busy}
      saveLabel={edit ? t("recordWindow.save") : t("recordWindow.notes.send")}
      canSave={ready}
      onSave={() => { void save(); }}
      onClose={onDone}
      tools={tools}
      status={error ? <>
        {written.note && <span className="text-ink-secondary" data-record-composer-partial="">{t("recordWindow.notes.writtenRest")}</span>}
        <span role="alert" className="text-danger">{error}</span>
      </> : undefined}
      data={edit ? { "data-record-note-edit": "" } : { "data-record-composer": "" }}
      below={withTime ? (
        <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2" data-record-composer-time="">
          <label className="flex items-center gap-2 text-[13px] text-ink-secondary">{t("recordWindow.time.hours")}
            <input type="number" inputMode="decimal" min={0.01} max={24} step="any" value={hours} onChange={(event) => setHours(event.target.value)}
              className="w-24 rounded-lg bg-inset px-2.5 py-1.5 text-[14px] text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" />
          </label>
          <BillingTag billing={billing} onChange={async (next) => setBilling(next)} />
        </div>
      ) : undefined}
    >
      <NoteEditor text={text} onText={setText} placeholder={placeholder} readOnly={written.note} />
    </RecordSheet>
  );
}

export function TicketNotesTab({ detail }: { detail: RecordDetail }) {
  const id = useId();
  const state = detail.section("notes");
  const [filter, setFilter] = useState<Filter>("all");
  const [composing, setComposing] = useState(false);
  const notes = newestFirst(state.page?.lines ?? []);
  const groups: Record<Filter, TicketNote[]> = { discussion: [], internal: [], resolution: [], all: notes };
  for (const note of notes) { const kind = noteKind(note); if (kind) groups[kind].push(note); }
  const canAdd = detail.can("note.add");
  return (
    <div className="flex min-w-0 flex-col gap-3 p-4" data-record-tab-panel="notes">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <PillTabs tabs={FILTERS} tab={filter} onTab={setFilter} ariaLabel={t("recordWindow.notes.filters")} idPrefix={id}
          label={(key) => t(`recordWindow.notes.${key}` as "recordWindow.notes.all")} after={(key) => <PillTabCount count={groups[key].length} />}
          className="gap-y-1" data-record-note-filters="" />
        {canAdd && (
          <button type="button" className={cn(RECORD_ACTION, "ms-auto")} onClick={() => setComposing(true)} aria-haspopup="dialog" data-record-note-new=""><Plus size={14} aria-hidden="true" />{t("recordWindow.notes.new")}</button>
        )}
      </div>
      {composing && <NoteSheet initial={filter === "internal" || filter === "resolution" ? filter : "discussion"} detail={detail} onDone={() => setComposing(false)} />}
      <div role="tabpanel" id={`${id}-panel-${filter}`} aria-labelledby={`${id}-tab-${filter}`} aria-busy={state.loading}>
        {state.error ? <p role="status" className="py-2 text-popover-ink-secondary">{state.error}</p>
          : !state.page ? <p role="status" className="py-2 text-popover-ink-secondary">{t("recordCard.loading")}</p>
          : groups[filter].length ? <ul className="flex min-w-0 flex-col gap-2.5">{groups[filter].map((note, index) => <Note key={note.id ?? `${note.timestamp || note.date}-${index}`} note={note} detail={detail} />)}</ul>
          : <p className="py-2 text-popover-ink-secondary">{t("recordWindow.notes.none")}</p>}
      </div>
    </div>
  );
}
