import { BookOpen, ChevronRight, Eye, FileText, Plus, Puzzle, Terminal, X } from "lucide-react";
import { createContext, useContext, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { skillScanWarningText } from "@/lib/skill-scan-warning";
import { viewerBotsReadOnly } from "@/lib/viewer";
import { useStoreFields } from "@/state/store-selector";
import { BotPageModal } from "../bot-profile/BotPageModal";
import { PILL, PLAIN_CARD, PRIMARY_PILL } from "../SettingsPrimitives";
import { useBotEditor } from "./BotEditorContext";
import { readExtension, type ExtensionFolder } from "./extension-folder";
import { readSkillFrontmatter } from "../../../shared/skill-md";
import { SkillUpload, sendSkillUpload, uploadErrorText, type UploadPreviewItem } from "./SkillUpload";

type Review = ExtensionFolder & { items: UploadPreviewItem[] };

// Both Skills views share one pending folder for the life of this bot page.
// The dialog itself only opens on the surface the person interacted with.
function usePendingExtension() {
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  return { review, setReview, busy, setBusy };
}

const PendingExtension = createContext<ReturnType<typeof usePendingExtension> | null>(null);

export function ExtensionReviewProvider({ children }: { children: ReactNode }) {
  const state = usePendingExtension();
  return <PendingExtension.Provider value={state}>{children}</PendingExtension.Provider>;
}

const PendingRow = createContext<ReactNode>(null);

export function ExtensionPendingRow() {
  return useContext(PendingRow);
}

export function ExtensionDrop({ botId, refresh, children, card = false, pickRef, disabled }: {
  botId: string;
  refresh: () => Promise<void>;
  children: ReactNode;
  card?: boolean;
  pickRef?: MutableRefObject<(() => void) | null>;
  disabled?: boolean;
}) {
  const { request } = useBotEditor();
  const readOnly = viewerBotsReadOnly(useStoreFields("config").config);
  const localPicker = useRef<(() => void) | null>(null);
  const picker = pickRef ?? localPicker;
  const dropRef = useRef<((files: File[]) => void) | null>(null);
  const local = usePendingExtension();
  const { review, setReview, busy, setBusy } = useContext(PendingExtension) ?? local;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");

  const blocked = readOnly || disabled || busy;

  async function preview(entry: FileSystemEntry | null) {
    setBusy(true);
    setError("");
    try {
      const folder = await readExtension(entry);
      const items = folder.upload.files?.length
        ? (await sendSkillUpload(request, botId, "preview", [folder.upload], true)).items
        : [];
      setReview({ ...folder, items });
      setOpen(true);
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(false);
    }
  }

  function clear() {
    setReview(null);
    setOpen(false);
    setError("");
  }

  async function add(folder: Review) {
    if (folder.limitError) return;
    setBusy(true);
    setError("");
    try {
      const result = await sendSkillUpload(request, botId, "install", [folder.upload], true);
      clear();
      if (result.errors?.length) setError(result.errors.join(", "));
      await refresh();
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={card ? PLAIN_CARD : "flex flex-col gap-3"}
      data-instructions-skills={card ? undefined : ""}
      data-settings-surface={card ? "" : undefined}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = blocked ? "none" : "copy";
      }}
      onDrop={event => {
        event.preventDefault();
        event.stopPropagation();
        if (blocked) return;
        const entries = Array.from(event.dataTransfer.items ?? []).filter(item => item.kind === "file");
        const roots = entries.map(item => item.webkitGetAsEntry?.());
        if (!roots.some(root => root?.isDirectory)) {
          const files = Array.from(event.dataTransfer.files ?? []);
          const loose = files.length ? files : entries.map(item => item.getAsFile?.()).filter((file): file is File => !!file);
          if (loose.length && (!entries.length || loose.length === entries.length)) {
            setError("");
            dropRef.current?.(loose);
            return;
          }
          if (entries.length || event.dataTransfer.types?.includes("Files")) picker.current?.();
          return;
        }
        if (review) setOpen(true);
        else void preview(roots.length === 1 ? roots[0]! : null);
      }}
    >
      {!readOnly && busy && !review && <span role="status">{t("botPanel.skills.upload.reading")}</span>}
      {!readOnly && <SkillUpload botId={botId} pickRef={picker} dropRef={dropRef} hideButton
        className={card ? "px-4 py-2.5" : ""} disabled={disabled || busy} onAdded={() => void refresh()} />}
      {!readOnly && open && review && <ExtensionModal review={review} busy={busy} disabled={disabled} error={error}
        close={() => { if (!busy) setOpen(false); }} decline={clear} add={() => void add(review)} />}
      {!readOnly && !open && error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
      <PendingRow.Provider value={!readOnly && review && (
        <button type="button" data-extension-pending="" onClick={() => setOpen(true)}
          className="flex items-center gap-3 rounded-xl bg-accent/10 px-3 py-2 text-left ring-1 ring-inset ring-accent/30">
          <Puzzle size={18} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-medium">{review.name}</span>
            <span className="block text-[12px] text-ink-secondary">{t("extension.waiting")}</span>
          </span>
          <span className="flex items-center gap-1 rounded-full bg-warning/10 px-2 py-1 text-[12px] text-warning">
            <Eye size={13} />{t("extension.pending")}
          </span>
        </button>
      )}>{children}</PendingRow.Provider>
    </div>
  );
}

function ExtensionModal({ review, busy, disabled, error, close, decline, add }: {
  review: Review;
  busy: boolean;
  disabled?: boolean;
  error: string;
  close: () => void;
  decline: () => void;
  add: () => void;
}) {
  const { items, commands, skipped } = review;
  const [page, setPage] = useState(0);
  const pageSize = 50;
  const start = page * pageSize;
  const remaining = skipped.length - start - pageSize;
  const skills = items.flatMap(item => item.skills);
  const errors = items.flatMap(item => item.errors.map(issue => uploadErrorText(item, issue)));
  if (review.limitError) errors.push(review.limitError);
  if (!items.length) errors.push(t("extension.empty"));
  const counts = [
    [skills.length, t(skills.length === 1 ? "extension.skill" : "extension.skills")],
    [commands.length, t(commands.length === 1 ? "extension.command" : "extension.commands")],
    [skipped.length, t(skipped.length === 1 ? "extension.file" : "extension.files")],
  ] as const;
  return (
    <BotPageModal id="extension" size="wide" title={<span className="line-clamp-2 break-all" title={review.name}>{review.name}</span>}
      description={<span className="line-clamp-2 break-all">{[t("extension.title"), ...review.info].join(" · ")}</span>}
      onClose={close}
      footer={<>
        <span className="mr-auto hidden text-[12px] text-ink-secondary sm:block">{t("extension.choice")}</span>
        <button type="button" className={PILL} disabled={busy} onClick={decline}><X size={14} />{t("botProfile.review.decline")}</button>
        <button type="button" className={PRIMARY_PILL} disabled={disabled || busy || !!errors.length || !skills.length || skills.some(skill => !skill.text)} onClick={add}>
          <Plus size={14} />{busy ? t("botPanel.skills.upload.adding") : skills.length === 1 ? t("extension.addOne") : t("extension.add", { count: skills.length })}
        </button>
      </>}
    >
      <div className="flex flex-col gap-4 text-[13px] [overflow-wrap:anywhere]">
        {/* Paths may break anywhere; a count's label keeps its words whole at phone width. */}
        <div data-extension-counts="" className="grid grid-cols-3 gap-2 [overflow-wrap:normal] sm:gap-3">
          {counts.map(([count, label]) => <div key={label} className="rounded-xl bg-card px-2 py-2 sm:px-3">
            <b className="block text-[24px] font-medium tabular-nums">{count}</b>
            <span className="text-ink-secondary">{label}</span>
          </div>)}
        </div>
        {[...errors, error].filter(Boolean).map((message, i) => <p key={i} role="alert" className="text-danger">{message}</p>)}
        {skills.length > 0 && <section>
          <h3 className="mb-2 text-ink-secondary">{t("extension.read")}</h3>
          <div className={PLAIN_CARD}>
            {skills.map((skill, i) => (
              <details key={skill.name} open={i === 0} className="group px-4">
                <summary className="flex cursor-pointer list-none items-center gap-3 py-2">
                  <BookOpen size={16} className="shrink-0 text-ink-secondary" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-medium">{skill.name}</span>
                    <span className="block text-ink-secondary">{skill.description}</span>
                    {skill.warnings.length > 0 && <span className="block text-warning">{skill.warnings.map(skillScanWarningText).join(" · ")}</span>}
                  </span>
                  <ChevronRight size={15} className="shrink-0 group-open:rotate-90" />
                </summary>
                <SkillText text={skill.text ?? ""} />
              </details>
            ))}
          </div>
        </section>}
        {(commands.length > 0 || skipped.length > 0) && <div className={PLAIN_CARD}>
          {commands.map(command => <details key={command.name} className="px-4">
            <summary className="flex cursor-pointer items-center gap-3 py-2">
              <Terminal size={16} className="shrink-0" /><code className="min-w-0 flex-1">{command.name}</code>
              <span className="text-ink-secondary">{t("extension.command")}</span><ChevronRight size={15} />
            </summary>
            <div className="mb-2 whitespace-pre-wrap rounded-lg bg-inset p-3">{command.text}</div>
          </details>)}
          {skipped.length > 0 && <section className="px-4 py-2">
            <h3 className="flex items-center gap-2 text-ink-secondary"><FileText size={16} />{t("extension.skipped")}</h3>
            <ul key={page} className="my-2 max-h-36 overflow-y-auto">
              {skipped.slice(start, start + pageSize).map(path => <li key={path}><bdi>{path}</bdi></li>)}
            </ul>
            {skipped.length > pageSize && <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" className={PILL} disabled={!page} onClick={() => setPage(page - 1)}>{t("pdf.previousPage")}</button>
              <span aria-live="polite">{start + 1} - {Math.min(start + pageSize, skipped.length)} / {skipped.length}</span>
              <button type="button" data-extension-next="" className={PILL} disabled={remaining <= 0}
                onClick={() => setPage(page + 1)}>{t("model.showMoreCount", { count: Math.max(0, remaining) })}</button>
            </div>}
          </section>}
        </div>}
      </div>
    </BotPageModal>
  );
}

function SkillText({ text }: { text: string }) {
  const parsed = readSkillFrontmatter(text);
  // The blank lines a file keeps around its instructions are not part of what the person reads.
  const body = parsed?.body.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
  return <>
    <pre className="mb-2 whitespace-pre-wrap rounded-lg bg-inset p-3 font-sans leading-5">{body || text}</pre>
    {parsed && body && <details className="mb-2">
      <summary className="cursor-pointer text-ink-secondary">{t("extension.metadata")}</summary>
      <code className="whitespace-pre-wrap">{text.slice(0, text.length - parsed.body.length)}</code>
    </details>}
  </>;
}
