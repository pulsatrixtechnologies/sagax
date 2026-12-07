// My profile's Knowledge tab (My profile v2, lot 1 [M-20261207-056]): what the person's bots know and follow. Its
// heading names all of it, never "Memory": Memory is its first row, which opens the Memory view, with today's digest
// under it (what waits for the person's yes, their newest pinned note). A server from before the profile summary
// shows the Memory row alone, without a count.
import { useMemo } from "react";
import { Brain, Check, Pin } from "lucide-react";

import { t } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";
import { useNewestPinnedNote, useProfileSummary } from "@/lib/profile-summary";
import { PageBody } from "../../content-page";
import { readPins } from "../../memory-manager/memory-manager-helpers";
import { CardRow, ProfileCard } from "../../profile-card";
import { count, OPENS, type OpenProfileView } from "../profile-sections";

export function KnowledgeTab({ onOpen, now = Date.now() }: { onOpen: OpenProfileView; now?: number }) {
  const summary = useProfileSummary();
  const pins = useMemo(() => readPins(), []);
  const pinned = useNewestPinnedNote(pins);
  const memory = summary.status === "ready" ? summary.summary.memory : null;
  const empty = memory !== null && memory.notes === 0 && memory.proposals === 0 && !pinned;
  const memoryState = [
    t("myProfile.knowledge.memoryHint"),
    memory && memory.notes > 0 ? count(memory.notes, "myProfile.memory.noteOne", "myProfile.memory.notes") : "",
    empty ? t("myProfile.memory.emptyHint") : "",
  ].filter(Boolean).join(" · ");
  return (
    <PageBody data-my-profile-sections="">
      <div data-my-profile-section="knowledge">
        <ProfileCard title={t("myProfile.knowledge.title")} groupId="my-profile.knowledge">
          <CardRow rowId="memory" icon={<Brain />} label={t("sidebar.nav.memory")} state={memoryState} onOpen={() => onOpen("memory")} action={OPENS} />
          {memory !== null && memory.proposals > 0 && (
            <CardRow rowId="proposals" icon={<Check />} label={count(memory.proposals, "myProfile.memory.proposalOne", "myProfile.memory.proposals")} state={t("myProfile.memory.proposalsHint")} onOpen={() => onOpen("memory")}
              meta={<span className="whitespace-nowrap rounded-full bg-ink/[0.06] px-2.5 py-0.5 text-[12px] leading-4 text-ink-secondary">{t("memoryManager.proposed")}</span>} />
          )}
          {pinned && (
            <CardRow rowId="pinned" icon={<Pin />} label={pinned.title} onOpen={() => onOpen("memory-note", { noteId: pinned.key })} action={OPENS}
              state={[t("myProfile.memory.pinned"), pinned.source, pinned.updatedAt ? t("myProfile.memory.changed", { when: relativeTime(pinned.updatedAt, now) }) : ""].filter(Boolean).join(" · ")} />
          )}
        </ProfileCard>
      </div>
    </PageBody>
  );
}
