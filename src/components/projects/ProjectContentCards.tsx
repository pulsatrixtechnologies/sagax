// A project's Instructions and Files cards (D-20261216-056 A, E5 A). The
// instructions open in place, in the card, with their size against the
// budget (a rule set's: they load every turn of the project); the files are a
// list with a drop zone and Add. Both read GET .../content and write the
// project's own routes (src/lib/project-view.ts); each change comes back
// with the bot, so the summary on every device follows.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { FileText, FolderOpen, Plus, Trash2, Upload, type LucideIcon } from "lucide-react";

import { useStoreDispatch } from "@/state/store-selector";
import { CARD_GUARD_MS } from "@/lib/card-guard";
import { cn } from "@/lib/cn";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { t } from "@/lib/i18n";
import { addProjectFile, loadProjectContent, projectFileUrl, removeProjectFile, saveProjectInstructions, type ProjectContent } from "@/lib/project-view";
import type { ProjectFolder } from "@/lib/projects";
import { readableError } from "@/lib/plain-error";
import { formatBytes } from "../../../shared/format-bytes";
import { activeLocale } from "@/lib/i18n";
import { ProfileCard } from "../profile-card";
import { FIELD, PILL, PRIMARY_PILL } from "../SettingsPrimitives";

const CARD = "rounded-[14px] border-[0.5px] border-border bg-card px-4 py-3.5";
const SMALL = "min-h-[30px] px-2.5 text-[12.5px]";

export function ProjectCard({ id, icon: Icon, title, children }: { id: string; icon: LucideIcon; title: string; children: ReactNode }) {
  // Grok Bot: the bot panel's section, a grey label over a borderless card
  if (useInterfaceLayout().projectPages === "conversation") {
    return (
      // takes the focus when the panel is opened on this section
      <div data-project-card-section={id} role="group" aria-label={title} tabIndex={-1} className="min-w-0 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
        <ProfileCard title={title} groupId={`project.${id}`}><div className="px-4 py-3">{children}</div></ProfileCard>
      </div>
    );
  }
  return (
    <section data-project-card-section={id} aria-label={title} tabIndex={-1} className={cn(CARD, "outline-none focus-visible:ring-2 focus-visible:ring-accent/60")}>
      <h2 className="flex items-center gap-2 pb-2 text-[13.5px] font-medium text-ink"><Icon size={14} className="text-ink-secondary" aria-hidden="true" />{title}</h2>
      {children}
    </section>
  );
}

/** "1,2 Ko / 12 Ko" ("1.2 KB / 12 KB"): the instructions' size against what
 * a turn loads, in French units and the decimal comma (#10224). Pure. */
export function instructionsSize(bytes: number, maxBytes: number): string {
  const locale = activeLocale();
  return `${formatBytes(bytes, locale)} / ${formatBytes(maxBytes, locale)}`;
}

/** The project's content, loaded again whenever its summary changes. */
function useProjectContent(botId: string, project: ProjectFolder) {
  const [content, setContent] = useState<ProjectContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stamp = project.project?.updatedAt ?? 0;
  useEffect(() => {
    // an answer overtaken by a newer read is not what is saved
    let stale = false;
    loadProjectContent(botId, project.id).then((next) => { if (!stale) { setContent(next); setError(null); } }, (failure) => { if (!stale) setError(readableError(failure)); });
    return () => { stale = true; };
  }, [botId, project.id, stamp]);
  return { content, setContent, error };
}

/** The instructions being written: the text, the saved text it started from, and the newer saved text when they changed
 * somewhere else meanwhile. */
type Draft = { text: string; base: string; theirs?: string };
/** By project, out of the card: closing the panel, leaving the page or a save still on its way loses no word. */
const drafts = new Map<string, Draft>();
const draftListeners = new Set<() => void>();
const watchDrafts = (listener: () => void) => { draftListeners.add(listener); return () => { draftListeners.delete(listener); }; };
function holdDraft(key: string, next: Draft | null) {
  if (next) drafts.set(key, next);
  else drafts.delete(key);
  for (const listener of draftListeners) listener();
}

