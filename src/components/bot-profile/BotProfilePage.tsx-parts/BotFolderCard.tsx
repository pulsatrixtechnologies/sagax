// Knowledge on the bot page (M-20261119-081, D-20261128-026): To review, then
// Instructions with pills (Soul / Rules / Docs / Skills / Memory). The Finder
// tree is gone; nothing it offered is lost. The folder's "..." still holds
// Skills, Learn from use, Write a command, the Memory page, then Upkeep and
// changes. Skills keep switches and open the .md; docs keep create / upload /
// rename / delete; rule sets stay as pills under the editor.
//
// The skills are read once here (useManagedSkills) for To review; the Skills
// modal reads its own and this card reads again when it closes (refreshKey).
import { useEffect, useRef, useState } from "react";
import { BookOpen, Brain, GraduationCap, History, SquareSlash } from "lucide-react";

import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { skillAuthoringEnabled } from "@/lib/feature-flags";
import { viewerBotsReadOnly } from "@/lib/viewer";
import { type Bot, type BotSettingsSection } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { useManagedSkills } from "../../bot-settings/SkillsSection";
import { useSkillRows } from "../../bot-settings/SkillsSection.tsx-parts/useSkillRows";
import type { ManagedSkill } from "../../bot-settings/SkillsSection.tsx-parts/types";
import type { WorkspaceMenuItem } from "../../bot-settings/WorkspaceFilesSection";
import { FolderMenu } from "../../bot-settings/WorkspaceFilesSection.tsx-parts/menus";
import { MemoryFolderOptions } from "../../bot-settings/MemoryFolderOptions";
import type { BotPatch } from "../../bot-settings/useBotSettingsDerived";
import { Note } from "./cards";
import { ProfileCard } from "../../profile-card";
import { ReviewCard, type ReviewEntry } from "./ReviewCard";
import { InstructionsPage, instructionsPillForSection, type InstructionsPill } from "./InstructionsPage";

/** The skill a folder of skills/ holds, by its name (skills/<name>). */
export function skillOfEntry(path: string, skills: readonly ManagedSkill[]): ManagedSkill | null {
  const match = /^skills\/([^/]+)$/.exec(path);
  return match ? skills.find((skill) => skill.name === match[1]) ?? null : null;
}

export function BotFolderCard({ bot, active, lock, memoryEditable, memory, skillsShown, refreshKey, onOpenSection, onOpenChat, onOpenSkills, onWriteCommand, onOpenMemory, initialPill }: {
  bot: Bot;
  /** the Knowledge tab is on screen: the folder reads its list */
  active: boolean;
  /** why this viewer may not change the folder, or null */
  lock: LocaleKey | null;
  memoryEditable: boolean;
  memory: { enabled: boolean; busy: boolean; onToggle: (enabled: boolean) => void } | undefined;
  /** this viewer gets the skills (Simple mode hides them) */
  skillsShown: boolean;
  /** changes when the Skills modal closes: the skills are read again */
  refreshKey: number;
  onOpenSection: (target: BotSettingsSection) => void;
  /** To review's "Open in chat" */
  onOpenChat: (entry: ReviewEntry) => void;
  onOpenSkills: () => void;
  onWriteCommand: () => void;
  onOpenMemory: () => void;
  /** Deep link onto a pill (soul / rules / docs / skills / memory). */
  initialPill?: InstructionsPill;
}) {
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const patch = (p: BotPatch) => dispatch({ type: "updateBot", botId: bot.id, patch: p });
  const managed = useManagedSkills(bot);
  const { staged, loading, deciding, decideError, decideStaged, refresh } = managed;
  const { rowActions, overlays } = useSkillRows(bot, managed, { plain: true, modal: true });
  const skillWrites = !viewerBotsReadOnly(state.config);
  const learningOffered = skillAuthoringEnabled(state.config);
  const learningOn = bot.skillLearning !== false;
  const [showOptions, setShowOptions] = useState(false);
  const [optionsTick, setOptionsTick] = useState(0);

  const readKey = useRef(refreshKey);
  useEffect(() => {
    if (readKey.current === refreshKey) return;
    readKey.current = refreshKey;
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const openSkills: WorkspaceMenuItem = { id: "skills", icon: <BookOpen size={14} />, label: t("botSettings.nav.skills"), run: onOpenSkills };
  const folderMenu: WorkspaceMenuItem[] = [
    ...(skillsShown ? [
      openSkills,
      // Learn from use (#2610): the bot's own switch, on unless turned off; a person who may not change it reads its state
      ...(learningOffered ? [{
        id: "learning", icon: <GraduationCap size={14} />, label: t("botPanel.skills.learning"), checked: learningOn, disabled: !skillWrites,
        run: () => dispatch({ type: "updateBot", botId: bot.id, patch: { skillLearning: !learningOn } }),
      }] : []),
      ...(skillWrites ? [{ id: "command", icon: <SquareSlash size={14} />, label: t("skills.write.title"), run: onWriteCommand }] : []),
    ] : []),
    { id: "memory", icon: <Brain size={14} />, label: t("botProfile.memoryPage"), divider: true, run: onOpenMemory },
    ...(memoryEditable && !lock ? [{
      id: "options", icon: <History size={14} />, label: t("persona.files.upkeepAndChanges"), checked: showOptions, divider: true as const,
      run: () => setShowOptions((shown) => !shown),
    }] : []),
  ];

  const instructions = lock ? (
    // A folder this viewer may not change: the reason as a row of its card, its "..." menu still at the label's right
    <ProfileCard
      title={t("persona.group.instructions")}
      groupId="bot-profile-locked-files"
      accessory={<FolderMenu items={folderMenu} buttonClass="flex size-8 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-hover hover:text-ink" />}
    >
      <Note>{t(lock)}</Note>
    </ProfileCard>
  ) : (
    <InstructionsPage
      bot={bot}
      active={active}
      initialPill={initialPill ?? instructionsPillForSection("files")}
      memoryEditable={memoryEditable}
      memory={memory}
      patch={patch}
      folderMenu={folderMenu}
      managed={managed}
      rowActions={rowActions}
      skillsShown={skillsShown}
      onOpenSection={onOpenSection}
      refreshKey={optionsTick}
    />
  );

  return (
    <>
      {skillsShown && (
        <ReviewCard
          staged={staged}
          loading={loading}
          canDecide={skillWrites}
          working={deciding}
          error={decideError}
          onDecide={(entry, behavior) => void decideStaged(entry, behavior)}
          onOpenChat={onOpenChat}
        />
      )}
      {memoryEditable && !lock ? (
        <MemoryFolderOptions
          bot={bot}
          active={active}
          showOptions={showOptions}
          onChanged={() => setOptionsTick((n) => n + 1)}
        >
          {(parts) => (
            <div className="flex flex-col gap-5">
              {instructions}
              {parts.notice}
              {parts.status}
              {parts.options}
            </div>
          )}
        </MemoryFolderOptions>
      ) : (
        instructions
      )}
      {skillsShown && overlays}
    </>
  );
}
