import { Download, ChevronRight, MapPin } from "lucide-react";
import { useCallback, useEffect, useMemo, useLayoutEffect, useRef, useState } from "react";
import { fileExtension, sortFiles, threadFileUrl, type ThreadFile } from "@/lib/chat-files";
import { downloadBlob } from "@/lib/diagram-view";
import { filePreviewKind, loadTextPreview } from "@/lib/file-preview";
import { plainPreviewText } from "@/lib/plain-preview";
import { dateFieldLocale, t } from "@/lib/i18n";
import { libraryFileKind, libraryKindLabel } from "@/lib/library-card";
import { groupLibraryItems, libraryItems } from "@/lib/library-items";
import { api, type Bot, type Task } from "@/state/store";
import { useStoreFields } from "@/state/store-selector";
import { AttachmentPreviewDialog } from "./AttachmentPreview";
import { PdfCover, PdfViewer } from "./PdfViewer";
import "./finished-work.css";
import { EmptyState } from "./EmptyState";
import { MarkdownEditor } from "./markdown/MarkdownEditor";
import { useThreadFiles } from "./bot-settings/FilesSection";
import { FileGlyph } from "./bot-settings/LibraryGlyph";

const primary = "inline-flex min-h-11 shrink-0 items-center rounded-full bg-accent px-4 text-sm font-medium text-accent-ink";

// Delivery in a bot reply is the completion signal. A tool write alone
// may be an intermediate file, even after the tool succeeds.
export function deliveredFiles(files: ThreadFile[]) {
  return sortFiles(files.filter(file => file.available && (file.source === "attachment" || file.source === "link")), "newest");
}

function Excerpt({ url, markdown }: { url: string; markdown: boolean }) {
  const [text, setText] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void loadTextPreview(url, controller.signal).then(value => {
      if (!controller.signal.aborted) setText(value);
    }).catch(() => {});
    return () => controller.abort();
  }, [url]);
  return <p className="line-clamp-4 [overflow-wrap:anywhere] text-sm leading-6">{markdown ? plainPreviewText(text) : text}</p>;
}

type Drafts = Map<string, string>;

function Review({ url, file, close, drafts }: { url: string; file: ThreadFile; close: () => void; drafts: Drafts }) {
  const name = file.name || title(file);
  const [draft, setDraft] = useState(() => drafts.get(url));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (drafts.has(url)) return;
    const controller = new AbortController();
    // Fetch the complete file. The card's excerpt is truncated.
    void fetch(url, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await response.arrayBuffer());
      if (!controller.signal.aborted) setDraft(text);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [url, drafts]);
  return <div onKeyDown={event => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.stopPropagation();
      close();
    }
  }}>
    <h2 className="mb-3 line-clamp-2 break-all font-serif text-2xl">{title(file)}</h2>
    {failed ? <p role="alert">{t("botPanel.files.error")}</p> : draft === undefined
      ? <p role="status">{t("botPanel.files.loading")}</p>
      : <MarkdownEditor compact maxHeight="36vh" autoFocus onEscape={close} value={draft} onChange={value => { drafts.set(url, value); setDraft(value); }} ariaLabel={name} />}
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <button type="button" autoFocus={draft === undefined} className="ui-button" onClick={close}>{t("common.close")}</button>
      {draft !== undefined
        ? <button type="button" className={primary} onClick={() => downloadBlob(new Blob([draft], { type: "text/plain;charset=utf-8" }), name)}>{t("finishedWork.copy")}</button>
        : failed && <a className={primary} href={url} download={name}>{t("attach.download")}</a>}
    </div>
  </div>;
}

function details(file: ThreadFile) {
  const date = new Date(file.at);
  const now = new Date();
  const when = new Intl.DateTimeFormat(dateFieldLocale(), date.toDateString() === now.toDateString()
    ? { hour: "numeric", minute: "2-digit" }
    : { month: "short", day: "numeric", year: date.getFullYear() === now.getFullYear() ? undefined : "numeric" });
  return libraryKindLabel(libraryFileKind(file)) + " · " + when.format(date);
}

