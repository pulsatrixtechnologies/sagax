// A file name in a bot message that names a file the conversation touched
// (#file-links). Click opens it: the default app on this computer in the
// desktop app, the HTML viewer for a page served by another computer, a
// download otherwise. Right click: Open, Show in Finder / Explorer (or
// Download when the file is on another computer), Copy path.
import { useEffect, useRef, useState, type ReactNode, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Download, ExternalLink, FileText, FolderOpen, LoaderCircle, RotateCcw } from "lucide-react";

import { t } from "@/lib/i18n";
import { revealLabel } from "@/lib/chat-files";
import { copyText } from "@/lib/copy-text";
import { useLocalAbsoluteFileLink, useThreadFileLink, type ThreadFileLink } from "@/lib/thread-file-links";
import { wrapCodeChildren } from "@/lib/code-wrap";
import { copyablePath, downloadThreadFile } from "./bot-settings/FilesSection";
import { HtmlFileDialog, isHtmlFile } from "./HtmlFilePreview";
import { isMarkdownFile, TableFileButton } from "./TableFilePreview";
import { attachmentBasename } from "@/lib/composer-attachments";
import { MessageFolderFiles, OutsideWorkspaceFile, canRevealLocalPath, saveFailureText, useLocalFileSave, type MessageAttachmentContext } from "./AttachmentPreview";
import { fileFailureText } from "@/lib/message-file";
import { MarkdownFileDialog } from "./MarkdownFilePreview";
import { navigateThreadMenu } from "./BotProjects";
import { cn } from "@/lib/cn";
import { MENU_FIT_ROW, MENU_ROW, MENU_SURFACE, useMenuInWindow } from "./menu-look";


function localBridge() {
  const ogb = window.ogb;
  return ogb && !ogb.remoteClient?.active ? ogb : undefined;
}

export function ChatFileLink({ link, children, code = true }: { link: ThreadFileLink; children: ReactNode; code?: boolean }) {
  const { file, threadId, localPath } = link;
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const [viewer, setViewer] = useState<"html" | "markdown" | false>(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useMenuInWindow(menuRef, at);
  const bridge = localBridge();
  const local = Boolean(localPath && bridge?.openLocalFile);
  const path = localPath ?? file.localPath ?? file.path;
  const copyable = copyablePath(path) ?? (path.startsWith("~") ? path : null) ?? file.path;

  useEffect(() => {
    if (!at) return;
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const close = (event: Event) => { if (!(event.target instanceof Node && menuRef.current?.contains(event.target))) setAt(null); };
    window.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("scroll", close, true); };
  }, [at]);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(""), 4000);
    return () => clearTimeout(timer);
  }, [error]);

  const download = () => {
    if (!file.available) { setError(t("fileLink.missing")); return; }
    void downloadThreadFile(threadId, file).catch((reason: unknown) => setError(fileFailureText(reason)));
  };

  const open = () => {
    if (local) {
      void bridge!.openLocalFile!(localPath!).then((result) => {
        if (result !== "opened") setError(t(result === "missing" ? "fileLink.missing" : "fileLink.openFailed"));
      }, () => setError(t("fileLink.openFailed")));
      return;
    }
    if (isHtmlFile(file.name) && file.available) { setViewer("html"); return; }
    if (isMarkdownFile(file.name) && file.available) { setViewer("markdown"); return; }
    download();
  };

  const reveal = () => {
    void bridge!.revealInFolder!(localPath!).then((result) => {
      if (result !== "shown") setError(t(result === "missing" ? "fileLink.missing" : "fileLink.openFailed"));
    }, () => setError(t("fileLink.openFailed")));
  };

  const run = (action: () => void) => () => { setAt(null); action(); };
  const label = t("fileLink.openAria", { name: file.name });

  return <>
    <button
      ref={trigger}
      type="button"
      data-file-link=""
      title={copyable}
      aria-label={label}
      aria-haspopup="menu"
      onClick={open}
      onContextMenu={(event: ReactMouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        setAt({ left: event.clientX, top: event.clientY });
      }}
      className={`${code ? "ui-code-chip" : ""} inline cursor-pointer break-words text-start underline decoration-ink-tertiary/60 decoration-dotted underline-offset-[3px] hover:decoration-solid hover:decoration-accent [unicode-bidi:isolate]`}
      dir="ltr"
    >
      <FileText size={12} aria-hidden className="me-1 inline-block align-[-1px] opacity-70" />{children}
    </button>
    {localPath && bridge?.citedFileCopy && canRevealLocalPath(localPath) && (
      <span className="ms-1.5 inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <OutsideWorkspaceFile key={localPath} filePath={localPath} cited />
      </span>
    )}
    {error && <span role="status" className="ms-1 text-[12px] text-ink-secondary">{error}</span>}
    {viewer === "html" && <HtmlFileDialog path={file.path} name={file.name} message={{ threadId, messageId: file.messageId }} returnFocus={trigger.current} onClose={() => setViewer(false)} />}
    {viewer === "markdown" && <MarkdownFileDialog path={file.path} name={file.name} message={{ threadId, messageId: file.messageId }} returnFocus={trigger.current} onClose={() => setViewer(false)} />}
    {at && createPortal(<div ref={menuRef} role="menu" aria-label={file.name} style={at} data-file-link-menu=""
      className={cn(MENU_SURFACE, MENU_FIT_ROW, "fixed z-50")}
      onKeyDown={(event) => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setAt(null); trigger.current?.focus(); }
        else navigateThreadMenu(event);
      }}>
      <button type="button" role="menuitem" onClick={run(open)} className={MENU_ROW}><ExternalLink size={12} />{t("fileLink.open")}</button>
      {local && bridge?.revealInFolder
        ? <button type="button" role="menuitem" onClick={run(reveal)} className={MENU_ROW}><FolderOpen size={12} />{revealLabel()}</button>
        : <button type="button" role="menuitem" onClick={run(download)} className={MENU_ROW}><Download size={12} />{t("fileLink.download")}</button>}
      <button type="button" role="menuitem" onClick={run(() => void copyText(copyable))} className={MENU_ROW}><Copy size={12} />{t("fileLink.copyPath")}</button>
    </div>, document.body)}
  </>;
}

