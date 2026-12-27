// Dots keeps the profile beside the conversation, overlaying it on narrow screens.
// Work and Library keep their panel preferences and existing entry points.
import { ChevronRight, Image, Pencil, Trash2, X } from "lucide-react";
import { showBotDelete } from "@/lib/bot-capabilities";
import { ConfirmDialog } from "./ConfirmDialog";
import { botConfirmCopy } from "./Sidebar.tsx-parts/helpers";
import { splitBotNameTitle } from "./bot-settings/bot-name-title";
import { ChannelsCard, type Channel } from "./bot-profile/BotProfilePage.tsx-parts/cards";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useDotMenu } from "./quick-bar/useDotMenu";
import { isMacPlatform } from "@/lib/is-mac-platform";
import { cn } from "@/lib/cn";
import { useDesktopBridgeStatus } from "@/lib/desktop-bridge";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { shellPanelCard, useMarkedRef } from "@/lib/shell-facts";
import type { Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { BotAvatar } from "./Avatar";
import { BotPanelHeadButtons, BotPanelSections, usePanelButtonDetails } from "./bot-settings/BotPanelLayout";
import { CallButton } from "./CallView";
import { BotWorkSection } from "./bot-settings/UnfinishedWork";
import { BotTaskSection } from "./bot-settings/BotTaskSection";
import { ComputerCard } from "./bot-settings/ComputerCard";
import { LibraryTab } from "./bot-settings/LibraryTab";
import { useUiCustomize } from "./ui-customize";
import { ComputerAccessRow } from "./settings/BotWorkplaceSettings";
import { ComputerMacControlRow } from "./settings/ComputerMacControlRow";

/** What a press on these keeps the card open for: the profile button and the dot (they toggle it), and the menus and windows its parts open. */
const KEEPS_OPEN = '[data-chat-bot-panel], [data-dots-thread-head], [role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]';
/** The card's pills: Call and Channels side by side. */
const PILL = "flex min-h-9 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-inset px-2 text-center text-[14px] font-medium text-ink hover:bg-raised-hover";
/** Call's own button fills its pill, the bar's bare look (a call in progress keeps its red). */
const CALL_DRESS = "[&>div]:contents [&>div>button:not(.bg-danger)]:bg-transparent [&>div>button:not(.bg-danger)]:text-ink [&>div>[role=group]]:left-0 [&>div>[role=group]]:right-auto [&>div>[role=group]]:max-w-full [&>div>[role=group]]:top-full [&>div>[role=group]]:bottom-auto [&>div>[role=group]]:mb-0 [&>div>[role=group]]:mt-2";
/** The parts at the card's measure: their own headings in the card's small grey, their cards flat. */
const PART_DRESS = "[&_h2]:text-[13px] [&_h3]:px-0 [&_h3]:text-[13px] [&_h3]:font-semibold [&_[data-settings-row]]:px-0";
/** The panel's sections at the card's measure: the card's own gap, none of the column's margins. The recent work is dressed
 * from here, unwrapped, so the Customize mode can name it when it has nothing to show. */
const SECTIONS_DRESS = "gap-4 px-0 pb-0 max-lg:px-0 [&_[data-bot-settings-section=task-list]_:is(h2,h3)]:px-0 [&_[data-bot-settings-section=task-list]_:is(h2,h3)]:text-[13px] [&_[data-bot-settings-section=task-list]_:is(h2,h3)]:font-semibold [&_[data-bot-settings-section=task-list]_[data-settings-row]]:px-0";

/** The layout's panel is the profile card (BotSettingsDialog reads it here, one import line of its own). */
export function useDotsProfileCard(): boolean {
  return useInterfaceLayout().panel === "card";
}

export function DotsProfileCard({ bot, computer, slackUrl, onClose }: {
  bot: Bot;
  /** The Computer section's props, or null where the panel does not offer it. */
  computer: Omit<ComponentProps<typeof ComputerCard>, "bot"> | null;
  slackUrl: string | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cardRef = useMarkedRef(ref, shellPanelCard);
  const dispatch = useStoreDispatch();
  const bridge = useDesktopBridgeStatus();
  const [library, setLibrary] = useState(false);
  const showChannels = usePanelButtonDetails("dotsChannels");
  const [channels, setChannels] = useState(false);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canDelete = useStoreSelector((state) => showBotDelete(state.config, bot));
  const menu = useDotMenu();
  const deleting = useStoreSelector((state) => state.deletingBots[bot.id] === true);
  const identity = splitBotNameTitle(bot.name, bot.title);
  const working = Boolean(bot.busy) || (bot.tasks ?? []).some((task) => task.activity === "working");
  // The Customize mode's own bar sits outside the card: a press on it keeps the card there to edit.
  const customizing = useUiCustomize().active;
  useEffect(() => {
    if (confirmDelete || channel || customizing) return;
    const away = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || ref.current?.contains(target) || target.closest(KEEPS_OPEN)) return;
      onClose();
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [onClose, confirmDelete, channel, customizing]);
  return (
    <div ref={cardRef} role="dialog" aria-label={bot.name} data-dots-profile-card="" data-panel-card={bot.id}
      onKeyDown={(event) => {
        // Portalled dialogs and the computer's menu handle Escape on window. Keep the panel behind them open.
        if (event.key === "Escape" && (confirmDelete || channel || document.querySelector('[role="menu"]'))) event.preventDefault();
      }}
      className="relative flex min-h-0 w-[390px] max-w-full shrink-0 flex-col gap-5 overflow-y-auto border-l border-hairline bg-raised p-6 text-ink [--bot-panel-bg:var(--color-raised)] max-xl:absolute max-xl:inset-y-0 max-xl:right-0 max-xl:z-40 max-sm:p-4 [&>*]:shrink-0">
      <div data-dots-card-head="" className="flex items-start gap-3">
        <BotAvatar bot={bot} size={48} fillBox />
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <strong className="text-lg">{identity.name}</strong>
          {/* Sagax mentions use the current bot name. A legacy combined name already includes the role. */}
          {!identity.merged && <p className="text-sm text-ink-secondary">@{bot.name}</p>}
          {identity.title && <p className="text-sm text-ink-secondary">{identity.title}</p>}
          <p className="text-sm text-ink-secondary">{t(working ? "chat.activity.working" : "presence.online")}</p>
        </div>
        <button type="button" aria-label={t("common.close")} onClick={onClose}
          className="flex size-8 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-raised-hover hover:text-ink">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <BotPanelSections className={SECTIONS_DRESS} offered={{
        dotsProfile: (
          <section className="space-y-2">
            <h2 className="text-xl font-semibold">{t("persona.group.profile")}</h2>
            <h3 className="text-[13px] font-semibold text-ink-secondary">{t("botProfile.tab.appearance")}</h3>
            <BotPanelHeadButtons pills offered={{
              gear: (
                <button type="button" data-bot-panel-gear="" className={PILL}
                  onClick={() => dispatch({ type: "openPersonaEditor", botId: bot.id, section: "overview" })}>
                  <Pencil size={15} aria-hidden="true" />{t("botPanel.editBot")}
                </button>
              ),
              dotsMenu: window.ogb?.quickBar && isMacPlatform() && menu.owns(bot) && (
                <label className={PILL}>{t("dotPanel.menu")}
                  <input type="checkbox" role="switch" checked={menu.id === bot.id && menu.visible}
                    onChange={event => menu.set(bot.id, event.target.checked)} />
                </label>
              ),
              dotsAvatar: (
                <button type="button" data-dots-appearance="" className={PILL}
                  onClick={() => dispatch({ type: "openPersonaEditor", botId: bot.id, section: "appearance" })}>
                  <Image size={15} aria-hidden="true" />{t("botPanel.avatar.edit")}
                </button>
              ),
            }} />
          </section>
        ),
        dotsContact: (
          <section className="space-y-2">
            <h3 className="text-[13px] font-semibold text-ink-secondary">{t("botPanel.contact")}</h3>
            <BotPanelHeadButtons pills offered={{
              dotsCall: (
                <span className={cn(PILL, CALL_DRESS, "cursor-pointer has-[[data-call-target]:focus-visible]:outline-2 has-[[data-call-target]:focus-visible]:outline-focus [&_[data-call-target]]:outline-none!")}
                  onClick={(event) => { if (!(event.target as Element).closest("button, [role=group]")) event.currentTarget.querySelector<HTMLButtonElement>("[data-call-target]")?.click(); }}>
                  <CallButton bot={bot} /><span aria-hidden="true">{t("floatingBots.menu.call")}</span>
                </span>
              ),
              dotsChannels: (
                <button type="button" className={PILL} aria-expanded={channels} onClick={() => setChannels((open) => !open)}>
                  {t("botProfile.channels")}<ChevronRight size={14} aria-hidden="true" className={cn(channels && "rotate-90")} />
                </button>
              ),
            }} />
            {showChannels && channels && <div className="[&_[data-settings-group]>.bg-card]:bg-inset">
              <ChannelsCard bot={bot} slackUrl={slackUrl} open={channel} onOpen={setChannel} />
            </div>}
          </section>
        ),
        ...(computer ? { computer: (
          <div data-dots-card-computers="" className={cn("flex flex-col gap-2", PART_DRESS)}>
            <ComputerCard bot={bot} {...computer} />
            {bridge ? <ComputerAccessRow status={bridge} /> : <ComputerMacControlRow />}
          </div>
        ) } : {}),
        taskList: <BotTaskSection botId={bot.id} />,
        unfinishedWork: <BotWorkSection key={bot.id} bot={bot} />,
        dotsLibrary: (
          <div className="border-t border-hairline pt-3">
            <button type="button" data-dots-card-library="" aria-expanded={library} onClick={() => setLibrary((open) => !open)}
              className="flex w-full items-center gap-1 text-[13px] text-ink-secondary hover:text-ink">
              {t("botPanel.tab.library")}<ChevronRight size={14} aria-hidden="true" className={cn("ml-auto transition-transform", library && "rotate-90")} />
            </button>
            {library && <div className="-mx-6 max-sm:-mx-4"><LibraryTab bot={bot} /></div>}
          </div>
        ),
        ...(canDelete ? { dotsDelete: (
          <button type="button" data-dots-delete="" disabled={deleting} onClick={() => setConfirmDelete(true)}
            className="flex items-center gap-2 self-start text-sm text-danger hover:underline">
            <Trash2 size={15} aria-hidden="true" />{t(deleting ? "sidebar.bot.deleteChecking" : "common.delete")}
          </button>
        ) } : {}),
      }} />
      {canDelete && confirmDelete && <ConfirmDialog open {...botConfirmCopy("delete", bot.name)}
        onCancel={() => setConfirmDelete(false)} onConfirm={() => {
          setConfirmDelete(false);
          dispatch({ type: "deleteBot", botId: bot.id });
        }} />}
    </div>
  );
}
