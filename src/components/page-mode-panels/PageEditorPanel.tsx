// Edit mode of an open page: the person's own edit of the version on
// screen, saved as a new version (and published, when the page is online).
import { useEffect, useRef, useState } from "react";
import { BoardItems } from "./BoardItems";
import { PageBoard } from "./PageBoard";
import { Pencil, Save, Shapes } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/store";
import { PAGE_KINDS, type PageKind, type PublishedPageSummary } from "../../../shared/published-pages";
import { ACCESS_LABEL } from "../page-controls";
import { PillSelect } from "../SettingsPrimitives";
import { PageModePanel, PANEL_CARD, PANEL_GROUND_FIELD, PanelIntro, PanelLoading, PanelNotice, PanelRetry, type PanelShell } from "./PageModePanel";
import { republishBody, type PageCall, type PanelRead } from "./page-mode-data";

const KIND_LABEL: Record<PageKind, "pages.kind.html" | "pages.kind.markdown" | "pages.kind.presentation" | "pages.kind.design"> = {
  html: "pages.kind.html",
  markdown: "pages.kind.markdown",
  presentation: "pages.kind.presentation",
  design: "pages.kind.design",
};

/** A foot button whose long label (the access it publishes with) ends with an ellipsis. */
const FOOT_BUTTON = "ui-button min-w-0 max-w-full";
/** Save, and Save and publish under it: two long labels, one per line, the same width. */
const FOOT_PAIR = "flex flex-col gap-2 [&>button]:w-full";

export function PageEditorPanel({ shell, pageId, version, page, busy, call, onSaved }: {
  shell: PanelShell;
  pageId: string;
  version: number;
  page: PublishedPageSummary;
  busy: boolean;
  call: PageCall;
  onSaved(page: PublishedPageSummary, version: number): void;
}) {
  const [drawing, setDrawing] = useState(false);
  const [source, setSource] = useState<string | null>(null);
  const [kind, setKind] = useState<PageKind>("html");
  const [saved, setSaved] = useState("");
  const [read, setRead] = useState<PanelRead>("loading");
  const [attempt, setAttempt] = useState(0);
  /** What the person typed for themselves: it survives a retry, failed or not. */
  const draft = useRef<{ pageId: string; version: number; source: string; kind: PageKind } | null>(null);
  useEffect(() => {
    let live = true;
    const edited = draft.current !== null && draft.current.pageId === pageId && draft.current.version === version ? draft.current : null;
    if (!edited) { setSource(null); setRead("loading"); }
    api<{ version: { kind: PageKind }; content: string }>(`/api/pages/${encodeURIComponent(pageId)}/versions/${version}/source`)
      .then((answer) => {
        if (!live) return;
        // the person's draft wins over what the server holds
        if (!edited) { setSource(answer.content); setKind(answer.version.kind); }
        setRead("ready");
      })
      // the editor still opens, empty: the person can write the page again;
      // a draft already typed stays, the read failed or not
      .catch(() => { if (live) { if (!edited) setSource(""); setRead("failed"); } });
    return () => { live = false; };
  }, [pageId, version, attempt]);
  const save = async (publish: boolean) => {
    setSaved("");
    const answer = await call<{ page: PublishedPageSummary; version: number }>("/versions", { method: "POST", body: JSON.stringify({ kind, content: source ?? "" }) });
    if (!answer) return;
    let next = answer.page;
    if (publish) {
      const published = await call<{ page: PublishedPageSummary }>("/publish", { method: "POST", body: JSON.stringify(republishBody(page, answer.version)) });
      if (published) next = published.page;
    }
    onSaved(next, answer.version);
    setSaved(publish && next.currentVersion === answer.version ? t("pages.editor.savedPublished", { n: String(answer.version) }) : t("pages.editor.saved", { n: String(answer.version) }));
  };
  const live = page.status === "published";
  const publishLabel = t("pages.editor.savePublish", { access: t(ACCESS_LABEL[page.access]) });
  return (
    <PageModePanel {...shell} panel="edit" icon={Pencil}
      footer={source !== null && <>
        {saved && <p role="status" data-page-editor-saved className="text-[12px] leading-4 text-success">{saved}</p>}
        <div className={live ? FOOT_PAIR : "flex justify-end"}>
          <button type="button" data-page-editor-save disabled={busy || !source.trim()} className={FOOT_BUTTON} onClick={() => void save(false)}>
            <Save size={13} aria-hidden="true" className="shrink-0" /><span className="truncate">{t("pages.editor.save")}</span>
          </button>
          {live && (
            <button type="button" data-page-editor-publish disabled={busy || !source.trim()} title={publishLabel} className={cn(FOOT_BUTTON, "ui-button-primary")} onClick={() => void save(true)}>
              <span className="truncate">{publishLabel}</span>
            </button>
          )}
        </div>
      </>}>
      <PanelIntro>{t("pages.editor.intro")}</PanelIntro>
      <BoardItems items={{open:<button className="ui-button" data-open-board onClick={()=>setDrawing(true)}><Shapes size={16}/>{t("pages.board.open")}</button>}}/>
      {drawing && <PageBoard key={pageId} pageId={pageId} title={page.title} close={()=>setDrawing(false)}/>}
      {read === "failed" && <PanelNotice tone="danger" action={<PanelRetry onRetry={() => setAttempt((n) => n + 1)} />}>{t("pages.editor.loadFailed")}</PanelNotice>}
      {source === null ? <PanelLoading rows={3} /> : (
        <section aria-label={t("pages.edit")} className="flex min-h-0 flex-1 flex-col gap-2">
          <div className={cn(PANEL_CARD, "flex items-center justify-between gap-3 py-1.5 pl-3 pr-1.5")}>
            <span className="text-[13px] leading-[18px] text-ink">{t("pages.editor.kind")}</span>
            <PillSelect ariaLabel={t("pages.editor.kind")} value={kind} onChange={setKind} options={PAGE_KINDS.map((entry) => ({ value: entry, label: t(KIND_LABEL[entry]) }))} />
          </div>
          <textarea data-page-editor aria-label={t("pages.edit")} spellCheck={false} value={source} onChange={(event) => { const next = event.target.value; draft.current = { pageId, version, source: next, kind }; setSource(next); }}
            className={cn(PANEL_GROUND_FIELD, "min-h-[280px] flex-1 resize-none font-mono text-[12px]")} />
          {kind === "presentation" && <p className="px-0.5 text-[12px] leading-4 text-ink-secondary">{t("pages.editor.presentationHint")}</p>}
          {kind === "design" && <p className="px-0.5 text-[12px] leading-4 text-ink-secondary">{t("pages.editor.designHint")}</p>}
        </section>
      )}
    </PageModePanel>
  );
}
