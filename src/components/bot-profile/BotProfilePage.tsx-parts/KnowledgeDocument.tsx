import { Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { formatMemoryBytes, type MemoryDoc } from "@/lib/memory";
import { utf8Bytes } from "@/lib/soul";
import { rulesCount, type WorkspaceBudget, type WorkspaceLoad, type WorkspaceSaveResult } from "@/lib/workspace-files";
import { useScrollFade } from "../../Sidebar.tsx-parts/helpers";
import { ChatMarkdown } from "../../ChatMarkdown";
import { MarkdownEditor } from "../../markdown/MarkdownEditor";
import { PILL, PRIMARY_PILL } from "../../SettingsPrimitives";
import { LOAD_LABEL } from "../../bot-settings/WorkspaceFilesSection.tsx-parts/helpers";

interface Props {
  doc: MemoryDoc;
  label: string;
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
  const metadata = (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-4 text-ink-secondary">
      <span>{t(LOAD_LABEL[load])} ·</span>
      <span className={cn("inline-flex flex-wrap items-center gap-2 tabular-nums", over && "text-danger")}>
        {budget && <span aria-hidden="true" className="h-[3px] w-14 overflow-hidden rounded-full bg-ink/10">
          <span className={cn("block h-full", over ? "bg-danger" : bytes > budget.maxBytes * 0.85 ? "bg-warning" : "bg-accent")}
            style={{ width: Math.min(100, 100 * bytes / Math.max(1, budget.maxBytes)) + "%" }} />
        </span>}
        {budget?.maxLines !== undefined
          ? t("persona.rules.counter", { lines, maxLines: budget.maxLines, bytes: size, maxBytes: formatMemoryBytes(budget.maxBytes) })
          : budget ? t("persona.files.budgetBytes", { bytes: size, maxBytes: formatMemoryBytes(budget.maxBytes) }) : size}
        {" ·"}
      </span>
      <span className="min-w-0 font-mono text-[11px] break-all text-ink-tertiary">{doc.path}</span>
    </p>
  );
  const body = doc.text.startsWith("# " + label + "\n") ? doc.text.slice(label.length + 3).trimStart() : doc.text;
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <h2 className={cn("min-w-0 flex-1 break-words font-medium", pane ? "text-[16px]" : "text-[14px]")}>{label}</h2>
        {pane && action}
      </div>
      {pane && metadata}
      {pane && <div className="h-px shrink-0 bg-hairline/50" />}
      {editing ? (
        <>
          {conflict && (
            <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-warning/10 px-3 py-2 text-[12.5px] leading-[18px] text-ink">
              <span className="min-w-0 flex-auto">{t("persona.rules.conflict")}</span>
              <button type="button" className={PILL} disabled={busy} onClick={() => finish(conflict)}>{t("persona.rules.reload")}</button>
              <button type="button" className={PILL} disabled={busy || over} onClick={save}>{t("persona.rules.overwrite")}</button>
            </div>
          )}
          {failed && <p role="alert" className="text-[13px] text-danger">{t("attach.saveFailed")}</p>}
          <div className={cn("overflow-hidden rounded-xl border", over ? "border-danger/60" : "border-border", pane ? "bg-panel" : "bg-inset")}>
            <MarkdownEditor ariaLabel={label} value={value} onChange={text => setDraft({ ...draft, text })}
              autoFocus disabled={busy} minHeight={220} maxHeight={360} dataField={doc.path} />
          </div>
          {!pane && metadata}
          {over && <p role="alert" className="text-[12px] text-danger">{t("botProfile.instructions.tooLong")}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={PILL} disabled={busy} onClick={() => finish(conflict ?? undefined)}>{t("common.cancel")}</button>
            {!conflict && <button type="button" className={PRIMARY_PILL} disabled={busy || over || value === doc.text} onClick={save}>{t("common.save")}</button>}
          </div>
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
