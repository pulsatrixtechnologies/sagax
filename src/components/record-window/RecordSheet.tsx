// The sheet a record window opens to write (M-20261129-033): a note edited or
// written in the app's one markdown editor, never in a raw field squeezed
// between the rows. It opens INSIDE the record window, never over the app: a
// dimmed layer over the whole window and, centered on it, the frame every
// window of the app wears (DialogFrame, drawn like Settings) at about 80 % of
// the window. It does not move; the window keeps its place and size under it.
// It never goes past the window: at the window's least size (480 x 320) it
// takes the window less 12 px on each side, its title, its controls and its
// Cancel and Save stay on screen, and the text scrolls inside the editor,
// which fills the room the sheet gives it.
//
// Leaving with a change asks first, inside the window (the app's discard
// question, ConfirmDialogCard): Escape, Cancel and the cross alike, and now
// whatever would close the window around the sheet, since a click outside it,
// another record opened in its place or the window's own cross dropped the
// text without a word (RecordSheetHoldContext). The question stays the sheet's
// one, never a second drawn over the app. Tab stays in the sheet; Cmd or
// Ctrl + Enter saves.
//
// The text is the app's one markdown editor (`RecordSheetEditor`); a note with
// no control of its own (a company's, a contact's, another plugin's record's)
// is written whole in `RecordTextSheet`.
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ConfirmDialogCard } from "@/components/ConfirmDialog";
import { RecordMarkdown } from "@/components/RecordMarkdown";
import { MarkdownEditor } from "@/components/markdown/MarkdownEditor";
import { DialogFrame, PILL, PRIMARY_PILL } from "@/components/SettingsPrimitives";
import { t } from "@/lib/i18n";
import { actionFailure, RecordActionRefused, RECORD_IMAGE_TYPES } from "@/lib/record-detail";
import type { RecordDetail } from "@/components/useRecordDetail";
import { RECORD_NOTE_MAX } from "../../../shared/record-actions";

/** Where a record window's sheets open: a node inside its frame (RecordWindow provides it). */
export const RecordSheetHost = createContext<HTMLElement | null>(null);

/** The sheet open in a record window holds its close (M-20261129-033): whatever would close
 * the window (a click outside it, another record opened in its place, its own cross) hands the
 * close to the sheet instead of taking it, so the person is asked before a half-written text is
 * dropped, the same way Escape, Cancel and the sheet's cross already ask. `current` is null
 * while the window has no sheet: its close then goes straight through, as it always did. The
 * asker hears the answer: `closeWindow()` takes the window with the text, `closeWindow(false)`
 * says the text stays, and a window on its way in never opens at all. */
export interface RecordSheetHold {
  current: ((closeWindow: (taken?: boolean) => void) => void) | null;
}

export const RecordSheetHoldContext = createContext<RecordSheetHold | null>(null);

/** The window's side of the hold: `hold` is what its sheet takes, `request` is where the
 * window's close goes (RecordLink hands it to its HoverCard's `guardClose`). */
export function useRecordSheetHold(): { hold: RecordSheetHold; request: (closeWindow: (taken?: boolean) => void) => void } {
  const hold = useRef<RecordSheetHold["current"]>(null);
  const request = useCallback((closeWindow: (taken?: boolean) => void) => {
    const take = hold.current;
    if (take) take(closeWindow);
    else closeWindow();
  }, []);
  return { hold, request };
}

/** What the sheet's editor reads: `leave` goes as Escape does (asked first when something changed), the editor's
 * own Escape; `compact`, a sheet too narrow for the whole toolbar on one row, takes the everyday buttons (More keeps
 * the rest), so the text keeps its room. */
const RecordSheetContext = createContext({
  leave: () => {},
  compact: false,
  saving: false,
  setUploading: (_value: boolean) => {},
  setImageError: (_value: string) => {},
});
export const useRecordSheet = () => useContext(RecordSheetContext);

