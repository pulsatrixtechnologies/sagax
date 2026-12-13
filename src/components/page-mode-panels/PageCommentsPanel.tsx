// Comments mode of an open page: the person's own notes on the page, then
// the readers' comments (2026-10-21) the person turns on and approves.
import { useCallback, useEffect, useState } from "react";
import { Check, MessageSquare, Trash2 } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/store";
import type { PageComment, PublishedPageSummary, ReaderComment } from "../../../shared/published-pages";
import { when } from "../page-controls";
import { SwitchRow } from "../SettingsPrimitives";
import { PageModePanel, PANEL_CARD, PANEL_GROUND_FIELD, PANEL_GROWING, PANEL_ICON_BUTTON, PanelEmpty, PanelGroup, PanelIntro, PanelLoading, PanelNotice, PanelQuote, PanelRetry, type PanelShell } from "./PageModePanel";
import type { PageCall, PanelRead } from "./page-mode-data";

const COMMENT_CARD = cn(PANEL_CARD, "flex flex-col gap-1.5 px-3 py-2.5");
const COMMENT_META = "min-w-0 flex-1 truncate text-[12px] leading-4 text-ink-secondary";
const COMMENT_TEXT = "whitespace-pre-wrap break-words text-[13px] leading-[18px] text-ink";

