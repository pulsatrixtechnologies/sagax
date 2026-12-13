import { ChevronRight } from "lucide-react";
import { t } from "@/lib/i18n";
import { memoryLeanChips, type MemoryLeanEntry } from "../../../shared/memory-lean";

/** The records a reply leaned on: the name, and a chevron. Opening the
 * record at the fact waits for the side panel. The chips are one group
 * named "Memory", so a screen reader says what the names are. */
export function MemoryLeanRefs({ entries }: { entries: readonly MemoryLeanEntry[] }) {
  const chips = memoryLeanChips(entries);
  if (!chips.length) return null;
  return (
    <div role="group" aria-label={t("memoryManager.title")} className="mt-2 flex min-w-0 flex-wrap gap-1.5">
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          data-record-id={chip.id}
          data-fact-mark={chip.mark}
          className="inline-flex h-8 max-w-full items-center gap-1 rounded-full border-[0.5px] border-hairline bg-transparent px-3 text-[13px] text-ink"
        >
          <span dir="auto" className="truncate">{chip.title}</span>
          <ChevronRight size={14} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
