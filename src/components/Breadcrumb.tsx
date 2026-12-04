// The trail above a page title in a panel that opens pages inside its own
// window (Connect apps > Browse Bots, Connect apps > Productivity): a round
// back button, then the pages above as links and the current one, as the reference
// design's thread breadcrumb (chevron-left, a crumb per level, chevron-right
// between). Escape and Cmd/Ctrl+[ go back in the panels that show it.
import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { shortcutBackLabel } from "@/lib/back-shortcut";

export interface Crumb {
  label: string;
  /** Jump back to this level. */
  onSelect: () => void;
}

/** The round back button of a page (the breadcrumb's, the Achievements
 * page's header): Escape and Cmd/Ctrl+[ in its tooltip. */
export function BackButton({ onBack, data }: { onBack: () => void; data?: Record<string, string> }) {
  const label = t("breadcrumb.back");
  return (
    <button
      type="button"
      onClick={onBack}
      aria-label={label}
      title={`${label} (${shortcutBackLabel()})`}
      className="flex size-7 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-hover hover:text-ink"
      {...data}
    >
      <ChevronLeft size={16} aria-hidden="true" />
    </button>
  );
}

export function Breadcrumb({ trail, current, onBack, backData }: {
  /** The levels above the current page, the outermost first. */
  trail: readonly Crumb[];
  /** absent: the page names itself below (a detail's own name), not twice */
  current?: string;
  onBack: () => void;
  /** Extra data attribute on the back button (tests, tours). */
  backData?: Record<string, string>;
}) {
  return (
    <div className="-ml-1.5 mb-1 flex min-w-0 items-center gap-1" data-breadcrumb="">
      <BackButton onBack={onBack} data={{ "data-breadcrumb-back": "", ...backData }} />
      <nav aria-label={t("breadcrumb.aria")} className="min-w-0">
        <ol className="flex min-w-0 items-center gap-0.5 text-[12.5px] leading-[18px]">
          {trail.map((crumb, index) => (
            <li key={`${index}:${crumb.label}`} className="flex min-w-0 items-center gap-0.5">
              <button
                type="button"
                onClick={crumb.onSelect}
                className="truncate rounded-md px-1.5 py-0.5 text-ink-secondary hover:bg-hover hover:text-ink"
                data-breadcrumb-crumb={index}
              >
                {crumb.label}
              </button>
              {(current !== undefined || index < trail.length - 1) && <ChevronRight size={13} className="shrink-0 text-ink-tertiary" aria-hidden="true" />}
            </li>
          ))}
          {current !== undefined && (
            <li aria-current="page" className="truncate px-1.5 py-0.5 font-medium text-ink" data-breadcrumb-current="">
              {current}
            </li>
          )}
        </ol>
      </nav>
    </div>
  );
}

/** One record of the way the opened card came (M-20261119-084): the first is
 * the chip's, the last the one on screen. An earlier one opens again. */
export interface RecordCardCrumb {
  label: string;
  onOpen?: () => void;
}

/** The record window's navigation trail or the ancestry of the record on screen. */
export function RecordBreadcrumb({ trail, compact = false, tabIndex }: {
  trail: readonly RecordCardCrumb[];
  compact?: boolean;
  tabIndex?: number;
}) {
  return (
    <nav aria-label={t(compact ? "breadcrumb.aria" : "recordCard.trail")} className={cn("w-full min-w-0 pb-1 text-[13px] leading-[18px] text-popover-ink-secondary", compact && "px-6 pb-4")} data-record-trail={compact ? undefined : ""}>
      <ol className={cn("flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5", compact && "flex-nowrap")}>
        {trail.map((crumb, index) => {
          const current = !compact && index === trail.length - 1;
          const words = cn("min-w-0", compact ? "truncate" : "break-words");
          const title = compact ? crumb.label : undefined;
          return (
            <li key={index} className="flex min-w-0 items-center gap-x-1">
              {index > 0 && <ChevronRight size={12} aria-hidden="true" className="shrink-0 rtl:-scale-x-100" />}
              {current || !crumb.onOpen
                ? <span dir="auto" className={cn(words, current && "text-popover-ink")} title={title} aria-current={current ? "page" : undefined}>{crumb.label}</span>
                : <button type="button" tabIndex={tabIndex} dir="auto" className={cn(words, "rounded text-start hover:text-popover-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus")} title={title} onClick={crumb.onOpen} data-record-trail-step={compact ? undefined : index}>{crumb.label}</button>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