export function PageCommentsPanel({ shell, pageId, version, count, call, onCount }: {
  shell: PanelShell;
  pageId: string;
  version: number | null;
  /** How many comments the page says it has, until the list answers. */
  count: number;
  call: PageCall;
  onCount(count: number): void;
}) {
  const [comments, setComments] = useState<PageComment[] | null>(null);
  const [read, setRead] = useState<PanelRead>("loading");
  const [attempt, setAttempt] = useState(0);
  const [text, setText] = useState("");
  useEffect(() => {
    let live = true;
    setRead("loading");
    api<{ comments: PageComment[] }>(`/api/pages/${encodeURIComponent(pageId)}/comments`)
      .then((answer) => { if (live) { setComments(answer.comments); setRead("ready"); } })
      // the person can still write: a comment added now joins an empty list
      .catch(() => { if (live) { setComments((list) => list ?? []); setRead("failed"); } });
    return () => { live = false; };
  }, [pageId, attempt]);
  const add = async () => {
    const body = text.trim();
    if (!body) return;
    const answer = await call<{ comment: PageComment }>("/comments", { method: "POST", body: JSON.stringify({ text: body, ...(version !== null ? { version } : {}) }) });
    if (!answer) return;
    const next = [...(comments ?? []), answer.comment];
    setComments(next);
    onCount(next.length);
    setText("");
  };
  const remove = async (id: string) => {
    const answer = await call<{ ok: true }>(`/comments/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!answer) return;
    const next = (comments ?? []).filter((entry) => entry.id !== id);
    setComments(next);
    onCount(next.length);
  };
  const none = read === "ready" && comments?.length === 0;
  return (
    <PageModePanel {...shell} panel="comments" icon={MessageSquare} count={comments?.length ?? count}
      footer={<>
        <textarea aria-label={t("pages.comments.add")} placeholder={t("pages.comments.placeholder")} value={text} rows={2} maxLength={2000}
          onChange={(event) => setText(event.target.value)} className={cn(PANEL_GROUND_FIELD, PANEL_GROWING)} />
        <div className="flex justify-end">
          <button type="button" data-page-comment-add disabled={!text.trim()} className="ui-button ui-button-primary" onClick={() => void add()}>{t("pages.comments.add")}</button>
        </div>
      </>}>
      {!none && <PanelIntro>{t("pages.comments.intro")}</PanelIntro>}
      {read === "failed" && <PanelNotice tone="danger" action={<PanelRetry onRetry={() => setAttempt((n) => n + 1)} />}>{t("pages.comments.loadFailed")}</PanelNotice>}
      {comments === null && <PanelLoading />}
      {none && <PanelEmpty icon={MessageSquare} title={t("pages.comments.empty")}>{t("pages.comments.intro")}</PanelEmpty>}
      {comments !== null && comments.length > 0 && (
        <ul data-page-comments-list className="flex flex-col gap-2">
          {comments.map((comment) => (
            <li key={comment.id} data-page-comment className={COMMENT_CARD}>
              <div className="flex items-center gap-2">
                <span className={COMMENT_META}>{when(comment.at)}{comment.version ? ` · ${t("pages.versionN", { n: String(comment.version) })}` : ""}</span>
                <button type="button" className={cn(PANEL_ICON_BUTTON, "-my-1 -mr-1.5")} aria-label={t("pages.comments.delete")} title={t("pages.comments.delete")} onClick={() => void remove(comment.id)}><Trash2 size={14} aria-hidden="true" /></button>
              </div>
              {comment.anchor && <PanelQuote tag={comment.anchor.tag} text={comment.anchor.text} path={comment.anchor.path} />}
              <p className={COMMENT_TEXT}>{comment.text}</p>
            </li>
          ))}
        </ul>
      )}
      <ReaderComments pageId={pageId} call={call} />
    </PageModePanel>
  );
}

/** Readers' comments on a published page (2026-10-21): off unless the
 * person turns them on, and only while the organization allows them. A
 * reader's comment waits here until the person approves it. */
function ReaderComments({ pageId, call }: { pageId: string; call: PageCall }) {
  const [state, setState] = useState<{ comments: ReaderComment[]; enabled: boolean; allowed: boolean } | null>(null);
  const [read, setRead] = useState<PanelRead>("loading");
  const [attempt, setAttempt] = useState(0);
  // the re-read after an action waits for its own effect pass, so its
  // loading and its failure always reach the screen even when the previous
  // list is still on it
  const [readTick, setReadTick] = useState(0);
  const load = useCallback(() => {
    // the read is on its way again: the actions of the list it will answer
    // about are stale until it does
    setRead("loading");
    api<{ comments: ReaderComment[]; enabled: boolean; allowed: boolean }>(`/api/pages/${encodeURIComponent(pageId)}/reader-comments`)
      .then((answer) => { setState(answer); setRead("ready"); })
      // this read stands on its own: a re-read that fails after an approve or
      // a delete shows its failure beside the list it could not answer for,
      // and Try again reads it again without acting a second time
      .catch(() => setRead("failed"));
  }, [pageId]);
  useEffect(() => { load(); }, [load, attempt]);
  // the re-read runs on its own tick, after the action's render pass: the
  // panel then shows the read on its way (or its failure) instead of the
  // stale list, even while the previous list is still on the screen
  useEffect(() => {
    if (readTick === 0) return;
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [readTick, load]);
  // loading and failure are handled even when a previous list exists: the
  // stale actions stay out until the read answers
  if (!state || read !== "ready") {
    return (
      <section aria-label={t("pages.readers.title")} data-page-readers className="flex flex-col gap-2">
        {read === "failed"
          ? <PanelNotice tone="danger" action={<PanelRetry onRetry={() => setAttempt((n) => n + 1)} />}>{t("pages.readers.loadFailed")}</PanelNotice>
          : <PanelLoading rows={1} />}
      </section>
    );
  }
  const toggle = async (next: boolean) => {
    const answer = await call<{ page: PublishedPageSummary }>("", { method: "PATCH", body: JSON.stringify({ readerComments: next }) });
    if (answer) setState({ ...state, enabled: next });
  };
  const act = async (path: string, init: RequestInit) => {
    if (await call<{ ok: true }>(path, init)) setReadTick((n) => n + 1);
  };
  const pending = state.comments.filter((entry) => entry.status === "pending");
  const approved = state.comments.filter((entry) => entry.status === "approved");
  const row = (comment: ReaderComment) => (
    <li key={comment.id} data-reader-comment={comment.status} className={COMMENT_CARD}>
      <div className="flex items-center gap-2">
        <span className={COMMENT_META}><span className="text-[13px] font-medium text-ink">{comment.name}</span> · {when(comment.at)}</span>
        <button type="button" className={cn(PANEL_ICON_BUTTON, "-my-1 -mr-1.5")} aria-label={t("pages.comments.delete")} title={t("pages.comments.delete")}
          onClick={() => void act(`/reader-comments/${encodeURIComponent(comment.id)}`, { method: "DELETE" })}><Trash2 size={14} aria-hidden="true" /></button>
      </div>
      <p className={COMMENT_TEXT}>{comment.text}</p>
      {comment.status === "pending" && (
        <div className="pt-0.5">
          <button type="button" data-reader-comment-approve className="ui-button ui-button-sm" aria-label={t("pages.readers.approve")} title={t("pages.readers.approve")}
            onClick={() => void act(`/reader-comments/${encodeURIComponent(comment.id)}/approve`, { method: "POST", body: "{}" })}><Check size={13} aria-hidden="true" />{t("pages.readers.approveShort")}</button>
        </div>
      )}
    </li>
  );
  return (
    <section aria-label={t("pages.readers.title")} data-page-readers className="flex flex-col gap-4">
      <SwitchRow className={cn(PANEL_CARD, "px-3 py-2.5")} label={t("pages.readers.title")} description={state.allowed ? t("pages.readers.hint") : t("pages.readers.forbidden")}
        checked={state.enabled && state.allowed} disabled={!state.allowed} onChange={(next) => void toggle(next)} />
      {pending.length > 0 && <PanelGroup label={t("pages.readers.pending", { count: String(pending.length) })}><ul className="flex flex-col gap-2">{pending.map(row)}</ul></PanelGroup>}
      {approved.length > 0 && <PanelGroup label={t("pages.readers.approved", { count: String(approved.length) })}><ul className="flex flex-col gap-2">{approved.map(row)}</ul></PanelGroup>}
    </section>
  );
}
