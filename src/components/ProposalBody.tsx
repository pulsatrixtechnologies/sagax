// The body of a proposal card (a learned skill, a routine, a profile change,
// a rule, a team setup), in the chat and in the composer's box: one or two
// lines of summary in the interface font, then the complete text behind a
// disclosure. #2946: no giant raw block in the chat, nothing removed,
// everything one click away (a learned skill's SKILL.md, source and sha).
import { skillScanWarningText } from "@/lib/skill-scan-warning";
import { useLayoutEffect, useRef, useState } from "react";
import { AlertTriangle, ChevronDown } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { SkillRequestOldBuildNotice, SkillRequestPreview } from "@/components/SkillRequestPreview";
import type { RulesChangeRequestCardData } from "../../shared/rules-change-request";
import { ruleRequestLines, rulesChangeLines } from "./approval-card-display";
import type { RuleRequestCardData } from "../../shared/rule-request";
import type { SkillRequestCardData, SkillBatchCardItem, SkillBatchOutcome } from "../../shared/skill-request";
import { withoutRecordLinks } from "../../shared/record-cards";
import { CardRecordText } from "./CardRecordText";
import { useRequestReview, watchReviewText } from "@/lib/request-review";
import { requestOpen, useMarkedRef } from "@/lib/shell-facts";

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

/** The first paragraph of a proposal's text, on one line: what the card
 * reads as before its disclosure is opened. A learned skill reads as its gist. */
export function proposalSummary(text: string | undefined, skillRequest?: SkillRequestCardData): string {
  const gist = collapse(skillRequest?.gist ?? "");
  if (gist) return gist;
  const first = (text ?? "").trim().split(/\n\s*\n/)[0] ?? "";
  return collapse(first);
}

function batchOutcomeLabel(outcome: SkillBatchOutcome | undefined): string {
  if (outcome === "installed") return t("approval.skillBatch.installed");
  if (outcome === "refused") return t("approval.skillBatch.refused");
  if (outcome === "failed") return t("approval.skillBatch.failed");
  return t("approval.skillBatch.waiting");
}

function SkillBatchLines({ items, settled }: { items: readonly SkillBatchCardItem[]; settled: boolean }) {
  return (
    <ul className="mt-1 flex flex-col gap-1" data-skill-batch="">
      {items.map((item) => (
        <li key={item.stagedId || item.name} className="break-words text-[13px]" data-skill-batch-item={item.name}>
          <span className="font-medium text-ink">
            {item.action === "create" ? t("approval.action.enable") : t("approval.action.update")} {item.name}
          </span>{" "}
          <span className="shrink-0 text-ink-secondary">
            {settled && (!item.outcome || item.outcome === "waiting") ? t("skillRequest.unknownSource") : batchOutcomeLabel(item.outcome)}
            {item.detail ? ` ${item.detail}` : ""}
          </span>
          <div className="text-ink-secondary">{t("skillRequest.source", { source: item.source || t("skillRequest.unknownSource") })}</div>
          {item.warnings?.map((warning, index) => (
            <div key={index} className="text-warning">{skillScanWarningText(warning)}</div>
          ))}
        </li>
      ))}
    </ul>
  );
}

const INSTRUCTIONS = /\n\n(Instructions ?:)\n/;

/** The whole request, read before it is confirmed. The server writes each
 * field on one line (server/routines/routine-card-text.ts), then the
 * instructions after the first blank line. Each field is its own block, its
 * wrapped words set in, so no wrapped word can stand where a label does; the
 * instructions are a block of their own. Nothing is cut: the text scrolls, in
 * its own box or, over the composer, with the card, whose answers stay put.
 * In a low pane the box leaves room for the header, the answers and the
 * composer (18rem), so its first line and its answers are in sight together. */
