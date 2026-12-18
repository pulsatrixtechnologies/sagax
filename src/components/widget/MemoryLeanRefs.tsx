import { ChevronRight } from "lucide-react";
import { t } from "@/lib/i18n";
import { viewerOwnsBot } from "@/lib/primary-bot";
import { viewerActorId } from "@/lib/viewer";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { memoryLeanChips, type MemoryLeanChip, type MemoryLeanEntry } from "../../../shared/memory-lean";

const CHIP = "inline-flex h-8 max-w-full items-center gap-1 rounded-full border-[0.5px] border-hairline bg-transparent px-3 text-[13px]";

/** The records a reply leaned on, under that reply: the name, and a chevron
 * when a click opens the record (`onOpen`). Without it the name is plain
 * text in its outline, never a button. The chips are one group named for
 * what they are, and each one says it again in its tooltip (#8324). */
export function MemoryLeanRefs({ entries, onOpen }: { entries: readonly MemoryLeanEntry[]; onOpen?: (chip: MemoryLeanChip) => void }) {
  const chips = memoryLeanChips(entries);
  if (!chips.length) return null;
  return (
    <div role="group" aria-label={t("memoryManager.lean.group")} className="mt-2 flex min-w-0 flex-wrap gap-1.5">
      {chips.map((chip) => onOpen ? (
        <button
          key={chip.id}
          type="button"
          data-record-id={chip.id}
          data-fact-mark={chip.mark}
          aria-label={t("memoryManager.lean.open", { name: chip.title })}
          title={t("memoryManager.lean.openHint", { name: chip.title })}
          onClick={() => onOpen(chip)}
          className={`${CHIP} text-ink hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent`}
        >
          <span dir="auto" className="truncate">{chip.title}</span>
          <ChevronRight size={14} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
        </button>
      ) : (
        <span key={chip.id} data-record-id={chip.id} data-fact-mark={chip.mark} title={t("memoryManager.lean.plainHint", { name: chip.title })} className={`${CHIP} text-ink-secondary`}>
          <span dir="auto" className="truncate">{chip.title}</span>
        </span>
      ))}
    </div>
  );
}

/** The chips of one reply of this bot. The records are the bot's own
 * person's (server/person-memory/turn-records.ts), so only that person opens
 * one: the side panel reads the viewer's own records, never another's. */
export function ReplyMemoryRefs({ entries, botId }: { entries: readonly MemoryLeanEntry[]; botId: string | undefined }) {
  const dispatch = useStoreDispatch();
  const own = useStoreSelector((state) => {
    const bot = botId ? state.bots.find((candidate) => candidate.id === botId) : undefined;
    return Boolean(bot) && viewerOwnsBot(bot!, viewerActorId(state.config));
  });
  return <MemoryLeanRefs entries={entries} onOpen={own ? (chip) => dispatch({ type: "openMemoryRecord", id: chip.id, mark: chip.mark }) : undefined} />;
}
