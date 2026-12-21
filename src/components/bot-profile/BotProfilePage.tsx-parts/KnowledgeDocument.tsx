import { Pencil } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { formatMemoryBytes, relativeTime, type MemoryDoc } from "@/lib/memory";
import { utf8Bytes } from "@/lib/soul";
import { rulesCount, type WorkspaceBudget, type WorkspaceLoad, type WorkspaceSaveResult } from "@/lib/workspace-files";
import { useScrollFade } from "../../Sidebar.tsx-parts/helpers";
import { ChatMarkdown } from "../../ChatMarkdown";
import { MarkdownEditor } from "../../markdown/MarkdownEditor";
import { PILL, PRIMARY_PILL } from "../../SettingsPrimitives";

const frequency = {
  "every-turn": "knowledge.document.every",
  "on-demand": "knowledge.document.demand",
  never: "knowledge.document.never",
} as const;

interface Props {
  doc: MemoryDoc;
  label: string;
  changedAt?: number;
  load: WorkspaceLoad;
  layout?: "inline" | "pane";
  budget?: Pick<WorkspaceBudget, "maxBytes" | "maxLines">;
  rules?: boolean;
  edit?: {
    save: (text: string, expectedHash: string) => Promise<WorkspaceSaveResult>;
    accept: (doc: MemoryDoc) => void;
  };
}

function usage(text: string, { budget, rules }: Props) {
  if (rules && budget) return rulesCount(text, budget.maxLines, budget.maxBytes);
  const bytes = utf8Bytes(text);
  const lines = text ? text.replace(/\n$/, "").split("\n").length : 0;
  return { bytes, lines, over: !!budget && (bytes > budget.maxBytes || lines > (budget.maxLines ?? Infinity)) };
}

// The surrounding movable card owns placement. Changing files must never
// carry a draft or a pending conflict across to the next file.
export function KnowledgeDocument(props: Props) {
  return <DocumentBody key={props.doc.path} {...props} />;
}

function Reader({ text, pane }: { text: string; pane: boolean }) {
  const fade = useScrollFade();
  return (
    <div {...fade} className={cn("min-w-0 overflow-auto text-[14px] leading-6 text-ink", pane ? "max-w-[620px]" : "max-h-[260px]")}>
      <ChatMarkdown text={text} inert />
    </div>
  );
}

