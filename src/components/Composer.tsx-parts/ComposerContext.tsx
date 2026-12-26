// Under the box, on the left (Claude's layout, #10941): what the message is
// sent into. The project, else the bot that answers, then where it works.
// On a new conversation's home the first control picks the project instead.
// The tooltip keeps the layout's note (an AI can make mistakes).
import type { ReactNode } from "react";
import { ChevronDown, Folder } from "lucide-react";
import { useGreetingHome } from "@/lib/greeting-home";
import { t } from "@/lib/i18n";
import { effectivePlace, placeLabelKey } from "@/lib/place";
import { threadProject, useProjectsOn } from "@/lib/project-view";
import type { ProjectFolder } from "@/lib/projects";
import { canEditBotField } from "@/lib/bot-capabilities";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { ZONE_REGISTRY } from "@/lib/ui-layout/registry";
import type { LocaleKey } from "@/locales";
import type { Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { BotAvatar } from "../Avatar";
import { PlaceIcon } from "../PlaceIcon";
import { SidebarPopoverMenu } from "../SidebarPopoverMenu";
import { UiMovable, useUiCustomize } from "../ui-customize";

const CHIP = "flex h-7 min-w-0 items-center gap-1.5 rounded-lg px-2 text-[14px] text-ink outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus";

export function ComposerContext({ bot, threadId }: { bot: Bot; threadId: string }) {
  const dispatch = useStoreDispatch();
  const home = useGreetingHome();
  const on = useProjectsOn();
  const organization = usePerspicaxOrg() !== null;
  const editable = useStoreSelector((state) => canEditBotField(state.config, bot, "projects"));
  const project = on ? threadProject(bot, threadId) : undefined;
  const projects = on ? ((bot.projects ?? []) as ProjectFolder[]).filter((folder) => folder.project) : [];
  const place = effectivePlace(bot, bot.tasks?.find((task) => task.threadId === threadId));
  const placeName = t(placeLabelKey(place, organization));
  const openPanel = () => dispatch({ type: "toggleSettings", open: true, botId: bot.id });
  const note = t("composer.note", { name: bot.name });
  const layout = useUiLayout();
  const customize = useUiCustomize();
  const zone = (customize.active ? customize.draft : layout).zones.composerContext;
  const picks = home && on && editable;
  // The home's greeting already wears the bot's face, and its first control
  // is the project's, alone there; the bot answers for a home without one.
  const chips: Partial<Record<string, ReactNode>> = {
    project: picks ? (
      <SidebarPopoverMenu ariaLabel={t("composer.context.project")} placement="below-start" restoreOnSelect
        items={[
          { key: "none", label: t("composer.context.none"), active: !project, onSelect: () => dispatch({ type: "updateTask", botId: bot.id, threadId, patch: { projectId: null } }) },
          ...projects.map((folder) => ({ key: folder.id, label: folder.name, active: folder.id === project?.id, onSelect: () => dispatch({ type: "updateTask", botId: bot.id, threadId, patch: { projectId: folder.id } }) })),
          { key: "all", label: t("composer.context.all"), separatorBefore: true, onSelect: () => dispatch({ type: "showProjects" }) },
        ]}
        renderTrigger={() => <span className={CHIP}><span className="truncate">{project?.name ?? t("composer.context.project")}</span><ChevronDown size={14} strokeWidth={1.6} aria-hidden="true" className="shrink-0 text-ink-secondary" /></span>} />
    ) : project && (
      <button type="button" className={CHIP} onClick={() => dispatch({ type: "showProjects", botId: bot.id, projectId: project.id })}>
        <Folder size={15} strokeWidth={1.6} aria-hidden="true" className="shrink-0" /><span className="truncate">{project.name}</span>
      </button>
    ),
    bot: !project && !picks && (
      <button type="button" data-composer-context-bot="" className={CHIP} aria-label={t("chat.openPanelAria", { name: bot.name })} onClick={openPanel}>
        <BotAvatar bot={bot} size={16} /><span className="truncate">{bot.name}</span>
      </button>
    ),
    place: !picks && place !== "off" && (
      <button type="button" data-composer-context-place={place} className={CHIP} onClick={openPanel}>
        <PlaceIcon place={place} size={15} strokeWidth={1.6} aria-hidden="true" className="shrink-0" /><span className="truncate">{placeName}</span>
      </button>
    ),
  };
  const ids = orderedOf(zone, ZONE_REGISTRY.composerContext.components.map((item) => item.id)).filter((id) => chips[id]);
  const name = (id: string) => t(ZONE_REGISTRY.composerContext.components.find((item) => item.id === id)!.labelKey as LocaleKey);
  return (
    <span data-composer-context="" title={note} className="flex min-w-0 items-center gap-0.5">
      {ids.map((id) => <UiMovable key={id} zoneId="composerContext" id={id} label={name(id)} list={ids} inertContent>{chips[id]}</UiMovable>)}
    </span>
  );
}