function plainText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plainText).join("");
  return "";
}

/** Inline code in a bot message: a link when it names a file the
 * conversation touched, or an absolute local path the desktop app can open
 * (#5393, spaces included); the usual code chip otherwise. */
export function ChatCodeSpan({ threadId, children }: { threadId?: string; children?: ReactNode }) {
  const text = plainText(children);
  const link = useThreadFileLink(threadId, text);
  const absolute = useLocalAbsoluteFileLink(threadId ? text : "");
  if (link) return <ChatFileLink link={link}>{wrapCodeChildren(children)}</ChatFileLink>;
  if (absolute) return <ChatFileLink link={absolute}>{wrapCodeChildren(children)}</ChatFileLink>;
  return <code dir="ltr" className="ui-code-chip break-words [unicode-bidi:isolate]">{wrapCodeChildren(children)}</code>;
}

/** A relative link the bot wrote ([rapport](rapport.html)): a file link when
 * the conversation has that file, else `fallback`. */
export function ChatFileHref({ threadId, href, children, fallback }: { threadId?: string; href: string; children?: ReactNode; fallback: ReactNode }) {
  const link = useThreadFileLink(threadId, href);
  if (link) return <ChatFileLink link={link} code={false}>{children}</ChatFileLink>;
  return <>{fallback}</>;
}

// A bot handing over a file it created renders as a button, not an anchor.
// Two reasons the href is dropped rather than merely preventDefault()ed:
// an absolute path in an href resolves against the page origin, so the link
// pointed at http://127.0.0.1:8799<path> and opened the chat UI in a browser;
// and an <a href="file://…"> would still reach setWindowOpenHandler on a
// middle or modifier click, which calls shell.openExternal without the main
// process' containment check.
export function LocalFileLink({ filePath, name, children, message }: { filePath: string; name?: string; children?: ReactNode; message?: MessageAttachmentContext }) {
  "use memo";
  const save = useLocalFileSave(filePath, name, message);
  const revealable = canRevealLocalPath(filePath);
  if (!message) {
    return <span title={t("chatMarkdown.legacyFile")} className="break-words text-ink-secondary">{children}{revealable && <span className="ms-1.5"><OutsideWorkspaceFile filePath={filePath} /></span>}</span>;
  }
  // Desktop copies use the native chooser. Remote downloads stay message-scoped.
  // M-20261210-026: a link that did not open turns muted and says why in the
  // person's words (its tooltip too), never in red inside the sentence.
  const failed = save.state === "failed";
  const label = revealable
    ? null
    : save.state === "saving"
    ? t("folder.saving")
    : save.state === "saved"
      ? t("connectApps.skill.saved")
      : save.state === "failed"
        ? t("chat.retry")
        : null;

  return (
    <span dir="ltr" className="inline-flex flex-wrap items-center gap-x-1.5 [unicode-bidi:isolate]">
      <TableFileButton path={filePath} name={name ?? attachmentBasename(filePath)} message={message} />
      {revealable ? (
        <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 break-words text-start">
          {children}
          <OutsideWorkspaceFile key={filePath} filePath={filePath} cited />
        </span>
      ) : (
      <button
        type="button"
        onClick={() => void save.save()}
        disabled={save.state === "saving"}
        title={failed ? saveFailureText(save) : t("chatMarkdown.saveCopy")}
        data-file-link-failed={failed ? "" : undefined}
        className={cn("inline-flex items-center gap-1 break-words text-start underline disabled:cursor-wait", failed ? "text-ink-secondary decoration-ink-tertiary/60 decoration-dotted" : "text-accent-text decoration-accent/40 hover:decoration-accent")}
      >
        {children}
        {save.state === "saving" ? (
          <LoaderCircle size={12} className="shrink-0 animate-spin" aria-hidden="true" />
        ) : save.state === "saved" ? (
          <Check size={12} className="shrink-0 text-success" aria-hidden="true" />
        ) : save.state === "failed" ? (
          !save.outsideWorkspace && <RotateCcw size={12} className="shrink-0" aria-hidden="true" />
        ) : (
          <Download size={12} className="shrink-0" aria-hidden="true" />
        )}
      </button>
      )}
      {label && (
        <span
          role="status"
          title={save.state === "saved" ? save.savedTo : undefined}
          className={`text-[12px] ${save.state === "saved" ? "text-success" : "text-ink-secondary"}`}
        >
          {save.state === "failed" ? saveFailureText(save) : label}
        </span>
      )}
      {!revealable && save.state === "failed" && save.outsideWorkspace && (
        <span className="inline-flex flex-wrap items-center gap-x-1.5 text-[12px]">
          <OutsideWorkspaceFile filePath={filePath} />
        </span>
      )}
      {save.folder && <MessageFolderFiles folderPath={filePath} listing={save.folder} message={message} />}
    </span>
  );
}