function destination(file: ThreadFile) {
  const ext = fileExtension(file.name);
  if (ext === "pdf" || file.mime === "application/pdf") return "pdf";
  const kind = filePreviewKind(file);
  if (kind === "image") return "image";
  if (kind === "text" && (["md", "markdown", "txt"].includes(ext) || (!ext && /^text\/(plain|markdown)\b/.test(file.mime ?? "")))) return "editor";
  return "download";
}

function title(file: ThreadFile) {
  return file.name.trim().replace(/(.+)\.[^.]+$/, "$1").trim() || t("ids.untitled");
}

type EntryProps = { file: ThreadFile; threadId: string; review: (button: HTMLButtonElement) => void; topic?: string };

function Entry({ file, threadId, review, topic }: EntryProps) {
  const url = threadFileUrl(threadId, file.id);
  const kind = filePreviewKind(file);
  const target = destination(file);
  const Icon = target === "download" ? Download : ChevronRight;
  const featured = topic !== undefined;
  const style = featured ? primary : "flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-start hover:bg-card";
  const label = target === "editor" ? t("finishedWork.review")
    : target === "download" ? t("attach.download") : t("memoryManager.import.preview");
  const content = featured ? label : <>
    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-circle"><FileGlyph threadId={threadId} file={file} /></span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[15px] font-medium">{title(file)}</span>
      <span className="mt-0.5 block text-[13px] text-ink-secondary">{details(file)}</span>
    </span>
    <Icon size={16} className="text-ink-secondary" />
  </>;
  const action = target !== "download"
    ? <button type="button" className={style} onClick={event => review(event.currentTarget)}>{content}</button>
    : <a aria-label={t("attach.downloadAria", { name: file.name || title(file) })} className={style} href={url} download={file.name}>{content}</a>;
  if (!featured) return action;
  return <section className="rounded-2xl border border-circle-ring bg-card p-4">
    <div className="mb-4 rounded-xl bg-app p-5">
      <div className="flex items-center gap-2 text-[13px] text-ink-secondary"><MapPin size={15} /><span className="truncate">{topic}</span></div>
      <h2 className="my-3 line-clamp-3 break-all font-serif text-2xl">{title(file)}</h2>
      {kind === "text" && <Excerpt url={url} markdown={target === "editor" && fileExtension(file.name) !== "txt"} />}
      {target === "pdf" && <PdfCover path={file.path} message={{ threadId, messageId: file.messageId }} />}
      {kind === "image" && <img className="max-h-48 object-contain" src={threadFileUrl(threadId, file.id, true)} alt={title(file)} />}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="whitespace-nowrap text-[13px] text-ink-secondary">{details(file)}</span>
      {action}
    </div>
  </section>;
}

const empty = () => <EmptyState art="library" title={t("finishedWork.empty")} />;

// Follow only explicit task links, in both directions so opening a subtask
// still shows the same job. A work handoff can belong to another bot.
function jobTasks(bots: Bot[], current: string) {
  const tasks = new Map<string, Task>();
  const links = new Map<string, string[]>();
  function connect(from: string, to: string) {
    const neighbors = links.get(from) ?? [];
    neighbors.push(to);
    links.set(from, neighbors);
  }
  for (const bot of bots) for (const task of bot.tasks ?? []) {
    tasks.set(task.threadId, task);
    const parent = task.parallelOf?.threadId ?? (task.openedBy?.kind === "work" ? task.openedBy.threadId : undefined);
    if (parent) {
      connect(parent, task.threadId);
      connect(task.threadId, parent);
    }
  }
  const ids = new Set([current]);
  for (const id of ids) for (const neighbor of links.get(id) ?? []) ids.add(neighbor);
  return [...ids].flatMap(id => tasks.get(id) ?? []);
}

// Background threads have update stamps but no mounted transcript. Refresh
// only the task that changed and cancel its request when it leaves the job.
type SaveListing = (threadId: string, files: ThreadFile[] | null) => void;

function TaskListing({ task, save, retry }: { task: Task; save: SaveListing; retry: number }) {
  const { threadId, updatedAt, parallelOf } = task;
  useEffect(() => {
    const controller = new AbortController();
    const receive = (files: ThreadFile[] | null) => {
      if (!controller.signal.aborted) save(threadId, files);
    };
    void api<{ files: ThreadFile[] }>(`/api/threads/${encodeURIComponent(threadId)}/files`, { signal: controller.signal })
      .then(body => receive(body.files), () => receive(null));
    return () => controller.abort();
  }, [threadId, updatedAt, parallelOf?.reportedAt, retry, save]);
  return null;
}

