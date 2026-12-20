import { ChevronRight, MapPin } from "lucide-react";
import { useEffect, useState } from "react";
import { sortFiles, threadFileUrl, type ThreadFile } from "@/lib/chat-files";
import { downloadBlob } from "@/lib/diagram-view";
import { filePreviewKind, loadTextPreview } from "@/lib/file-preview";
import { t } from "@/lib/i18n";
import { libraryFileKind, libraryKindLabel, libraryWhen } from "@/lib/library-card";
import { groupLibraryItems, libraryItems } from "@/lib/library-items";
import type { Bot } from "@/state/store";
import { EmptyState } from "./EmptyState";
import { MarkdownEditor } from "./markdown/MarkdownEditor";
import { useThreadFiles } from "./bot-settings/FilesSection";
import { FileGlyph } from "./bot-settings/LibraryGlyph";

const primary = "inline-flex min-h-10 shrink-0 items-center rounded-full bg-accent px-4 text-sm font-medium text-accent-ink";

// Delivery in a bot reply is the completion signal. A tool write alone
// may be an intermediate file, even after the tool succeeds.
export function deliveredFiles(files: ThreadFile[]) {
  return sortFiles(files.filter(file => file.available && (file.source === "attachment" || file.source === "link")), "newest");
}

function Excerpt({ url }: { url: string }) {
  const [text, setText] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void loadTextPreview(url, controller.signal).then(value => {
      if (!controller.signal.aborted) setText(value);
    }).catch(() => {});
    return () => controller.abort();
  }, [url]);
  return <p className="line-clamp-4 break-words text-sm leading-6">{text}</p>;
}

function Review({ url, name, close }: { url: string; name: string; close: () => void }) {
  const [draft, setDraft] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    // Fetch the complete file. The card's excerpt is truncated.
    void fetch(url, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await response.arrayBuffer());
      if (!controller.signal.aborted) setDraft(text);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [url]);
  return <>
    <h2 className="mb-3 break-all font-serif text-2xl">{name}</h2>
    {failed ? <p role="alert">{t("botPanel.files.error")}</p> : draft === undefined
      ? <p role="status">{t("botPanel.files.loading")}</p>
      : <MarkdownEditor value={draft} onChange={setDraft} ariaLabel={name} />}
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <button type="button" className="ui-button" onClick={close}>{t("common.close")}</button>
      {draft !== undefined
        ? <button type="button" className={primary} onClick={() => downloadBlob(new Blob([draft], { type: "text/plain;charset=utf-8" }), name)}>{t("finishedWork.copy")}</button>
        : failed && <a className={primary} href={url} download={name}>{t("attach.download")}</a>}
    </div>
  </>;
}

function details(file: ThreadFile) {
  return libraryKindLabel(libraryFileKind(file)) + " · " + libraryWhen(file.at);
}

type EntryProps = { file: ThreadFile; threadId: string; review: () => void; topic?: string };

function Entry({ file, threadId, review, topic }: EntryProps) {
  const url = threadFileUrl(threadId, file.id);
  const kind = filePreviewKind(file);
  const featured = topic !== undefined;
  const style = featured ? primary : "flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-start hover:bg-card";
  const content = featured ? (kind === "text" ? t("finishedWork.review") : t("attach.download")) : <>
    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-circle"><FileGlyph threadId={threadId} file={file} /></span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[15px] font-medium">{file.name}</span>
      <span className="mt-0.5 block text-[13px] text-ink-secondary">{details(file)}</span>
    </span>
    <ChevronRight size={16} className="text-ink-secondary" />
  </>;
  const action = kind === "text"
    ? <button type="button" className={style} onClick={review}>{content}</button>
    : <a className={style} href={url} download={file.name}>{content}</a>;
  if (!featured) return action;
  return <section className="rounded-2xl border border-circle-ring bg-card p-4">
    <div className="mb-4 rounded-xl bg-app p-5">
      <div className="flex items-center gap-2 text-[13px] text-ink-secondary"><MapPin size={15} /><span className="truncate">{topic}</span></div>
      <h2 className="my-3 break-words font-serif text-2xl">{file.name}</h2>
      {kind === "text" && <Excerpt url={url} />}
      {kind === "image" && <img className="max-h-48 object-contain" src={threadFileUrl(threadId, file.id, true)} alt={file.name} />}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="min-w-0 flex-1 text-[13px] text-ink-secondary">{details(file)}</span>
      {action}
    </div>
  </section>;
}

const empty = () => <EmptyState art="library" title={t("finishedWork.empty")} />;

function Outputs({ bot }: { bot: Bot }) {
  const { files, threadId, error, reload } = useThreadFiles(bot);
  const [selected, select] = useState<ThreadFile>();
  if (selected) return <Review url={threadFileUrl(threadId, selected.id)} name={selected.name} close={() => select(undefined)} />;
  if (error) return <EmptyState art="library" title={t("botPanel.files.error")} action={{ label: t("chat.retry"), onClick: reload }} />;
  if (!files) return <p role="status">{t("botPanel.files.loading")}</p>;
  const [latest, ...rest] = deliveredFiles(files);
  if (!latest) return empty();
  const { periods } = groupLibraryItems(libraryItems(rest, null).map(item => ({ ...item, pinned: false })), Date.now());
  const topic = bot.tasks?.find(task => task.threadId === threadId)?.title || bot.title || bot.name;
  return <>
    <Entry key={latest.id} file={latest} threadId={threadId} review={() => select(latest)} topic={topic} />
    {periods.map(({ id, items }) => <section key={id}>
      <h2 className="mb-1 mt-4 px-3 text-[13px] font-medium text-ink-secondary">{id === "thisWeek" ? t("finishedWork.week") : t(`botPanel.library.period.${id}`)}</h2>
      {items.map(item => item.kind === "file" && <Entry key={item.key} file={item.file} threadId={threadId} review={() => select(item.file)} />)}
    </section>)}
  </>;
}

export function FinishedWork({ bot }: { bot?: Bot }) {
  return <div data-layout-library="" role="tabpanel" className="min-h-0 flex-1 overflow-auto px-5 pb-6 pt-2">
    <h1 className="mb-4 px-2 text-[22px] font-semibold">{t("finishedWork.title")}</h1>
    {bot ? <Outputs bot={bot} /> : empty()}
  </div>;
}
