import { Archive, CircleAlert, CircleCheck, Folder } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { OrphanSkillSummary } from "../../../shared/skill-import";
import { t } from "@/lib/i18n";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { SKILL_ACTION_IDS, SKILL_BLOCK_IDS } from "@/lib/ui-layout/types";
import { PILL, PRIMARY_PILL } from "../SettingsPrimitives";
import { UiMovableBlock, useUiCustomize, useUiZoneProps } from "../ui-customize";
import { useBotEditor } from "./BotEditorContext";
import { PLAIN_PANE_CARD } from "./PaneSection";

type Action = "archive" | "reimport";

export function SkillBlocks({ botId, folders, writable, refresh, children }: {
  botId: string;
  folders: OrphanSkillSummary[];
  writable: boolean;
  refresh: () => Promise<void>;
  children: ReactNode;
}) {
  const { request } = useBotEditor();
  const ui = useUiCustomize();
  const saved = useUiLayout();
  const layout = (ui.active ? ui.draft : saved).zones.botPage;
  const zone = useUiZoneProps("botPage");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ name: string; action: Action }>();
  const [archived, setArchived] = useState("");

  async function recover(name: string, action: Action) {
    setBusy(true);
    setArchived("");
    setFailed(undefined);
    try {
      await request(`/api/bots/${botId}/skills/orphans/${encodeURIComponent(name)}/recover`, {
        method: "POST", body: JSON.stringify({ action }),
      });
      await refresh();
      if (action === "archive") setArchived(name.toLowerCase());
    } catch {
      setFailed({ name, action });
    } finally {
      setBusy(false);
    }
  }

  function card(folder: OrphanSkillSummary) {
    const { name, fileCount } = folder;
    const lower = name.toLowerCase();
    const error = failed?.name === name ? failed.action : undefined;
    const canImport = folder.hasSkillMd && !folder.unsafe;
    const actions = orderedOf(layout, SKILL_ACTION_IDS).filter(id => canImport || id === "skills:archive");
    return (
      <div key={name} data-skill-recovery={name} className={`${PLAIN_PANE_CARD} flex min-w-0 flex-col gap-3 !px-3.5 !py-4 md:!px-[18px] md:!py-[19px] md:gap-3.5 text-[13px] leading-[18px] [overflow-wrap:anywhere]`}>
        <div className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-ink/5"><Folder aria-hidden size={20} /></span>
          <div className="min-w-0">
            <div className="text-[15px] font-semibold leading-5">{name}</div>
            <div className="text-ink-secondary">{t(fileCount === 1 ? "skills.import.files.one" : "skills.import.files.other", { count: fileCount })}</div>
          </div>
        </div>
        {error ? (
          <div role="alert" className="flex items-start gap-3 text-danger">
            <CircleAlert aria-hidden size={18} className="shrink-0" />
            {t(error === "archive" ? "skills.recovery.archiveFailed" : "skills.recovery.failed")}
          </div>
        ) : (
          <p className="text-[14px] leading-5">{name === lower ? t("skills.recovery.taken") : t("skills.recovery.blocked", { folder: name, name: lower })}</p>
        )}
        {writable && <>
          <p className="text-ink-secondary">{t(canImport ? "skills.recovery.help" : "skills.recovery.archiveOnly")}</p>
          <div {...zone} className="flex flex-col gap-2 md:flex-row-reverse">
            {actions.map(id => {
              const archive = id === "skills:archive";
              const label = t(archive ? "ui.customize.item.skills.archive" : error === "reimport" ? "chat.retry" : "ui.customize.item.skills.reimport");
              return (
                <UiMovableBlock key={id} zoneId="botPage" id={id} list={actions} label={label}>
                  <button type="button" disabled={busy} className={archive ? PILL : PRIMARY_PILL}
                    data-recover={archive ? "archive" : "reimport"} onClick={() => void recover(name, archive ? "archive" : "reimport")}>
                    {archive && <Archive aria-hidden size={14} />}{label}
                  </button>
                </UiMovableBlock>
              );
            })}
          </div>
        </>}
      </div>
    );
  }

  const blocks = orderedOf(layout, SKILL_BLOCK_IDS).filter(id => id === "skills:list" || folders.length || archived);
  return (
    <div {...zone} className="flex min-w-0 flex-col gap-2">
      {blocks.map(id => (
        <UiMovableBlock key={id} zoneId="botPage" id={id} list={blocks} nestedControls={id === "skills:recovery"}
          label={t(id === "skills:list" ? "ui.customize.item.skills.list" : "ui.customize.item.skills.recovery")}>
          {id === "skills:list" ? children : <>
            {folders.map(card)}
            {archived && !folders.some(folder => folder.name.toLowerCase() === archived) && (
              <p role="status" className="flex items-center gap-3 text-ink-secondary [overflow-wrap:anywhere]">
                <CircleCheck aria-hidden size={18} className="shrink-0" />{t("skills.recovery.archived", { name: archived })}
              </p>
            )}
          </>}
        </UiMovableBlock>
      ))}
    </div>
  );
}