function Outputs({ bot, drafts }: { bot: Bot; drafts: Drafts }) {
  const current = useThreadFiles(bot);
  const { threadId } = current;
  const { bots } = useStoreFields("bots");
  const tasks = useMemo(() => jobTasks(bots, threadId), [bots, threadId]);
  const others = tasks.filter(task => task.threadId !== threadId);
  const [listings, setListings] = useState(new Map<string, ThreadFile[] | null>());
  const [retry, setRetry] = useState(0);
  const save = useCallback<SaveListing>((id, files) => {
    setListings(previous => new Map(previous).set(id, files));
  }, []);
  const sources = others.map(task => <TaskListing key={task.threadId} task={task} save={save} retry={retry} />);
  const reload = () => { current.reload(); setRetry(value => value + 1); };
  const loading = (!current.files && !current.error) || others.some(task => !listings.has(task.threadId));
  const error = current.error || others.some(task => listings.get(task.threadId) === null);
  const files = [...(current.files ?? [])];
  for (const { threadId } of others) {
    for (const file of listings.get(threadId) ?? []) files.push({ ...file, threadId });
  }
  const [selected, select] = useState<ThreadFile>();
  const origin = useRef<HTMLButtonElement | null>(null);
  const open = (file: ThreadFile) => (button: HTMLButtonElement) => {
    origin.current = button;
    button.focus();
    select(file);
  };
  const close = () => select(undefined);
  useLayoutEffect(() => {
    if (!selected) {
      origin.current?.focus();
      origin.current = null;
    }
  }, [selected]);
  const target = selected && destination(selected);
  const [latest, ...rest] = deliveredFiles(files);
  if (!latest) return <>{sources}{loading
    ? <p role="status">{t("botPanel.files.loading")}</p>
    : error ? <EmptyState art="library" title={t("botPanel.files.error")} action={{ label: t("chat.retry"), onClick: reload }} />
    : empty()}</>;
  const { periods } = groupLibraryItems(libraryItems(rest, null).map(item => ({ ...item, pinned: false })), Date.now());
  const selectedThread = selected?.threadId ?? threadId;
  const latestThread = latest.threadId ?? threadId;
  const topic = tasks.find(task => task.threadId === latestThread)?.title?.trim() || bot.title?.trim() || bot.name.trim() || t("ids.untitled");
  return <>
    {sources}
    {selected && target === "editor" && <Review drafts={drafts} url={threadFileUrl(selectedThread, selected.id)} file={selected} close={close} />}
    {selected && target === "pdf" && <PdfViewer path={selected.path} name={selected.name || title(selected)} message={{ threadId: selectedThread, messageId: selected.messageId }} onClose={close} returnFocus={origin.current} />}
    {selected && target === "image" && <AttachmentPreviewDialog onClose={close} image={{
      src: threadFileUrl(selectedThread, selected.id, true), name: selected.name || title(selected),
      downloadUrl: threadFileUrl(selectedThread, selected.id), downloadName: selected.name || title(selected),
    }} />}
    <div hidden={target === "editor"} data-work-preview={target}>
      <Entry key={threadFileUrl(latestThread, latest.id)} file={latest} threadId={latestThread} review={open(latest)} topic={topic} />
      {periods.map(({ id, items }) => <section key={id}>
        <h2 className="mb-1 mt-4 px-3 text-[13px] font-medium text-ink-secondary">{id === "thisWeek" ? t("finishedWork.week") : t(`botPanel.library.period.${id}`)}</h2>
        {items.map(item => item.kind === "file" && <Entry key={item.key} file={item.file} threadId={item.file.threadId ?? threadId} review={open(item.file)} />)}
      </section>)}
    </div>
  </>;
}

export function FinishedWork({ bot, drafts }: { bot?: Bot; drafts: Drafts }) {
  return <div data-layout-library="" role="tabpanel" className="min-h-0 flex-1 overflow-auto px-5 pb-6 pt-2">
    <h1 className="mb-4 px-2 text-[22px] font-semibold">{t("finishedWork.title")}</h1>
    {bot ? <Outputs drafts={drafts} bot={bot} /> : empty()}
  </div>;
}