function DocumentBody(props: Props) {
  const { doc, label, load, layout, budget, edit } = props;
  const pane = layout === "pane";
  const [draft, setDraft] = useState<MemoryDoc | null>(null);
  const [conflict, setConflict] = useState<MemoryDoc | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (conflict) notice.current?.focus();
  }, [conflict]);
  const editing = !!edit && !!draft;
  const value = editing ? draft.text : doc.text;
  const { bytes, lines, over } = usage(value, props);
  const size = formatMemoryBytes(bytes);

  function finish(next?: MemoryDoc) {
    if (next) edit?.accept(next);
    setConflict(null);
    setFailed(false);
    setDraft(null);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  async function save() {
    if (!edit || !draft || busy || over) return;
    setBusy(true);
    setFailed(false);
    try {
      const result = await edit.save(draft.text, conflict?.hash ?? draft.hash);
      if (result.ok) finish(result.doc);
      else setConflict({ ...doc, text: result.current, hash: result.currentHash });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const action = edit && !editing && (
    <button type="button" ref={trigger} onClick={() => setDraft(doc)}
      className="inline-flex h-7 w-fit shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-circle-ring bg-circle px-3 text-[13px] leading-[18px] text-ink transition-colors hover:bg-circle-hover focus-visible:outline-2 focus-visible:outline-focus">
      <Pencil size={13} aria-hidden="true" />{t("memoryManager.edit")}
    </button>
  );
  const extraLines = lines - (budget?.maxLines ?? Infinity);
  const extraBytes = bytes - (budget?.maxBytes ?? Infinity);
  const excess = [
    extraLines > 0 && t(extraLines === 1 ? "rich.code.linesOne" : "rich.code.lines", { count: extraLines }),
    extraBytes > 0 && formatMemoryBytes(extraBytes),
  ].filter(Boolean).join(" · ");
  const fraction = Math.max(bytes / Math.max(1, budget?.maxBytes ?? Infinity), lines / Math.max(1, budget?.maxLines ?? Infinity));
  const counter = budget && (
    <span className={cn("inline-flex min-w-0 items-center gap-2 text-[12px] leading-4 tabular-nums", over ? "text-danger" : "text-ink-secondary")}>
      <span aria-hidden="true" className="h-[3px] w-14 shrink-0 overflow-hidden rounded-full bg-ink/10">
        <span className={cn("block h-full", over ? "bg-danger" : fraction > 0.85 ? "bg-warning" : "bg-accent")}
          style={{ width: Math.min(100, 100 * fraction) + "%" }} />
      </span>
      <span>
        {budget.maxLines !== undefined && t("knowledge.document.lines", { lines, maxLines: budget.maxLines }) + " · "}
        {t("knowledge.document.bytes", { bytes: size, maxBytes: formatMemoryBytes(budget.maxBytes) })}
        {over && <span role="alert"> · {t("botProfile.instructions.tooLong", { amount: excess })}</span>}
      </span>
    </span>
  );
  const separator = <span aria-hidden="true" className="shrink-0">·</span>;
  const metadata = (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-4 text-ink-secondary">
      <span>{t(frequency[load])}</span>
      {!editing && <span className="inline-flex items-center gap-2">{separator}{counter ?? size}</span>}
      <span className="inline-flex min-w-0 items-center gap-2">{separator}
        <span className="font-mono text-[11px] break-all text-ink-tertiary">{doc.path}</span>
      </span>
    </p>
  );
  const body = doc.text.startsWith("# " + label + "\n") ? doc.text.slice(label.length + 3).trimStart() : doc.text;
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-2.5">
      {pane && (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-[16px] font-medium">{label}</h2>
            {props.changedAt != null && <p className="text-[12px] text-ink-secondary">
              {t("knowledge.document.changed", { when: relativeTime(props.changedAt) })}
            </p>}
          </div>
          {action}
        </div>
      )}
      {pane && metadata}
      {pane && <div className="h-px shrink-0 bg-hairline/50" />}
      {editing ? (
        <>
          {conflict && (
            <div ref={notice} tabIndex={-1} role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-warning/10 px-3 py-2 text-[12.5px] leading-[18px] text-ink">
              <span className="min-w-0 flex-1 basis-72">{t("persona.rules.conflict")}</span>
              <div className="flex max-w-full items-center gap-2">
                <button type="button" className={cn(PILL, "ui-button-sm !min-h-6 whitespace-normal")} disabled={busy} onClick={() => finish(conflict)}>{t("knowledge.document.reload")}</button>
                <button type="button" className={cn(PILL, "ui-button-sm !min-h-6 whitespace-normal")} disabled={busy || over} onClick={save}>{t("knowledge.document.overwrite")}</button>
              </div>
            </div>
          )}
          {failed && <p role="alert" className="text-[13px] text-danger">{t("attach.saveFailed")}</p>}
          <div className={cn("overflow-hidden rounded-xl border", over ? "border-danger/60" : "border-border", pane ? "bg-panel" : "bg-inset")}>
            <MarkdownEditor ariaLabel={label} value={value} onChange={text => setDraft({ ...draft, text })}
              autoFocus disabled={busy} minHeight={220} maxHeight={360} dataField={doc.path} />
          </div>
          <footer className="flex items-center gap-2">
            {counter}
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <button type="button" className={cn(PILL, "!min-h-0")} disabled={busy} onClick={() => finish(conflict ?? undefined)}>{t("common.cancel")}</button>
              <button type="button" className={cn(PRIMARY_PILL, "!min-h-0")} disabled={busy || over || !!conflict || value === doc.text} onClick={save}>{t("common.save")}</button>
            </div>
          </footer>
        </>
      ) : (
        <>
          <Reader text={body} pane={pane} />
          {!pane && metadata}
          {!pane && action}
        </>
      )}
    </div>
  );
}