/** Under this width the editor's whole toolbar takes two rows. */
const COMPACT_BELOW = 640;

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/** The editor's writing area fills what the sheet's body gives it: the room of `slot` less the editor's own toolbar
 * and status line, handed to MarkdownEditor's `fillModal` as `--bot-modal-fill`. No layout (a test): its least height.
 * Says whether the sheet is narrow (the editor's compact toolbar). */
function useEditorFill(slot: RefObject<HTMLElement | null>): boolean {
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const node = slot.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (node.clientWidth) setCompact(node.clientWidth < COMPACT_BELOW);
      const editor = node.querySelector<HTMLElement>(".markdown-editor");
      const content = editor ? [...editor.children].find((child): child is HTMLElement => child instanceof HTMLElement && (child.matches(".markdown-editor-surface, .markdown-editor-preview") || Boolean(child.querySelector(".markdown-editor-surface")))) : undefined;
      if (!editor || !content) return;
      const room = Math.max(0, Math.floor(node.clientHeight - (editor.offsetHeight - content.offsetHeight)));
      if (node.style.getPropertyValue("--bot-modal-fill") !== `${room}px`) node.style.setProperty("--bot-modal-fill", `${room}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    // the editor's toolbar and status line change with it (its chunk arrives, Preview, the count shows)
    const editor = node.querySelector(".markdown-editor");
    if (editor) observer.observe(editor);
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(measure);
    mutations?.observe(node, { childList: true, subtree: true });
    return () => { observer.disconnect(); mutations?.disconnect(); };
  }, [slot]);
  return compact;
}

export interface RecordSheetProps {
  title: string;
  /** what was typed differs from what the sheet opened with: leaving asks first */
  dirty: boolean;
  /** a write is on its way: nothing closes the sheet */
  busy?: boolean;
  saveLabel: string;
  /** Save can be pressed (the text is there, the time reads) */
  canSave: boolean;
  onSave: () => void;
  /** the sheet goes (asked first when `dirty`) */
  onClose: () => void;
  /** at the left of Cancel and Save, as the note's zone had them: the kind of note, a file, time with it */
  tools?: ReactNode;
  /** beside the tools: a failure, a write half done */
  status?: ReactNode;
  /** the editor, which takes the room the sheet has */
  children: ReactNode;
  /** under the editor (the time added with a note) */
  below?: ReactNode;
  /** data-* hooks for the frame */
  data?: Record<`data-${string}`, string>;
}

export function RecordSheet({ title, dirty, busy: saving = false, saveLabel, canSave, onSave, onClose, tools, status, children, below, data }: RecordSheetProps) {
  const host = useContext(RecordSheetHost);
  const titleId = useId();
  const frame = useRef<HTMLDivElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const compact = useEditorFill(slot);
  const [asking, setAsking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [imageError, setImageError] = useState("");
  const busy = saving || uploading;
  const hold = useContext(RecordSheetHoldContext);
  const latest = useRef({ dirty, busy, onClose, asking });
  latest.current = { dirty, busy, onClose, asking };

  // the opener (the note's pencil, New note) gets the focus back when the sheet goes: read as the sheet
  // first draws, before the editor takes the focus
  const [opener] = useState(() => typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null);
  useEffect(() => () => { if (opener?.isConnected) opener.focus({ preventScroll: true }); }, [opener]);
  useEffect(() => { if (asking) keep.current?.focus(); }, [asking]);

  // the close the window itself asked for, kept while its question is up: the answer then drops
  // the window with the text, which is what the click outside it meant, or refuses it
  const windowClose = useRef<((taken?: boolean) => void) | null>(null);

  /** the sheet goes, asked first when its text changed. `closeWindow` comes from the window
   * (a click outside it, another record opened in its place, its cross): the answer then takes
   * the whole window, not the sheet alone, and says so (`false` when the text stays). */
  const requestClose = (closeWindow?: (taken?: boolean) => void) => {
    const now = latest.current;
    // a write on its way, or the question already up: nothing happens, never a second question,
    // and whoever asked is refused now, not left waiting on a question that is not theirs
    if (now.busy || now.asking) {
      closeWindow?.(false);
      return;
    }
    if (!now.dirty) { (closeWindow ?? now.onClose)(); return; }
    windowClose.current = closeWindow ?? null;
    setAsking(true);
  };
  /** the sheet's own ways out (its cross, Cancel, Escape, the editor's Escape): never an event */
  const sheetLeave = () => requestClose();
  const backToText = () => {
    const closeWindow = windowClose.current;
    windowClose.current = null;
    setAsking(false);
    // the window asked, the answer is to keep the text: the window stays, and the record that
    // came to take its place, if that was the ask, never opens
    closeWindow?.(false);
    requestAnimationFrame(() => frame.current?.querySelector<HTMLElement>(".cm-content, textarea, [data-record-sheet-focus]")?.focus());
  };
  const discard = () => {
    const closeWindow = windowClose.current;
    windowClose.current = null;
    setAsking(false);
    if (!closeWindow) { latest.current.onClose(); return; }
    // the window goes with the sheet: it must not be held for a second question on the way out
    if (hold) hold.current = null;
    closeWindow();
  };
  // while the sheet is open it holds the window's close, so everything that would close the
  // window is asked the same way, inside the window (M-20261129-033)
  const leaving = useRef(requestClose);
  leaving.current = requestClose;
  useEffect(() => {
    if (!hold) return;
    const take = (closeWindow: (taken?: boolean) => void) => leaving.current(closeWindow);
    hold.current = take;
    return () => { if (hold.current === take) hold.current = null; };
  }, [hold]);

  const onKeyDownCapture = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // Cmd or Ctrl + Enter saves, before the editor takes it as a new line
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !asking) {
      event.preventDefault();
      event.stopPropagation();
      if (canSave && !busy) onSave();
    }
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      // something inside took it (a menu of the sheet closing, a word being composed)
      if (event.defaultPrevented || event.nativeEvent.isComposing) return;
      // the window stays open: Escape leaves the question, else the sheet
      event.preventDefault();
      event.stopPropagation();
      if (asking) backToText();
      else requestClose();
      return;
    }
    if (event.key !== "Tab") return;
    // Tab goes round the sheet (or its question), never to the window under it
    const box = asking ? question.current : frame.current;
    const items = [...(box?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((item) => item.tabIndex >= 0);
    event.stopPropagation();
    if (!items.length) { event.preventDefault(); return; }
    const first = items[0]!, last = items[items.length - 1]!;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !box?.contains(active))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (active === last || !box?.contains(active))) { event.preventDefault(); first.focus(); }
  };

  const sheet = (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-black/50 p-3 transition-opacity duration-base ease-out-quint starting:opacity-0 motion-reduce:transition-none"
      data-record-sheet-layer=""
      data-record-window-nodrag=""
      onKeyDownCapture={onKeyDownCapture}
      onKeyDown={onKeyDown}
    >
      <DialogFrame
        titleId={titleId}
        title={title}
        frameRef={frame}
        width="xxl"
        // about 80 % of the window, never past it, never so small the editor has no room
        className="h-[min(calc(100%-24px),max(80%,300px))] max-h-none w-[min(calc(100%-24px),max(80%,440px))] max-w-none"
        closeLabel={t("common.close")}
        onClose={sheetLeave}
        closeDisabled={busy}
        frameProps={{ "data-record-sheet": "", "aria-busy": busy || undefined, ...data }}
        footerDivider
        footer={
          <>
            {(tools || status || uploading || imageError) && <span className="me-auto flex min-w-0 flex-wrap items-center gap-2 text-[13px] leading-[18px]" data-record-sheet-tools="">{tools}{status}
              {uploading && <span role="status">{t("composer.placeholder.attaching")}</span>}
              {imageError && <span role="alert" className="text-danger">{imageError}</span>}
            </span>}
            <button type="button" className={PILL} onClick={sheetLeave} disabled={busy} data-record-sheet-cancel="">{t("recordWindow.cancel")}</button>
            <button type="button" className={PRIMARY_PILL} onClick={onSave} disabled={!canSave || busy} data-record-sheet-save="">{saveLabel}</button>
          </>
        }
      >
        <div ref={slot} className="flex min-h-0 flex-1 flex-col" data-record-sheet-editor="">
          <RecordSheetContext.Provider value={{ leave: sheetLeave, compact, saving, setUploading, setImageError }}>{children}</RecordSheetContext.Provider>
        </div>
        {below}
      </DialogFrame>
      {asking && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/30 p-3" data-record-sheet-discard=""
          onMouseDown={(event) => { if (event.target === event.currentTarget) backToText(); }}>
          <ConfirmDialogCard
            ref={question}
            cancelRef={keep}
            open
            title={t("confirm.discard.title")}
            body={t("confirm.discard.body")}
            confirmLabel={t("confirm.discard.action")}
            onCancel={backToText}
            onConfirm={discard}
          />
        </div>
      )}
    </div>
  );
  return host ? createPortal(sheet, host) : sheet;
}

type RecordSheetDetail = Pick<RecordDetail, "can" | "attachImage" | "readImage">;

/** The text in the sheet: the app's one markdown editor, filling the sheet, its Escape the sheet's. Plain Markdown in,
 * the same out: the editor adds no escape. */
export function RecordSheetEditor({ value, onChange, placeholder, readOnly, detail, maxLength = RECORD_NOTE_MAX }: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  readOnly?: boolean;
  maxLength?: number;
  detail?: RecordSheetDetail;
}) {
  const { leave, compact, saving, setUploading, setImageError } = useRecordSheet();
  const attach = detail?.can("attachment.add") ? detail.attachImage : undefined;
  const upload = async (files: File[], space: number) => {
    if (!attach) return "";
    setImageError("");
    setUploading(true);
    const links: string[] = [];
    try {
      for (const file of files) {
        if (!RECORD_IMAGE_TYPES.includes(file.type)) throw new RecordActionRefused(t("recordWindow.notes.imageType"));
        const separator = links.length ? "\n\n" : "";
        if (space <= separator.length) throw new RecordActionRefused(t("recordWindow.notes.imageTooLong"));
        const link = await attach(file);
        if (separator.length + link.length > space) throw new RecordActionRefused(t("recordWindow.notes.imageTooLong"));
        links.push(link);
        space -= separator.length + link.length;
      }
    } catch (failure) {
      setImageError(actionFailure(failure));
    } finally {
      setUploading(false);
    }
    return links.join("\n\n");
  };
  return (
    <MarkdownEditor value={value} onChange={onChange} onEscape={leave} ariaLabel={t("recordWindow.notes.text")} placeholder={placeholder}
      maxLength={maxLength} minHeight={64} fillModal compact={compact} autoFocus readOnly={readOnly || saving} dataField="record-note"
      images={attach ? { accept: RECORD_IMAGE_TYPES.join(","), label: t("recordWindow.notes.addImage"), upload } : undefined}
      renderPreview={(text) => <RecordMarkdown text={text} readImage={detail?.readImage} />} />
  );
}

/** A note with no control of its own (a company's, a contact's, another plugin's record's), edited or written whole
 * in the sheet: `save` writes it, the sheet goes once it is written and stays, saying why, when it is not. */
export function RecordTextSheet({ title, initial = "", saveLabel, placeholder, save, onClose, data, detail }: {
  title: string;
  initial?: string;
  saveLabel: string;
  placeholder?: string;
  detail?: RecordSheetDetail;
  save: (text: string) => Promise<void>;
  onClose: () => void;
  data?: Record<`data-${string}`, string>;
}) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready = text.trim().length > 0;
  const write = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      await save(text);
      onClose();
    } catch (failure) {
      setError(actionFailure(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <RecordSheet title={title} dirty={text !== initial} busy={busy} saveLabel={saveLabel} canSave={ready} onSave={() => { void write(); }} onClose={onClose}
      status={error ? <span role="alert" className="text-danger">{error}</span> : undefined} data={data}>
      <RecordSheetEditor value={text} onChange={setText} placeholder={placeholder} detail={detail} />
    </RecordSheet>
  );
}
