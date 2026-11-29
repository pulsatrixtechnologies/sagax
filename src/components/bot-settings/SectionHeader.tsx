// A bot panel section's header, in a module of its own: the Coding rows
// (TeamWorkSection) and the Activity section both draw one, and neither may
// import the other for it. Its title opens that section's history.
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import type { BotActivityFilter } from "@/lib/bot-activity";
import { PANEL_LABEL } from "@/lib/grouped-card";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

/** A section header; its title opens the section's history. */
export function SectionHeader({ icon, title, name, onOpenHistory }: { icon?: ReactNode; title: string; name: BotActivityFilter | "all"; onOpenHistory: (filter: BotActivityFilter) => void }) {
  return (
    <h2 className="flex">
      <button
        type="button"
        data-activity-history={name}
        onClick={() => onOpenHistory(name === "all" ? "coding" : name)}
        aria-haspopup="dialog"
        title={t("botPanel.history.open")}
        className={cn("group flex min-w-0 items-center gap-1 rounded-md text-left hover:text-ink-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60", PANEL_LABEL)}
      >
        {/* 2026-11-06 (JC): a plain grey label like Upcoming, Suggested and
            Computer beside it; the icon stays for callers that pass one. */}
        {icon}
        <span className="truncate">{title}</span>
        <ChevronRight size={13} aria-hidden="true" className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      </button>
    </h2>
  );
}