function RequestText({ text, print, ariaLabel }: { text: string; print: string; ariaLabel: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const openRef = useMarkedRef(ref, requestOpen);
  useLayoutEffect(() => {
    if (ref.current) return watchReviewText(print, ref.current);
  }, [print, text]);
  const found = INSTRUCTIONS.exec(text);
  const fields = (found ? text.slice(0, found.index) : text).split("\n");
  return (
    <div
      ref={openRef}
      tabIndex={0}
      role="group"
      aria-label={ariaLabel}
      data-request-text=""
      className="mt-1.5 max-h-[min(40dvh,22rem,max(3rem,100cqh_-_18rem))] overflow-auto [[data-approval-fallback]_&]:max-h-none [[data-approval-fallback]_&]:overflow-visible rounded-lg bg-inset px-3 py-2 text-[12.5px] leading-relaxed text-ink focus-visible:outline-2 focus-visible:outline-focus"
    >
      {fields.map((field, index) => {
        const label = /^[^:"]{1,60}? ?: /.exec(field)?.[0] ?? "";
        return (
          <div key={index} data-request-field="" className="mb-1 whitespace-pre-wrap break-words ps-4 -indent-4">
            {label && <span className="font-medium text-ink-secondary">{label}</span>}{field.slice(label.length)}
          </div>
        );
      })}
      {found && (
        <div className="mt-2 border-t border-hairline/40 pt-2">
          <div className="font-medium text-ink-secondary">{found[1]}</div>
          <div data-request-instructions="" className="mt-0.5 whitespace-pre-wrap break-words">{text.slice(found.index + found[0].length)}</div>
        </div>
      )}
    </div>
  );
}

export function ProposalBody({
  text,
  skillRequest,
  ruleRequest,
  rulesChangeRequest,
  settled = false,
  ariaLabel,
  reviewPrint,
  startsOpen = false,
}: {
  /** the card's complete text (its subtitle, or the pending detail) */
  text?: string;
  skillRequest?: SkillRequestCardData;
  /** an approval rule (#10168): read piece by piece in the app's language */
  ruleRequest?: RuleRequestCardData;
  rulesChangeRequest?: RulesChangeRequestCardData;
  settled?: boolean;
  /** aria-label of the complete text once shown */
  ariaLabel: string;
  /** the card is confirmed only once this text was read whole (lib/request-review.ts) */
  reviewPrint?: string;
  /** its yes covers the whole text (`wholeText`): written from the start and to its end, with no press; its answer
   * says it was shown once it was on screen (lib/request-review.ts wholeTextShown) */
  startsOpen?: boolean;
}) {
  const [ownOpen, setOwnOpen] = useState(startsOpen);
  const review = useRequestReview(reviewPrint);
  const open = review ? review.open : ownOpen;
  const toggle = () => review ? review.setOpen(!open) : setOwnOpen((value) => !value);
  const batch = skillRequest?.batch;
  // #10168: a rule card reads its pieces whole, in the app's language; the
  // server's one-paragraph copy is never what the person confirms.
  const rule = rulesChangeRequest ? rulesChangeLines(rulesChangeRequest) : ruleRequest ? ruleRequestLines(ruleRequest) : [];
  const summary = rule.length || batch?.length ? "" : proposalSummary(text, skillRequest);
  const full = (text ?? "").trim();
  // a skill always has its SKILL.md behind the disclosure; another proposal
  // only when its text says more than the summary line; a rule shows all
  const hasMore = !rule.length && (Boolean(skillRequest) || (full !== "" && collapse(full) !== summary));
  const warnings = batch?.every(item => item.warnings) ? [] : skillRequest?.warnings.filter((warning) => warning.trim()) ?? [];
  return (
    <div data-proposal-body="">
      {batch && <SkillBatchLines items={batch} settled={settled} />}
      {rule.length > 0 && (
        <div data-proposal-rule="" className="mt-1 flex flex-col gap-1">
          {rule.map((line, index) => (
            <div key={index} data-proposal-rule-line="" className={cn("text-[13px] leading-snug text-ink-secondary",
              rulesChangeRequest ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "break-words")}>{line}</div>
          ))}
        </div>
      )}
      {summary && (
        <p data-proposal-summary="" className="mt-1 line-clamp-2 break-words text-[13px] leading-snug text-ink-secondary" title={withoutRecordLinks(summary)}>
          <CardRecordText text={summary} />
        </p>
      )}
      {warnings.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-0.5 text-[12px] text-warning" data-proposal-warnings="">
          {warnings.map((warning) => (
            <li key={warning} className="flex items-start gap-1.5">
              <AlertTriangle size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">{skillScanWarningText(warning)}</span>
            </li>
          ))}
        </ul>
      )}
      {skillRequest && <SkillRequestOldBuildNotice request={skillRequest} />}
      {hasMore && (
        <div className="mt-1.5" data-proposal-details={open ? "open" : "closed"}>
          {/* closed, the card's own "View the request" opens it */}
          {(!review || open) && <button
            type="button"
            aria-expanded={open}
            {...(skillRequest ? { "data-skill-md-toggle": "" } : {})}
            onClick={toggle}
            className="inline-flex items-center gap-1 rounded-md py-0.5 text-[12.5px] font-medium text-ink-secondary hover:text-ink"
          >
            <ChevronDown size={13} aria-hidden="true" className={cn("transition-transform", open ? "rotate-0" : "-rotate-90")} />
            {skillRequest
              ? open ? t("skillRequest.hideSkillMd") : t("skillRequest.viewSkillMd")
              : open ? t("approval.details.hideFull") : t("approval.details.viewFull")}
          </button>}
          {open && (
            <>
              {full && reviewPrint && <RequestText text={full} print={reviewPrint} ariaLabel={ariaLabel} />}
              {full && !reviewPrint && (
                <pre
                  tabIndex={0}
                  aria-label={ariaLabel}
                  className={cn("mt-1.5 whitespace-pre-wrap break-words rounded-lg bg-inset px-3 py-2 font-mono text-[12px] leading-relaxed text-ink", !startsOpen && "max-h-40 overflow-auto")}
                >
                  {full}
                </pre>
              )}
              {skillRequest && <SkillRequestPreview request={skillRequest} />}
            </>
          )}
        </div>
      )}
    </div>
  );
}
