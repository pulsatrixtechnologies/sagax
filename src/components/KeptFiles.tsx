import { Check, Download, LoaderCircle, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatBytes } from "../../shared/format-bytes";
import type { KeptFile } from "../../shared/kept-file";
import { activeLocale, t } from "@/lib/i18n";
import { downloadBlob } from "@/lib/diagram-view";
import { cn } from "@/lib/cn";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { ZONE_REGISTRY } from "@/lib/ui-layout/registry";
import type { LocaleKey } from "@/locales";
import { useStoreDispatch } from "@/state/store-selector";
import { ASK_CARD_SURFACE, ASK_CHIP, ASK_CHIP_IDLE, ASK_PRIMARY_BUTTON, ASK_QUIET_BUTTON, AskSettledLine } from "./AskCard";
import { TrayTick } from "./approvals/InboxTrayCard";
import { BlockActions } from "./BlockActions";
import { FileGlyph } from "./bot-settings/LibraryGlyph";
import { UiMovableBlock, useUiCustomize } from "./ui-customize";
import { ViewerDialog } from "./ViewerDialog";
import { KeptPreview } from "./KeptPreview";

const chip = cn(ASK_CHIP, ASK_CHIP_IDLE);
const sendable = (file: KeptFile) => !["protected", "legacy"].includes(file.reason);
type Row = KeptFile & { back?: boolean };
type Action = "saved" | "retry" | "remove";

function Parts({ zone, parts }: { zone: "keptParts" | "keptRow"; parts: Record<string, ReactNode> }) {
  const ui = useUiCustomize();
  const specs = ZONE_REGISTRY[zone].components;
  const list = orderedOf(ui.draft.zones[zone], specs.map(s => s.id));
  return list.map(id => (parts[id] || ui.active) && (
    <UiMovableBlock key={id} zoneId={zone} id={id} list={list} nestedControls={zone === "keptParts"}
      label={t(specs.find(s => s.id === id)!.labelKey as LocaleKey)}>{parts[id]}</UiMovableBlock>
  ));
}

function Reason({ file, rules }: { file: Row; rules: () => void }) {
  const computer = file.computer || t("kept.computer");
  if (file.back || file.saved) return <span className="flex items-center gap-1.5"><Check size={13} className="text-success" />{file.back ? t("kept.back", { folder: file.folder }) : t("kept.saved")}</span>;
  if (file.queued) return <span className="flex items-center gap-1.5"><LoaderCircle size={13} className="animate-spin" />{file.asleep ? t("kept.queued") : t("kept.sending", { computer })}</span>;
  return <>{file.again && <><TriangleAlert size={13} className="inline text-warning" /> {t("kept.again")}</>}
    {file.reason === "other" ? file.detail : file.reason === "rule" ? <>
      <span className="max-sm:hidden">{t("kept.rule", { detail: file.detail ?? "" })}</span>
      <span className="sm:hidden">{t("kept.shortRule")}</span>
    </> : t(`kept.${file.reason}`, { computer })}
    {file.reason === "rule" && <> <button type="button" className="font-medium text-ink underline decoration-ink/30 underline-offset-2" onClick={rules}>{t("kept.viewRule")}</button></>}
  </>;
}

