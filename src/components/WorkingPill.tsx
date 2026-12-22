import { useState } from "react";
import {
  Brain, Calendar, FilePen, FileText, Globe, Mail, MessageSquare, Monitor, Search,
  Terminal, Users, Wrench, type LucideIcon,
} from "lucide-react";
import type { WorkingStep, WorkingStepKey } from "../../shared/working-step";
import { t } from "@/lib/i18n";
import { workingStepLabel } from "@/lib/working-step";

const marks: Record<WorkingStepKey, LucideIcon> = {
  readMail: Mail, writeMail: Mail, calendar: Calendar, writeCalendar: Calendar,
  readChat: MessageSquare, writeChat: MessageSquare, openApp: Monitor, browse: Globe,
  readPage: Globe, searchWeb: Search, run: Terminal, readFile: FileText, writeFile: FilePen,
  editFile: FilePen, searchFiles: Search, screen: Monitor, computer: Monitor,
  teammate: Users, subagent: Users, memory: Brain, tool: Wrench,
};

export function WorkingPill({ step, label }: { step?: WorkingStep; label?: string }) {
  const [expanded, setExpanded] = useState(false);
  const Mark = step && marks[step.key];
  const short = step ? workingStepLabel({ key: step.key }) : label ?? t("chat.presence.phrase.thinkingItOver");
  const detail = step && label && label !== short ? label : null;
  const content = (
    <span data-working-pill="" className="inline-flex min-h-[34px] min-w-[159px] max-w-full items-center justify-center gap-2 rounded-full border border-sidebar-hairline px-3 py-1 text-sm leading-5 text-ink">
      {Mark ? <Mark aria-hidden="true" size={14} className="shrink-0 text-ink-secondary" /> : (
        <span aria-hidden="true" className="flex shrink-0 gap-0.5">
          <i className="size-1.5 rounded-full bg-unread" />
          <i className="size-1.5 rounded-full bg-unread" />
        </span>
      )}
      <span className="min-w-0 [overflow-wrap:anywhere]">{expanded && detail ? detail : short}</span>
    </span>
  );
  return (
    <div role="status" aria-live="polite" className="flex min-w-0 max-w-full">
      {detail ? (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
          onKeyDown={event => { if (event.key === "Escape" && expanded) { event.stopPropagation(); setExpanded(false); } }}
          className="pointer-events-auto flex min-h-11 max-w-full items-center rounded-full hover:bg-ink/5 active:bg-ink/10 focus-visible:ring-2 focus-visible:ring-focus">
          {content}
        </button>
      ) : content}
    </div>
  );
}