/** What is saved was read again. An editor nobody typed in follows it; one with words of its own keeps them and says so. */
function followSaved(key: string, saved: string) {
  const draft = drafts.get(key);
  if (!draft) return;
  if (draft.text === draft.base || draft.text === saved) {
    if (saved !== draft.base) holdDraft(key, { text: saved, base: saved });
  } else if (saved === draft.base) {
    if (draft.theirs !== undefined) holdDraft(key, { text: draft.text, base: draft.base });
  } else if (saved !== draft.theirs) holdDraft(key, { ...draft, theirs: saved });
}

/** Told once the card has its content, or knows it cannot have it: until then its height is not the final one. */
function useLoaded(loaded: boolean, onLoaded?: () => void) {
  useEffect(() => { if (loaded) onLoaded?.(); }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Whether a press answers `notice`: one begun before the notice was on screen, or just as it
 * appeared, was meant for what the button said until then (#11462). */
function usePressAnswers(notice: string | undefined) {
  const shownAt = useRef(Infinity);
  const pressedAt = useRef<number | null>(null);
  useEffect(() => {
    shownAt.current = Infinity;
    if (notice === undefined) return;
    const frame = requestAnimationFrame(() => { shownAt.current = performance.now(); });
    return () => cancelAnimationFrame(frame);
  }, [notice]);
  const begin = () => { pressedAt.current = performance.now(); };
  const forget = () => { pressedAt.current = null; };
  return {
    press: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0) return;
        begin();
        // let go beside the button, or taken over by a scroll: no click follows. Leaving the
        // button is not the end: a mouse can come back, and a finger leaves before its click.
        const button = event.currentTarget;
        const end = new AbortController();
        window.addEventListener("pointercancel", () => { end.abort(); forget(); }, { capture: true, signal: end.signal });
        window.addEventListener("pointerup", ({ clientX: x, clientY: y }) => {
          end.abort();
          const box = button.getBoundingClientRect();
          if (x < box.left || x > box.right || y < box.top || y > box.bottom) forget();
        }, { capture: true, signal: end.signal });
      },
      onKeyDown: (event: KeyboardEvent) => {
        // Enter held clicks at each repeat: the same press, which cannot answer twice
        if (event.repeat && event.key === "Enter") event.preventDefault();
        if (!event.repeat && (event.key === "Enter" || event.key === " ")) begin();
      },
      onBlur: forget,
    },
    answers: () => {
      const begun = pressedAt.current ?? performance.now();
      pressedAt.current = null;
      return notice === undefined || begun - shownAt.current >= CARD_GUARD_MS;
    },
  };
}