// Read only the active conversation. A changed session cannot inherit another
// person's rows from the transcript or a browser cache.
export function KeptFiles({ thread, bot }: { thread: string; bot: string }) {
  const url = "/api/me/kept-files/" + encodeURIComponent(thread);
  const [rows, setRows] = useState<Row[]>([]);
  const [settled, setSettled] = useState(false);
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  const revision = useRef(0);
  const [refresh, setRefresh] = useState(0);
  const [selection, pick] = useState<string>();
  const [ids, select] = useState<string[]>([]);
  const [reading, read] = useState<string>();
  const dispatch = useStoreDispatch();
  const returning = rows.some(f => f.queued && !f.asleep);
  const hasBack = rows.some(f => f.back);
  useEffect(() => {
    if (!hasBack) return;
    const timer = setTimeout(() => setRows(old => old.filter(f => !f.back)), 1300);
    return () => clearTimeout(timer);
  }, [hasBack]);
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const update = async () => {
      const version = revision.current;
      try {
        const response = await fetch(url, { signal: abort.signal, cache: "no-store" });
        if (abort.signal.aborted || version !== revision.current) return;
        if (!response.ok) { if ([401,403,404].includes(response.status)) setRows([]); return; }
        const { files } = await response.json() as { files: KeptFile[] };
        if (!Array.isArray(files) || abort.signal.aborted || version !== revision.current) return;
        setRows(old => [...files, ...old.filter(f => f.queued && !f.back && !files.some(n => n.id === f.id)).map(f => ({ ...f, back: true }))]);
        if (files.length) setSettled(true);
      } catch { /* A dropped connection leaves the last known state. */ }
      finally {
        if (!abort.signal.aborted) timer = setTimeout(update, returning ? 1300 : 6000);
      }
    };
    if (!pending) void update();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [url, refresh, returning, pending]);
  const toggle = (id: string) => select(old => old.includes(id) ? old.filter(i => i !== id) : [...old, id]);
  const rules = () => { read(undefined); dispatch({ type: "toggleAppSettings", open: true, section: "security", subPage: "security.rules" }); };
  const act = async (action: Action, files: Row[]) => {
    if (pending) return;
    revision.current++;
    setPending(true);
    pick(undefined);
    select([]);
    read(undefined);
    setError(false);
    try {
      if (action === "saved") {
        for (const file of files) {
          const response = await fetch(url + "/" + file.id, { cache: "no-store" });
          if (!response.ok) throw new Error();
          downloadBlob(await response.blob(), file.name);
        }
      }
      const ids = files.map(f => f.id);
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ids }) });
      if (!response.ok) throw new Error();
      setRows(old => old.flatMap(f => !ids.includes(f.id) ? [f] : action === "remove" ? [] : [{ ...f, saved: action === "saved", queued: action === "retry" }]));
    } catch { setError(true); }
    finally { setPending(false); setRefresh(n => n + 1); }
  };
  const { draft, active: customizing } = useUiCustomize();
  const bulkOrder = orderedOf(draft.zones.keptBulk, ["choose", "download", "resend"]);
  if (!rows.length) return settled ? <div data-kept-empty=""><AskSettledLine ariaLabel={t("kept.keptParts")}>{t("kept.empty")}</AskSettledLine></div> : null;
  const current = rows.find(f => f.id === reading);
  const buttons = (f: Row, viewer = false) => {
    const retry = sendable(f) && (!f.asleep || viewer);
    const disabled = pending || f.busy || f.queued;
    return <BlockActions zone="keptTools">
      {retry && <button key="resend" type="button" disabled={disabled} className={viewer ? ASK_PRIMARY_BUTTON : chip} onClick={() => void act("retry", [f])}>{t("kept.resend")}</button>}
      <button key="download" type="button" disabled={disabled} aria-label={t("kept.download") + " " + f.name} title={t("kept.download")}
        className={retry && !viewer ? "ui-icon-button size-7 max-sm:hidden" : chip} onClick={() => void act("saved", [f])}>
        {retry && !viewer ? <Download size={15} /> : t("kept.download")}
      </button>
    </BlockActions>;
  };
  return <>{[...new Set(rows.map(f => f.computerId))].map(id => {
    const picking = selection === id;
    const files = rows.filter(f => f.computerId === id);
    const computer = files[0]!.computer || t("kept.computer");
    const asleep = files[0]!.asleep;
    const waiting = files.filter(f => !f.saved && !f.back && !f.queued && !f.busy);
    const chosen = picking ? waiting.filter(f => ids.includes(f.id)) : waiting;
    const go = chosen.filter(sendable);
    const many = files.length > 1;
    const choose = (waiting.length > 1 || picking) && <button key="choose" type="button" className={cn(ASK_QUIET_BUTTON, "-me-2 my-0 -mt-0.5")} onClick={() => { pick(picking ? undefined : id); select([]); }}>{t(picking ? "kept.cancel" : "kept.choose")}</button>;
    const chooseFirst = bulkOrder[0] === "choose" && !customizing;
    const count = go.length;
    return <div key={id} data-kept-card="" role="group" aria-label={t("kept.keptParts")} className={cn(ASK_CARD_SURFACE, "animate-msg-in min-w-0")}>
      <Parts zone="keptParts" parts={{
        heading: <div className="flex min-w-0 items-start gap-2">
          <div className="min-w-0 flex-1 break-words text-[15px] font-semibold leading-6 text-ink">{t(many ? "kept.many" : "kept.one", { count: files.length, computer })}</div>
          {chooseFirst && <BlockActions zone="keptBulk">{choose}</BlockActions>}
        </div>,
        why: <p className="mt-0.5 text-[13px] leading-[19px] text-ink-secondary">{t(asleep ? "kept.asleep" : many ? "kept.whyMany" : "kept.whyOne", { bot, computer })}</p>,
        files: <div className="mt-2.5">{files.map(f => (
          <div key={f.id} data-kept-row={f.id} className="group flex min-w-0 items-start gap-2.5 border-t border-hairline-weak py-2">
            <span className="mt-1.5 flex w-6 shrink-0 justify-center">{picking && waiting.includes(f)
              ? <TrayTick checked={ids.includes(f.id)} label={t("kept.choose") + " " + f.name} onToggle={() => toggle(f.id)} />
              : <FileGlyph threadId={thread} file={{ id: f.id, messageId: f.id, path: f.name, name: f.name, source: "written", size: f.bytes, at: 0, available: false }} />}</span>
            <div className="min-w-0 flex-1"><Parts zone="keptRow" parts={{
              name: <div className="flex min-w-0 items-baseline gap-2">
                <button type="button" title={f.name} disabled={f.back} onClick={() => picking && waiting.includes(f) ? toggle(f.id) : read(f.id)}
                  className="min-w-0 truncate rounded text-start text-[14px] font-medium leading-5 text-ink hover:underline focus-visible:ring-2 focus-visible:ring-focus">{f.name}</button>
                <span className="shrink-0 text-[12px] tabular-nums text-ink-tertiary max-sm:hidden">{formatBytes(f.bytes, activeLocale())}</span>
              </div>,
              cause: <div aria-live="polite" className="break-words text-[12.5px] leading-[18px] text-ink-secondary"><Reason file={f} rules={rules} /></div>,
            }} /></div>
            {!picking && !f.back && !f.queued && <div className="mt-1 flex shrink-0 items-center gap-1">
              {f.saved ? <BlockActions zone="keptTools"><button key="remove" type="button" disabled={pending || f.busy} className={ASK_QUIET_BUTTON} onClick={() => void act("remove", [f])}>{t("kept.remove")}</button></BlockActions> : buttons(f)}
            </div>}
          </div>
        ))}</div>,
        all: (customizing || picking || waiting.length > 1 || (asleep && count > 0)) && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline-weak pt-3">
          {picking && <span className="me-auto text-[12.5px] text-ink-secondary">{t("kept.chosen", { count: chosen.length })}</span>}
          <BlockActions zone="keptBulk">
            {!chooseFirst && choose}
            {(picking || waiting.length > 1) && <button key="download" type="button" disabled={pending || !chosen.length} className={chip} onClick={() => void act("saved", chosen)}>{t(!picking ? "kept.saveAll" : chosen.length > 1 ? "kept.saveMany" : "kept.download", { count: chosen.length })}</button>}
            {count > 0 && (picking || count > 1 || asleep) && <button key="resend" type="button" disabled={pending} className={ASK_PRIMARY_BUTTON} onClick={() => void act("retry", go)}>{t(asleep ? "kept.wake" : picking && count !== chosen.length ? "kept.sendSome" : count > 1 ? "kept.sendMany" : "kept.resend", { count, total: chosen.length })}</button>}
          </BlockActions>
        </div>,
      }} />
      {error && <p role="alert">{t("kept.error")}</p>}
    </div>;
  })}
  {current && <ViewerDialog title={current.name} returnFocus={null} onClose={() => read(undefined)} bodyClassName="overflow-y-auto" actions={buttons(current, true)}>
    <div className="mx-auto w-full max-w-[720px] px-5 py-6 text-[15px] sm:py-10">
      <p className="mb-6 rounded-xl bg-inset px-3.5 py-2.5 text-[13px] leading-[19px] text-ink-secondary"><Reason file={current} rules={rules} /></p>
      <KeptPreview name={current.name} url={url + "/" + current.id} />
    </div>
  </ViewerDialog>}</>;
}
