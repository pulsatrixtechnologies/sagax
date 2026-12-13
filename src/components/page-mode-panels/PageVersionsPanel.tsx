// Versions mode of an open page: every version the bot or the person made,
// newest first; a pick shows that version in the page.
import { Check, History } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { PublishedPageSummary } from "../../../shared/published-pages";
import { when } from "../page-controls";
import { PageModePanel, PANEL_ROW, PANEL_ROW_LIST, PANEL_ROW_PICKED, type PanelShell } from "./PageModePanel";

export function PageVersionsPanel({ shell, page, version, onPick }: {
  shell: PanelShell;
  page: PublishedPageSummary;
  version: number | null;
  onPick(n: number): void;
}) {
  return (
    <PageModePanel {...shell} panel="versions" icon={History} count={page.versions.length}>
      <ul aria-label={t("pages.versionPick")} data-page-versions-list className={PANEL_ROW_LIST}>
        {page.versions.slice().reverse().map((entry) => {
          const picked = entry.n === version;
          return (
            <li key={entry.n}>
              <button type="button" data-page-version={entry.n} aria-pressed={picked} onClick={() => onPick(entry.n)} className={cn(PANEL_ROW, picked && PANEL_ROW_PICKED)}>
                <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center text-accent">{picked && <Check size={15} strokeWidth={2} />}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium leading-[18px] text-ink">{t("pages.versionN", { n: String(entry.n) })}</span>
                  <span className="block truncate text-[12px] leading-4 text-ink-secondary">{when(entry.createdAt)}</span>
                </span>
                {page.currentVersion === entry.n && <span className="ui-chip shrink-0 bg-success/15 text-success">{t("pages.status.published")}</span>}
                {entry.state === "declined" && <span className="ui-chip shrink-0 bg-hover text-ink-secondary">{t("pages.status.declined")}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </PageModePanel>
  );
}
