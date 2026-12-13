import { Clock, MessageCircle, Pencil, Plus, Sparkles, Terminal, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { offersSkillCommand } from "../../../../shared/skill-command";
import { appendComposerDraft } from "@/lib/drafts";
import { t } from "@/lib/i18n";
import { skillEditorApiPath, type SkillEditorPayload } from "@/lib/skills-ui";
import type { Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { useBotEditor } from "../../bot-settings/BotEditorContext";
import { ExtensionDrop, ExtensionPendingRow } from "../../bot-settings/ExtensionDrop";
import type { useManagedSkills } from "../../bot-settings/SkillsSection";
import { skillActions } from "../../bot-settings/SkillsSection.tsx-parts/actions";
import type { ManagedSkill, SkillRowActions } from "../../bot-settings/SkillsSection.tsx-parts/types";
import { PILL, PLAIN_CARD, PRIMARY_PILL, Switch } from "../../SettingsPrimitives";
import { BotPageModal } from "../BotPageModal";

export function InstructionSkills({ bot, managed, actions, children, onAdd }: {
  bot: Bot;
  managed: ReturnType<typeof useManagedSkills>;
  actions: SkillRowActions;
  children: ReactNode;
  onAdd: () => void;
}) {
  const { skills, loading, working, error, toggle } = managed;
  const [selected, setSelected] = useState<string | null>(null);
  const current = skills.find(skill => skill.name === selected);
  return (
    <ExtensionDrop key={bot.id} botId={bot.id} refresh={managed.refresh}>
      {children}
      {loading && <p role="status">{t("botPanel.loading")}</p>}
      <div className="-mx-4 flex flex-col divide-y divide-hairline/40" data-instructions-skills-list="">
        <ExtensionPendingRow />
        {skills.map(skill => (
          <div key={skill.name} data-instructions-skill={skill.name}
            className={`flex items-center gap-3 pr-4 ${skill === current ? "bg-accent/10" : "hover:bg-hover"}`}>
            <button type="button" aria-haspopup="dialog" aria-expanded={skill === current}
              className="min-w-0 flex-1 truncate py-2.5 pl-4 text-left text-[13px] text-ink"
              onClick={() => setSelected(skill.name)}>
              {skill.name}
              <span className="block truncate text-[12px] text-ink-secondary">{skill.description}</span>
            </button>
            <Switch checked={skill.enabled} disabled={working === skill.name} aria-label={skill.name} onClick={() => void toggle(skill)} />
          </div>
        ))}
      </div>
      {!loading && !error && !skills.length && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] text-ink-secondary">{t("botPanel.skills.empty")}</span>
          <button type="button" className={PRIMARY_PILL} onClick={onAdd}>
            <Plus size={14} aria-hidden />{t("common.add")}
          </button>
        </div>
      )}
      {current && <SkillWindow key={skillEditorApiPath(bot.id, current.name, current.origin)} bot={bot} skill={current} actions={actions} close={() => setSelected(null)} />}
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
    </ExtensionDrop>
  );
}

function UsageRow({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <span className="text-ink-secondary">{icon}</span>
      <div className="min-w-0 break-words text-[14px] leading-5 text-ink">
        {title}
        <p className="text-[12px] leading-4 text-ink-secondary">{children}</p>
      </div>
    </div>
  );
}

function SkillWindow({ bot, skill, actions, close }: {
  bot: Bot;
  skill: ManagedSkill;
  actions: SkillRowActions;
  close: () => void;
}) {
  const dispatch = useStoreDispatch();
  const { request } = useBotEditor();
  const [payload, setPayload] = useState<SkillEditorPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const path = skillEditorApiPath(bot.id, skill.name, skill.origin);
  useEffect(() => {
    let live = true;
    void request<SkillEditorPayload>(path).then((result) => {
      if (!live) return;
      if (typeof result?.text === "string") setPayload(result);
      else setFailed(true);
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [path, request]);

  const choices = skillActions(actions, skill);
  const edit = choices.find(item => item.id === "edit");
  const remove = choices.find(item => item.id === "remove");
  const command = offersSkillCommand(skill.name) ? "/" + skill.name : null;
  const name = bot.name;
  const trySkill = () => {
    appendComposerDraft(`bot:${bot.id}:${bot.threadId}`, command ? command + " " : t("botProfile.instructions.prompt", { name: skill.name }));
    close();
    dispatch({ type: "closePersonaEditor" });
    dispatch({ type: "select", id: bot.id });
  };
  return (
    <BotPageModal id="skill" title={skill.name} description={skill.description} onClose={close} footer={
      <div className="flex w-full flex-wrap items-center justify-end gap-2">
        {remove && <button type="button" className={PILL + " mr-auto"} disabled={remove.disabled}
          onClick={() => { close(); remove.run(); }}><Trash2 size={13} aria-hidden />{t("botCatalog.action.remove")}</button>}
        {edit && payload?.editable && <button type="button" className={PILL}
          onClick={() => { close(); edit.run(); }}><Pencil size={13} aria-hidden />{edit.label}</button>}
        <button type="button" className={PRIMARY_PILL} disabled={!skill.enabled} onClick={trySkill}>
          <MessageCircle size={13} aria-hidden />{t("botProfile.instructions.try", { name })}
        </button>
      </div>
    }>
      <section>
        <h3 className="mb-2 px-3 text-[13px] text-ink-secondary">{t("botProfile.instructions.uses", { name })}</h3>
        <div className={PLAIN_CARD}>
          <UsageRow icon={<Clock size={18} />} title={t("botProfile.instructions.when")}>
            {t(skill.enabled ? "botProfile.instructions.auto" : "botProfile.instructions.off")}
          </UsageRow>
          {command && skill.enabled && <UsageRow icon={<Terminal size={18} />} title={command}>
            {t("botProfile.instructions.command")}
          </UsageRow>}
          {skill.source.startsWith("learn:inbox/") && <UsageRow icon={<Sparkles size={18} />} title={t("botProfile.instructions.learned")}>
            {t("botProfile.instructions.fromChat", { name })}
          </UsageRow>}
        </div>
      </section>
      <section>
        <h3 className="mb-2 flex justify-between px-3 text-[13px] text-ink-secondary">
          {t("botProfile.instructions.written")}<code>SKILL.md</code>
        </h3>
        <div className={PLAIN_CARD}>
          {failed ? <p role="alert" className="p-4 text-danger">{t("botPanel.skills.viewError")}</p>
            : payload ? <pre className="whitespace-pre-wrap break-words p-4 font-sans text-[14px] leading-5">{payload.text}</pre>
            : <p role="status" className="p-4">{t("botPanel.loading")}</p>}
        </div>
      </section>
    </BotPageModal>
  );
}
