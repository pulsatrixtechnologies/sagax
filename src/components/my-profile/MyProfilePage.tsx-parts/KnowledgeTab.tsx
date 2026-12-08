// My profile's Knowledge tab (My profile v2, lot 11 [M-20261207-056, D-20261207-047]): what the person's bots know
// and follow. Memory is the first row. Global rules and Skills are managed from here (add, change, remove), through
// the editors that already exist. A server from before these routes still shows the rows, without a count.
import { useEffect, useMemo, useState } from "react";
import { Brain, Check, Library, Pin, Puzzle, Ruler } from "lucide-react";

import { t } from "@/lib/i18n";
import { globalRulesFollowed, type FollowedApprovalRule, type FollowedCustomRule } from "@/lib/knowledge-tab";
import { relativeTime } from "@/lib/memory";
import { useNewestPinnedNote, useProfileSummary } from "@/lib/profile-summary";
import type { LocaleKey } from "@/locales";
import { api } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { PageBody } from "../../content-page";
import { readPins } from "../../memory-manager/memory-manager-helpers";
import { CardRow, ProfileCard, ProfileCardLink } from "../../profile-card";
import { useProfileInnerBack } from "../ProfileViewFrame";
import { count, OPENS, type OpenProfileView } from "../profile-sections";
import { KnowledgeLibraryWindow } from "./KnowledgeLibraryWindow";
import { KnowledgeRulesWindow } from "./KnowledgeRulesWindow";

function useFollowedRulesCount(): number | null {
  const [custom, setCustom] = useState<FollowedCustomRule[] | null | undefined>(undefined);
  const [approval, setApproval] = useState<FollowedApprovalRule[] | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api<{ rules?: FollowedCustomRule[] }>("/api/custom-rules")
      .then((body) => { if (live) setCustom(body.rules ?? []); })
      .catch(() => { if (live) setCustom(null); });
    api<{ rules?: FollowedApprovalRule[] }>("/api/approval-rules")
      .then((body) => { if (live) setApproval(body.rules ?? []); })
      .catch(() => { if (live) setApproval(null); });
    return () => { live = false; };
  }, []);
  if (custom === undefined || approval === undefined) return null;
  return globalRulesFollowed({ custom, approval });
}

function useOwnLibraryCount(personId: string): number | null {
  const [total, setTotal] = useState<number | null>(null);
  useEffect(() => {
    if (!personId) return;
    let live = true;
    api<{ files?: unknown[] }>(`/api/people/${encodeURIComponent(personId)}/library`)
      .then((body) => { if (live) setTotal(Array.isArray(body.files) ? body.files.length : 0); })
      .catch(() => { if (live) setTotal(null); });
    return () => { live = false; };
  }, [personId]);
  return total;
}

function useInstalledSkillsCount(): number | null {
  const [installed, setInstalled] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    api<{ skills?: unknown[] }>("/api/me/skills-library")
      .then((body) => { if (live) setInstalled(Array.isArray(body.skills) ? body.skills.length : 0); })
      .catch(() => { if (live) setInstalled(null); });
    return () => { live = false; };
  }, []);
  return installed;
}

function followedState(n: number | null, one: LocaleKey, many: LocaleKey, hint: LocaleKey): string {
  return [n === null ? "" : count(n, one, many), t(hint)].filter(Boolean).join(" · ");
}

export function KnowledgeTab({ onOpen, now = Date.now() }: { onOpen: OpenProfileView; now?: number }) {
  const dispatch = useStoreDispatch();
  const summary = useProfileSummary();
  const pins = useMemo(() => readPins(), []);
  const pinned = useNewestPinnedNote(pins);
  const personId = useStoreSelector((state) => state.config?.viewer?.principalId?.trim().toLowerCase() ?? "");
  const rulesCount = useFollowedRulesCount();
  const skillsCount = useInstalledSkillsCount();
  const libraryCount = useOwnLibraryCount(personId);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  useProfileInnerBack(() => {
    if (libraryOpen) {
      setLibraryOpen(false);
      return true;
    }
    if (!rulesOpen) return false;
    setRulesOpen(false);
    return true;
  });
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
        <ProfileCard title={t("myProfile.knowledge.title")} groupId="my-profile.knowledge"
          accessory={<ProfileCardLink data-my-profile-search="" onClick={() => onOpen("memory", { focusSearch: true })}>{t("myProfile.knowledge.search")}</ProfileCardLink>}>
          <CardRow rowId="memory" icon={<Brain />} label={t("sidebar.nav.memory")} state={memoryState} onOpen={() => onOpen("memory")} action={OPENS} />
          {memory !== null && memory.proposals > 0 && (
            <CardRow rowId="proposals" icon={<Check />} label={count(memory.proposals, "myProfile.memory.proposalOne", "myProfile.memory.proposals")} state={t("myProfile.memory.proposalsHint")} onOpen={() => onOpen("memory")}
              meta={<span className="whitespace-nowrap rounded-full bg-ink/[0.06] px-2.5 py-0.5 text-[12px] leading-4 text-ink-secondary">{t("memoryManager.proposed")}</span>} />
          )}
          {pinned && (
            <CardRow rowId="pinned" icon={<Pin />} label={pinned.title} onOpen={() => onOpen("memory-note", { noteId: pinned.key })} action={OPENS}
              state={[t("myProfile.memory.pinned"), pinned.source, pinned.updatedAt ? t("myProfile.memory.changed", { when: relativeTime(pinned.updatedAt, now) }) : ""].filter(Boolean).join(" · ")} />
          )}
          <CardRow rowId="rules" icon={<Ruler />} label={t("myProfile.knowledge.rules")} action={OPENS} onOpen={() => setRulesOpen(true)}
            state={followedState(rulesCount, "myProfile.knowledge.rulesOne", "myProfile.knowledge.rulesMany", "myProfile.knowledge.rulesHint")} />
          {/* Lot 11b (D-20261207-047): a person-level file of written instructions, followed by every bot. Mount the
              bot page's RULES.md editor here, between Global rules and the Library, once that file exists. Nothing
              opens until then, so the row is not shown. */}
          <CardRow rowId="library" icon={<Library />} label={t("personPanel.tab.library")} action={OPENS}
            state={followedState(libraryCount, "myProfile.knowledge.libraryOne", "myProfile.knowledge.libraryMany", "myProfile.knowledge.libraryHint")}
            onOpen={() => { if (personId) setLibraryOpen(true); }} />
          <CardRow rowId="skills" icon={<Puzzle />} label={t("connectApps.kind.skills")} action={OPENS}
            state={followedState(skillsCount, "myProfile.knowledge.skillsOne", "myProfile.knowledge.skillsMany", "myProfile.knowledge.skillsHint")}
            onOpen={() => dispatch({ type: "togglePlugins", open: true, page: "skills", inProfile: true })} />
        </ProfileCard>
      </div>
      {rulesOpen && <KnowledgeRulesWindow onClose={() => setRulesOpen(false)} />}
      {libraryOpen && personId && <KnowledgeLibraryWindow personId={personId} onClose={() => setLibraryOpen(false)} />}
    </PageBody>
  );
}
