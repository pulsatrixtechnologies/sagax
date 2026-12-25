// A claude.ai artifact read live in the bot panel (M-20261216-012, lot L1d,
// D-20261216-034 choice A): the page shows at once in an isolated frame under
// one thin header (Back, the title, the count of open comments, Open in the
// browser, Ask for a Sagax copy, X). The frame is open to the Internet
// (D-20261216-039: images, styles, fonts and scripts load over https, from a
// CDN) and still isolated from Sagax: sandbox "allow-scripts" only, never
// "allow-same-origin", the widget frame's attributes, and the widget
// document's CSP-first head and link bridge (rich-blocks
// buildOpenWebDocument) with OPEN_WEB_WIDGET_CSP; no Sagax theme or kit, so
// the page looks as on its own site, on a browser's plain canvas. Never an empty frame: another account's page is the consent
// card; no Claude connection, the Reconnect line; a read error, the summary,
// Retry and Open in the browser; a page over the cap, the summary and Open in
// the browser. A confidential conversation's copy is refused by the server,
// as for the chat card.
import { pressedOn } from "@/lib/pressed-message";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, Globe, Loader2, MessageSquare, RotateCw } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useClaudeArtifactComments, useClaudeArtifactPage, type ClaudeArtifactPageState } from "@/lib/claude-artifacts";
import type { SideArtifact } from "@/lib/open-page";
import { buildOpenWebDocument } from "@/lib/rich-blocks";
import { acceptWidgetOpen } from "@/lib/sandboxed-open";
import { useStoreOptional } from "@/state/store";
import { ClaudeArtifactCard, ClaudeArtifactConsentCard, OpenButton, SagaxCopyButton, useSagaxCopy } from "./ClaudeArtifactCard";
import { PAGE_ROUND_BUTTON, PageHeader } from "./PageHeader";
import { PageTitlePill } from "./PageViewer";
import { widgetSandboxAttributes } from "./WidgetHost";

/** The round Back of a reading in the bot panel: the Library list, or the
 * panel's tab when the reading came from elsewhere. */
export function SideBackButton({ onBack }: { onBack(): void }) {
  const label = t("botPanel.routines.back");
  return (
    <button type="button" data-side-reader-back="" aria-label={label} title={label} onClick={onBack} className={cn(PAGE_ROUND_BUTTON, "window-no-drag")}>
      <ChevronLeft size={18} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

/** The live page itself: the widget sandbox, open to the Internet. */
export function ClaudeArtifactFrame({ html, title }: { html: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  // a page that navigates its own frame away is drawn again from its html
  const [resets, setResets] = useState(0);
  const loads = useRef(0);
  const srcDoc = useMemo(() => buildOpenWebDocument(html), [html]);
  useEffect(() => { loads.current = 0; }, [srcDoc, resets]);
  // its links open in the browser, never in the frame or a popup
  useEffect(() => {
    const open = (event: MessageEvent) => { acceptWidgetOpen(event, frame.current?.contentWindow ?? null); };
    window.addEventListener("message", open);
    return () => window.removeEventListener("message", open);
  }, []);
  return (
    // a browser's plain canvas (the system Canvas colour, light) behind a
    // page that paints no ground of its own, in every skin
    <div className="flex min-h-0 flex-1 flex-col bg-[color:Canvas] [color-scheme:light]">
      <iframe key={resets} ref={frame} {...widgetSandboxAttributes(t("rich.artifact.aria", { title }))} srcDoc={srcDoc} loading="eager"
        data-claude-artifact-frame=""
        onLoad={() => {
          loads.current += 1;
          if (loads.current > 1) setResets((count) => count + 1);
        }}
        className="min-h-0 w-full flex-1 border-0 bg-transparent" />
    </div>
  );
}

function Notice({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-1">
      <p role="status" className="min-w-0 flex-1 text-[12px] text-ink-secondary">{text}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} data-claude-artifact-retry=""
          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-hairline/40 bg-panel px-2.5 text-[12px] text-ink hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
          <RotateCw size={13} aria-hidden="true" />
          {t("rich.claudeArtifact.retry")}
        </button>
      )}
    </div>
  );
}

