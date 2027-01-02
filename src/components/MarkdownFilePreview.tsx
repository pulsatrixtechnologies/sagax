// Markdown attachment preview: formatted the way the chat draws a reply, by
// the chat's own renderer (markdown-renderer.ts, no import cycle).
// Security: the file is drawn inert, like a plugin's file (plugins/DetailParts.tsx):
// nothing it says runs code, reaches the network on its own or offers a write, and
// with no message context its plain paths stay text instead of links to other files.
import { useEffect, useState } from "react";
import { Code2, Download, Eye, LoaderCircle, RotateCcw } from "lucide-react";
import { requestMessageFile, useLocalFileSave, type MessageAttachmentContext } from "@/lib/message-file";
import { markdownRenderer } from "./markdown-renderer";
import { TableDialog } from "./RichTable";
import { readTableResponse } from "@/lib/table-helpers";
import { t } from "@/lib/i18n";

export const MARKDOWN_PREVIEW_MAX_BYTES = 2 * 1024 * 1024;

/** Drawing a file this long as Markdown would hold up the window, so it stays as
 * text. Below the byte cap on purpose: the preview reads a 2 MiB file to know it
 * is too long to draw, so one cap shared by both would make this branch dead. */
export const MARKDOWN_AUTO_RENDER_MAX_CHARS = 512 * 1024;

/** Too long to draw: the preview shows the raw text and the toggle stays off,
 * because repainting a document this big on every keystroke of a re-flow is what
 * would freeze the window. A file over the byte cap never gets here at all. */
export function markdownStaysAsText(text: string): boolean {
  return text.length > MARKDOWN_AUTO_RENDER_MAX_CHARS;
}

/** The Markdown viewer on its own, for a caller with its own trigger (a file name in a bot message). */
export function MarkdownFileDialog({ path, name, message, returnFocus, onClose }: { path: string; name: string; message: MessageAttachmentContext; returnFocus?: HTMLElement | null; onClose: () => void }) {
  return <TableDialog title={name} returnFocus={returnFocus ?? null} onClose={onClose}><MarkdownFileContent key={`${message.threadId}:${message.messageId}:${path}`} path={path} name={name} message={message} /></TableDialog>;
}

export function MarkdownFileContent({ path, name, message }: { path: string; name: string; message: MessageAttachmentContext }) {
  const [attempt, setAttempt] = useState(0);
  const [source, setSource] = useState<string | null>(null);
  const [error, setError] = useState<"size" | "load" | null>(null);
  const [showSource, setShowSource] = useState(false);
  const save = useLocalFileSave(path, name, message);
  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    setSource(null);
    void (async () => {
      try {
        const response = await requestMessageFile(path, message, controller.signal);
        const text = await readTableResponse(response, controller.signal, MARKDOWN_PREVIEW_MAX_BYTES);
        if (!controller.signal.aborted) {
          setShowSource(markdownStaysAsText(text));
          setSource(text);
        }
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error && reason.message === "size" ? "size" : "load");
      }
    })();
    return () => controller.abort();
  }, [path, message.threadId, message.messageId, attempt]);
  if (error) {
    return (
      <div className="p-8 text-center text-sm">
        <p role="alert" className="mb-3 text-ink-secondary">{t(error === "size" ? "markdown.tooLarge" : "markdown.loadFailed")}</p>
        <button type="button" className="rounded-lg border border-hairline px-3 py-2 hover:bg-raised" onClick={() => setAttempt(attempt + 1)}>{t("chat.retry")}</button>
      </div>
    );
  }
  if (source === null) {
    return (
      <div role="status" className="flex items-center justify-center gap-2 p-12 text-sm text-ink-secondary">
        <LoaderCircle size={16} className="animate-spin" />{t("markdown.loading")}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-end gap-1">
        <button
          type="button"
          className="table-action"
          aria-pressed={showSource}
          aria-label={t(showSource ? "markdown.rendered" : "html.source")}
          title={t(showSource ? "markdown.rendered" : "html.source")}
          disabled={markdownStaysAsText(source)}
          onClick={() => setShowSource(!showSource)}
        >
          {showSource ? <Eye size={14} /> : <Code2 size={14} />}
        </button>
        <button type="button" className="table-action" aria-label={t("html.reload")} title={t("html.reload")} onClick={() => setAttempt(attempt + 1)}><RotateCcw size={14} /></button>
        <button type="button" className="table-action" aria-label={t("attach.saveAria", { name })} title={t("attach.saveAria", { name })} disabled={save.state === "saving"} onClick={() => void save.save()}><Download size={14} /></button>
      </div>
      {save.state === "failed" && <p role="alert" className="text-end text-[12px] text-danger">{save.reason}</p>}
      <MarkdownFileView source={source} showSource={showSource} />
    </div>
  );
}

/** The file itself: drawn as Markdown, or its raw text (also before the
 * chat's renderer has loaded, so the file always shows). */
export function MarkdownFileView({ source, showSource }: { source: string; showSource: boolean }) {
  const Renderer = markdownRenderer();
  return showSource || !Renderer
    ? <pre className="h-[calc(72dvh/var(--page-zoom,1))] overflow-auto rounded-lg border border-hairline/40 bg-inset p-3 text-[12px] leading-5 whitespace-pre-wrap break-words text-ink">{source}</pre>
    : (
      <div data-markdown-file className="h-[calc(72dvh/var(--page-zoom,1))] overflow-auto rounded-lg border border-hairline/40 bg-panel px-5 py-4 text-[14px] leading-6 text-ink">
        <Renderer text={source} inert />
      </div>
    );
}
