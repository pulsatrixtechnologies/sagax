import type { ToolApprovalView } from "./approval-card-display";
import { TechnicalDetails } from "./ApprovalParts";
import { CardRecordRefs } from "./CardRecordText";
import { t } from "@/lib/i18n";
import { en, type LocaleKey } from "@/locales";
import { cn } from "@/lib/cn";
import { redactSecretsInText } from "../../shared/redact";

/** An argument's name as the card reads it: the catalog's words for the
 * common ones, else the tool's own name with its separators opened. */
function factName(key: string): { text: string; known: boolean } {
  const id = `approval.fact.${key.replace(/[_-]+(\w)/g, (_match, next: string) => next.toUpperCase())}`;
  return Object.hasOwn(en, id)
    ? { text: t(id as LocaleKey), known: true }
    : { text: key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " "), known: false };
}

/** The arguments the card shows as rows, without the one already written
 * above them (`shownText`). */
export function approvalFacts(view: ToolApprovalView, shownText?: string): Array<[{ text: string; known: boolean }, string]> {
  // Only show facts present in the held call. Unstructured and nested inputs
  // are still available in the existing technical disclosure.
  let facts: Array<[{ text: string; known: boolean }, string]> = [];
  try {
    const args: unknown = JSON.parse(redactSecretsInText(view.args ?? ""));
    if (args && Object.getPrototypeOf(args) === Object.prototype) {
      facts = Object.entries(args).flatMap(([key, value]) => {
        const scalar = (item: unknown) => typeof item === "string" || typeof item === "number" || typeof item === "boolean";
        const label = factName(key);
        if (scalar(value) && String(value) !== shownText) return [[label, String(value)]];
        if (Array.isArray(value) && value.length && value.every(scalar)) return [[label, value.join(", ")]];
        return [];
      });
    }
  } catch {
    // The provider may send text, or a truncated argument payload.
  }
  return facts;
}

export function ApprovalFacts({ view, tool, shownText }: { view: ToolApprovalView; tool: string; shownText?: string }) {
  const facts = approvalFacts(view, shownText);
  return (
    <div className="mt-3 rounded-2xl bg-inset px-3.5 py-2.5">
      <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]">
        <dt className="text-ink-secondary">{t("approval.details.tool")}</dt>
        <dd className="break-all font-mono text-[12px] text-ink">{view.tool ?? tool}</dd>
        {facts.map(([key, value], index) => (
          <div key={index} className="contents">
            <dt className={cn("max-w-32 break-words text-ink-secondary", !key.known && "capitalize")}>{key.text}</dt>
            {/* M-20261210-001: an argument is shown whole; a record it names is a chip beside it */}
            <dd className="whitespace-pre-wrap break-words text-ink">{value}<CardRecordRefs text={value} /></dd>
          </div>
        ))}
      </dl>
      {(view.args || view.server) && <TechnicalDetails tool={view.tool ?? tool} server={view.server} args={view.args} />}
    </div>
  );
}

/** The masked desktop return arguments are the exact scope of this answer. */
export function returnPathsOf(view: ToolApprovalView | undefined): string[] | undefined {
  if (!view?.args || !view.args.includes('"returnPaths"')) return;
  try {
    const paths: unknown = JSON.parse(view.args).returnPaths;
    if (Array.isArray(paths) && paths.length && paths.every(path => typeof path === "string")) return paths;
  } catch {
    // A partial argument stays in the ordinary technical details.
  }
  return;
}

export function ReturnPaths({ paths }: { paths: string[] }) {
  return (
    <ol data-return-paths="" aria-label={t("approval.resource.files")} tabIndex={0}
      className="menu-scroll mt-2 max-h-[min(14rem,28dvh)] min-w-0 list-decimal overflow-y-auto overscroll-contain rounded-xl bg-inset py-2 pe-3 ps-9 text-[13px] leading-6 text-ink-secondary marker:text-ink-tertiary focus-visible:ring-2 focus-visible:ring-focus">
      {paths.map((path, index) => <li key={index} className="whitespace-pre-wrap [overflow-wrap:anywhere]"><bdi>{path}</bdi></li>)}
    </ol>
  );
}