/** What stands in place of the frame when the page cannot be drawn. */
function Unavailable({ page, artifact, onRetry }: { page: Exclude<ClaudeArtifactPageState, { kind: "loading" | "ready" }>; artifact: SideArtifact; onRetry(): void }) {
  const store = useStoreOptional();
  const send = store ? (text: string) => store.dispatch({ type: "send", botId: artifact.botId, threadId: artifact.threadId, text, ...pressedOn(artifact.threadId, artifact.messageId) }) : undefined;
  return (
    <div data-claude-artifact-unavailable={page.kind} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
      {page.kind === "blocked" ? (
        <ClaudeArtifactConsentCard url={artifact.url} account={page.blocked.account} onSendToBot={send} />
      ) : (
        <>
          {page.kind === "error" && <Notice text={t("rich.claudeArtifact.error")} onRetry={onRetry} />}
          {page.kind === "tooLarge" && <Notice text={t("rich.claudeArtifact.tooLarge")} />}
          {/* the summary, or the Reconnect line, from the chat card itself;
              the Sagax copy stays in the bar above */}
          <ClaudeArtifactCard url={artifact.url} title={artifact.title} onSendToBot={send} inPanel />
        </>
      )}
    </div>
  );
}

export function ClaudeArtifactPanelView({ artifact, onBack, onClose }: { artifact: SideArtifact; onBack(): void; onClose(): void }) {
  const [attempt, setAttempt] = useState(0);
  const page = useClaudeArtifactPage(artifact.url, attempt);
  const copy = useSagaxCopy(artifact.url, { botId: artifact.botId, threadId: artifact.threadId, messageId: artifact.messageId });
  const owned = page.kind === "ready" && page.owned;
  const threads = useClaudeArtifactComments(artifact.url, owned);
  const openComments = owned ? (threads ?? []).filter((thread) => thread.status !== "resolved").length : 0;
  const title = (page.kind === "ready" && page.title) || artifact.title || t("rich.claudeArtifact.title");
  const commentsLabel = t("rich.claudeArtifact.openComments", { count: String(openComments) });
  return (
    <div data-claude-artifact-reader={artifact.url} className="relative flex h-full min-h-0 w-full min-w-0 flex-col bg-app text-ink">
      <PageHeader fade={false} lead={<SideBackButton onBack={onBack} />} onClose={onClose} closeLabel={t("botPanel.routines.close")} closeAfterActions
        title={<PageTitlePill title={title} glyph={<Globe size={16} aria-hidden="true" className="shrink-0 text-ink-secondary" />} />}
        actions={<>
          {openComments > 0 && (
            <span data-claude-artifact-comment-count={openComments} aria-label={commentsLabel} title={commentsLabel}
              className="flex h-9 shrink-0 items-center gap-1 rounded-full border border-hairline/50 bg-raised px-2.5 text-[12px] tabular-nums text-ink shadow-sm">
              <MessageSquare size={14} aria-hidden="true" />{openComments}
            </span>
          )}
          <OpenButton url={artifact.url} label={t("pages.share.browser")} iconOnly className={cn(PAGE_ROUND_BUTTON, "window-no-drag")} />
          {copy && <SagaxCopyButton status={copy.status} request={copy.request} iconOnly className={cn(PAGE_ROUND_BUTTON, "window-no-drag disabled:opacity-60")} />}
        </>} />
      {copy?.status === "error" && <p role="alert" className="px-3 pb-1 text-[12px] text-danger">{t("rich.claudeArtifact.sagaxCopyFailed")}</p>}
      {page.kind === "loading" ? (
        <div aria-busy="true" className="flex flex-1 items-center justify-center"><Loader2 size={16} className="animate-spin text-ink-secondary" /></div>
      ) : page.kind === "ready" ? (
        <ClaudeArtifactFrame html={page.html} title={title} />
      ) : (
        <Unavailable page={page} artifact={artifact} onRetry={() => setAttempt((count) => count + 1)} />
      )}
    </div>
  );
}