export function ProjectInstructionsCard({ botId, project, write, onLoaded }: { botId: string; project: ProjectFolder; /** "Add instructions" was pressed, a new object each time: the editor opens as soon as the project is read, when it has none. */ write?: object; onLoaded?: () => void }) {
  const dispatch = useStoreDispatch();
  const { content, setContent, error } = useProjectContent(botId, project);
  const key = `${botId}:${project.id}`;
  const draft = useSyncExternalStore(watchDrafts, () => drafts.get(key) ?? null, () => null);
  const text = draft?.text ?? null;
  // the editor takes the focus when the person asks to write, never because a held draft is drawn again
  const [editing, setEditing] = useState(false);
  useLoaded(Boolean(content || error), onLoaded);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const instructions = content?.instructions;
  useEffect(() => { if (content) followSaved(key, content.instructions.text); }, [key, content]);
  // an editor nobody typed in is not kept past the card
  useEffect(() => () => { const left = drafts.get(key); if (left && left.text === left.base) holdDraft(key, null); }, [key]);
  const written = useRef<object>(undefined);
  useEffect(() => {
    if (!write || !instructions || written.current === write) return;
    written.current = write;
    if (!instructions.text.trim() && !drafts.has(key)) holdDraft(key, { text: instructions.text, base: instructions.text });
  }, [key, write, instructions]);
  // Save and Cancel leave with the editor: the focus goes to Edit, so the keyboard keeps its place and Escape its panel.
  const card = useRef<HTMLDivElement>(null);
  const open = draft !== null;
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    if (!closed || (document.activeElement && document.activeElement !== document.body)) return;
    const edit = card.current?.querySelector<HTMLButtonElement>("[data-project-instructions-edit]:not([disabled])");
    (edit ?? card.current?.closest<HTMLElement>("[data-project-card-section]"))?.focus({ preventScroll: true });
  }, [open]);
  const maxBytes = instructions?.maxBytes ?? 12_000;
  const bytes = text === null ? instructions?.bytes ?? project.project?.instructions?.bytes ?? 0 : new TextEncoder().encode(text).length;
  const over = bytes > maxBytes;
  const { press, answers } = usePressAnswers(draft?.theirs);
  const save = async () => {
    if (!draft || over || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      // changed somewhere else and not shown yet: the person chooses first
      const latest = await loadProjectContent(botId, project.id);
      if (![draft.text, draft.base, draft.theirs].includes(latest.instructions.text)) {
        setContent(latest);
        followSaved(key, latest.instructions.text);
        return;
      }
      const saved = await saveProjectInstructions(dispatch, botId, project.id, draft.text);
      setContent((current) => current && { ...current, instructions: saved });
      // the card may have closed and opened again meanwhile: words typed since then stay
      const now = drafts.get(key);
      if (now) holdDraft(key, now.text === draft.text ? null : { text: now.text, base: saved.text });
    } catch (failure) {
      setSaveError(readableError(failure));
    } finally {
      setSaving(false);
    }
  };
  const size = <span data-project-instructions-size="" className={cn("text-[12px]", over ? "text-danger" : "text-ink-tertiary")}>{instructionsSize(bytes, maxBytes)}</span>;
  return (
    <ProjectCard id="instructions" icon={FileText} title={t("projects.instructions")}>
      {!draft ? (
        <div ref={card}>
          {instructions?.text.trim()
            ? <p data-project-instructions-preview="" className="line-clamp-4 whitespace-pre-line text-[12.5px] leading-5 text-ink-secondary">{instructions.text.trim()}</p>
            : <p className="text-[12.5px] leading-5 text-ink-secondary">{content || error ? t("projects.instructions.empty") : t("projects.loading")}</p>}
          {error && <p role="alert" className="mt-1 text-[12px] text-danger">{error}</p>}
          <div className="mt-2 flex items-center gap-2">
            <button type="button" data-project-instructions-edit="" disabled={!content} onClick={() => { const saved = instructions?.text ?? ""; setEditing(true); holdDraft(key, { text: saved, base: saved }); }} className={cn(PILL, SMALL)}>{t("projects.instructions.edit")}</button>
            {size}
          </div>
        </div>
      ) : (
        <>
          <textarea data-project-instructions-editor="" autoFocus={Boolean(write) || editing} rows={8} value={draft.text} readOnly={saving} aria-label={t("projects.instructions")}
            placeholder={t("projects.instructions.placeholder")} onChange={(event) => holdDraft(key, { ...draft, text: event.target.value })}
            className={cn(FIELD, "min-h-[150px] resize-y p-3 font-mono text-[12.5px] leading-5")} />
          {over && <p role="alert" data-project-instructions-over="" className="mt-1 text-[12px] text-danger">{t("projects.instructions.over")}</p>}
          {draft.theirs !== undefined && (
            <div role="alert" data-project-instructions-conflict="" className="mt-1 text-[12px] leading-[18px] text-ink">
              {t("projects.instructions.conflict")}
              <p className="mt-1 max-h-[120px] overflow-y-auto whitespace-pre-line border-l-2 border-border pl-2 text-ink-secondary">{draft.theirs.trim() || t("projects.instructions.empty")}</p>
            </div>
          )}
          {saveError && <p role="alert" className="mt-1 text-[12px] text-danger">{saveError}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {/* not disabled while it saves: a disabled button drops the focus, and Escape with it */}
            <button type="button" data-project-instructions-save="" disabled={over} aria-disabled={saving || undefined} {...press} onClick={() => { if (answers()) void save(); }} className={cn(PRIMARY_PILL, SMALL, "aria-disabled:opacity-50")}>{t(draft.theirs === undefined ? "common.save" : "projects.instructions.saveMine")}</button>
            <button type="button" data-project-instructions-cancel="" disabled={saving} onClick={() => { holdDraft(key, null); setSaveError(null); }} className={cn(PILL, SMALL)}>{t(draft.theirs === undefined ? "common.cancel" : "projects.instructions.useSaved")}</button>
            <span className="ml-auto">{size}</span>
          </div>
        </>
      )}
    </ProjectCard>
  );
}

