// A form filled in from a document (shared/widget-document-form.ts). Each field
// is the ordinary widget field (so its Select is the same picker), with where
// in the document the value came from under it. A change the person makes is
// sent to the server as a correction, which keeps it when extraction goes on;
// one the server refuses says why and the field goes back to its last kept
// value. The head says what Create adds and where, as the bot declared it.
// Create is the card's confirm press: it goes at once. The outcome (the created
// record, or why nothing was created) is drawn here, not folded away.
import { Check, CircleAlert, ExternalLink, LoaderCircle, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { RecordLink } from "@/components/RecordLink";
import { openExternalLink } from "@/lib/app-links";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { widgetFieldOptions, widgetFields, widgetString, type WidgetPayload, type WidgetRoot, type WidgetSettled } from "../../../shared/widget";
import { WidgetFieldView } from "./WidgetFields";
import { useWidgetForm, WidgetButton } from "./WidgetControls";
import { newWidgetSendId, sendWidgetAction } from "./widget-send";
import { DOCUMENT_FORM_CORRECT, documentFormTarget } from "../../../shared/widget-document-form";

/** How long a changed field waits for more typing before it is kept. */
const KEEP_MS = 500;

interface Shown { name: string; source?: { page?: string; passage?: string }; corrected?: boolean }

export function WidgetDocumentForm({ root, payload, botId, threadId, messageId, settled, pending, problem, surface }: {
  root: WidgetRoot;
  payload: WidgetPayload;
  botId: string;
  threadId?: string;
  messageId: string;
  settled?: WidgetSettled;
  pending?: string;
  problem?: string;
  surface: string;
}) {
  const form = useWidgetForm();
  const rev = payload.rev ?? 0;
  const shown = useMemo(() => new Map((Array.isArray(root.documentFields) ? root.documentFields as Shown[] : []).map((entry) => [entry.name, entry])), [root]);
  const fields = useMemo(() => widgetFields(root), [root]);
  const kept = useRef<Record<string, string>>({});
  const timer = useRef<number | undefined>(undefined);
  /** Why the server refused the last correction, until one is kept. */
  const [refused, setRefused] = useState<string>();
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  // The server's own value for each field, as of this card: only a different one is a correction.
  const known = useMemo(() => Object.fromEntries(fields.map((field) => [field.name, widgetString(field.node, "defaultValue") ?? ""])), [fields]);
  useEffect(() => { kept.current = { ...known }; }, [known]);
  useEffect(() => {
    if (settled) return;
    const changed = fields.find((field) => typeof form.values[field.name] === "string" && form.values[field.name] !== kept.current[field.name]);
    if (!changed) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const value = String(form.values[changed.name]);
      const accepted = known[changed.name] ?? "";
      kept.current[changed.name] = value;
      void sendWidgetAction({ botId, threadId, messageId, ref: DOCUMENT_FORM_CORRECT, rev, values: { [changed.name]: value }, sendId: newWidgetSendId() }).then((result) => {
        if (!mounted.current) return;
        if (result.ok) return setRefused(undefined);
        // not kept: the field shows the last value the server has, and says why
        kept.current[changed.name] = accepted;
        form.setValue(changed.name, accepted);
        setRefused(result.error ?? t("widget.sendFailed"));
      });
    }, KEEP_MS);
    return () => window.clearTimeout(timer.current);
  }, [form.values, fields, known, settled, botId, threadId, messageId, rev]);

  const title = widgetString(root, "title");
  const document = widgetString(root, "caption");
  const pages = root.pages && typeof root.pages === "object" ? root.pages as { read: number; total?: number } : undefined;
  const result = payload.documentForm?.result;
  const target = documentFormTarget(root.target);
  const alert = problem ?? refused ?? (result?.state === "failed" ? t("widget.documentForm.failed", { reason: result.error ?? "" }) : undefined);
  const discarded = settled?.tone === "cancel";
  const creating = settled !== undefined && !discarded && result === undefined;
  const open = result?.state === "created" ? result : undefined;

  return (
    <section data-widget={messageId} data-document-form aria-label={title ?? document ?? t("widget.documentForm.aria")} aria-busy={creating || pending !== undefined || undefined}
      className={cn(surface, "max-w-[600px] min-w-0")}>
      <header className="px-4 pt-3.5 pb-2">
        {title && <h3 dir="auto" className="truncate text-[15px] font-semibold leading-6 text-ink">{title}</h3>}
        <p className="flex flex-wrap items-center gap-x-2 text-[13px] leading-snug text-ink-secondary">
          {document && <bdi dir="auto" className="min-w-0 truncate">{document}</bdi>}
          {pages && <span data-document-pages className="tabular-nums text-ink-tertiary">{pages.total !== undefined ? t("widget.documentForm.pagesOf", { read: pages.read, total: pages.total }) : t("widget.documentForm.pages", { read: pages.read })}</span>}
        </p>
        {target && (
          // #10170: the target in plain words only; the connector's tool name
          // is not the person's to read
          <p data-document-target className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 text-[13px] leading-snug text-ink">
            <span dir="auto" className="min-w-0 break-words">{t("widget.documentForm.target", { what: target.what, where: target.where })}</span>
          </p>
        )}
      </header>
      <ul className="flex flex-col gap-3.5 px-4 pb-3.5">
        {fields.map((field) => {
          const about = shown.get(field.name);
          const empty = !String(form.values[field.name] ?? "").trim();
          const choosing = empty && widgetFieldOptions(field.node).length > 0;
          const page = about?.source?.page;
          return (
            <li key={field.name} data-document-field={field.name} className="flex min-w-0 flex-col gap-1">
              <WidgetFieldView node={field.node} where={{ axis: "col", gap: 6 }} />
              <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12px] leading-4 text-ink-tertiary">
                {choosing && <span data-document-choose className="font-medium text-accent-text">{t("widget.documentForm.choose")}</span>}
                {about?.corrected && !settled && <span data-document-corrected>{t("widget.documentForm.corrected")}</span>}
                {page && <span data-document-page>{/^\d+$/.test(page) ? t("widget.documentForm.page", { page }) : page}</span>}
                {about?.source?.passage && <q dir="auto" data-document-passage className="min-w-0 truncate">{about.source.passage}</q>}
              </p>
            </li>
          );
        })}
      </ul>
      {alert && (
        <p role="alert" className="mx-4 mb-3 flex items-start gap-2 border-t border-ink/[0.12] pt-3 text-[13px] leading-[18px] text-danger">
          <CircleAlert aria-hidden="true" size={14} className="mt-0.5 shrink-0" />
          <span dir="auto" className="min-w-0 break-words">{alert}</span>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-ink/[0.08] px-4 py-3">
        {creating && <p role="status" data-document-creating className="flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary"><LoaderCircle aria-hidden="true" size={14} className="animate-spin" />{t("widget.documentForm.creating")}</p>}
        {discarded && <p role="status" data-document-discarded className="flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary"><X aria-hidden="true" size={14} />{settled?.label}</p>}
        {open && (
          <p role="status" data-document-created className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] font-medium text-ink">
            <Check aria-hidden="true" size={14} className="shrink-0 text-accent-text" />
            <span>{t("widget.documentForm.created")}</span>
            {open.record
              ? <RecordLink record={open.record}>{open.label ?? open.record.id}</RecordLink>
              : open.url
                ? <button type="button" data-document-link onClick={() => void openExternalLink(open.url!)} className="inline-flex min-w-0 items-center gap-1 text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
                  <bdi dir="auto" className="truncate">{open.label ?? open.url}</bdi><ExternalLink aria-hidden="true" size={12} />
                </button>
                : <bdi dir="auto">{open.label}</bdi>}
          </p>
        )}
        {!settled && (
          <>
            <WidgetButton actionRef="cancel" label={form.actions.get("cancel")?.label} look="outline" />
            <span className="ms-auto" />
            <WidgetButton actionRef="confirm" label={form.actions.get("confirm")?.label} look="primary" />
          </>
        )}
      </div>
    </section>
  );
}