export function ProjectFilesCard({ botId, project, onLoaded }: { botId: string; project: ProjectFolder; onLoaded?: () => void }) {
  const dispatch = useStoreDispatch();
  const { content, error } = useProjectContent(botId, project);
  useLoaded(Boolean(content || error), onLoaded);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const add = async (files: readonly File[]) => {
    if (!files.length) return;
    setBusy(true);
    setFailure(null);
    try {
      for (const file of files) await addProjectFile(dispatch, botId, project.id, file);
    } catch (problem) {
      setFailure(readableError(problem));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (name: string) => {
    setBusy(true);
    setFailure(null);
    try {
      await removeProjectFile(dispatch, botId, project.id, name);
    } catch (problem) {
      setFailure(readableError(problem));
    } finally {
      setBusy(false);
    }
  };
  const files = content?.files ?? [];
  return (
    <ProjectCard id="files" icon={FolderOpen} title={t("projects.files")}>
      {files.length > 0 && (
        <ul data-project-files="" className="-mx-1 flex flex-col">
          {files.map((file) => (
            <li key={file.name} data-project-file={file.name} className="group flex min-w-0 items-center gap-2 rounded-md px-1 py-1 text-[13px] text-ink hover:bg-hover">
              <FileText size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
              <a href={projectFileUrl(botId, file.path)} download={file.name} className="min-w-0 flex-1 truncate hover:underline" title={file.path}>{file.name}</a>
              <span className="shrink-0 text-[12px] text-ink-tertiary">{formatBytes(file.bytes, activeLocale())}</span>
              <button type="button" disabled={busy} aria-label={t("projects.files.remove", { name: file.name })} title={t("projects.files.remove", { name: file.name })} onClick={() => void remove(file.name)}
                className="flex size-6 shrink-0 items-center justify-center rounded text-ink-tertiary opacity-0 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100 touch:opacity-100 disabled:opacity-40"><Trash2 size={13} aria-hidden="true" /></button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
      {failure && <p role="alert" className="text-[12px] text-danger">{failure}</p>}
      <div data-project-files-drop="" data-dragging={dragging ? "" : undefined}
        onDragOver={(event) => { if (!event.dataTransfer.types.includes("Files")) return; event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => { event.preventDefault(); setDragging(false); void add(Array.from(event.dataTransfer.files)); }}
        className={cn("mt-2 flex items-center justify-center gap-2 rounded-[12px] border border-dashed px-3 py-4 text-[12.5px] text-ink-secondary", dragging ? "border-accent bg-hover" : "border-border")}>
        <Upload size={14} aria-hidden="true" />{t("projects.files.drop")}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button type="button" data-project-files-add="" disabled={busy} onClick={() => input.current?.click()} className={cn(PILL, SMALL, "gap-1.5")}><Plus size={13} aria-hidden="true" />{t("common.add")}</button>
        {busy && <span className="text-[12px] text-ink-tertiary">{t("projects.files.busy")}</span>}
      </div>
      <input ref={input} type="file" multiple hidden onChange={(event) => { void add(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
    </ProjectCard>
  );
}
