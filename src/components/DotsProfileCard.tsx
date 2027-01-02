// Dots keeps the profile beside the conversation, overlaying it on narrow screens.
// Work and Library keep their panel preferences and existing entry points.
import { Laptop, Monitor, BookOpen, ChevronRight, Image, Pencil, Trash2, X } from "lucide-react";
import { showBotDelete } from "@/lib/bot-capabilities";
import { ConfirmDialog } from "./ConfirmDialog";
import { botConfirmCopy } from "./Sidebar.tsx-parts/helpers";
import { splitBotNameTitle } from "./bot-settings/bot-name-title";
import { ChannelsCard, type Channel } from "./bot-profile/BotProfilePage.tsx-parts/cards";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { SwitchRow } from "./SettingsPrimitives";
import { useDotMenu } from "./quick-bar/useDotMenu";
import { isMacPlatform } from "@/lib/is-mac-platform";
import { cn } from "@/lib/cn";
import { myDevices, setComputerAccess, useDesktopBridgeStatus, type MyDevice } from "@/lib/desktop-bridge";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { shellPanelCard, useMarkedRef } from "@/lib/shell-facts";
import type { Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { BotAvatar } from "./Avatar";
import { BotPanelHeadButtons, BotPanelSections } from "./bot-settings/BotPanelLayout";
import { CallButton } from "./CallView";
import { DotsWorkCard } from "./DotsWorkCard";
import { dotsTitle } from "./DotsThread";
import { DesktopFolders } from "./bot-settings/DesktopFolders";
import { ComputerCard } from "./bot-settings/ComputerCard";
import { LibraryTab } from "./bot-settings/LibraryTab";
import { useUiCustomize } from "./ui-customize";
import { ComputerMacControlRow } from "./settings/ComputerMacControlRow";

/** What a press on these keeps the card open for: the profile button and the dot (they toggle it), and the menus and windows its parts open. */
const KEEPS_OPEN = '[data-chat-bot-panel], [data-dots-thread-head], [role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]';
/** The card's pills: Call and Portrait side by side. */
const PILL = "flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-inset px-2 text-center text-[14px] font-medium text-ink hover:bg-raised-hover";
/** Call's own button fills its pill, the bar's bare look (a call in progress keeps its red). */
const CALL_DRESS = "[&>div]:contents [&>div>button:not(.bg-danger)]:bg-transparent [&>div>button:not(.bg-danger)]:text-ink [&>div>[role=group]]:left-0 [&>div>[role=group]]:right-auto [&>div>[role=group]]:max-w-full [&>div>[role=group]]:top-full [&>div>[role=group]]:bottom-auto [&>div>[role=group]]:mb-0 [&>div>[role=group]]:mt-2";
/** The parts at the card's measure: their own headings in the card's small grey, their cards flat. */
const PART_DRESS = "[&_h2]:text-[13px] [&_h3]:px-0 [&_h3]:text-[13px] [&_h3]:font-semibold [&_[data-settings-row]]:px-0";
/** The panel's sections at the card's measure: the card's own gap, none of the column's margins. */
const SECTIONS_DRESS = "gap-2 px-0 pb-0 max-lg:px-0";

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
  const devices = myDevices(bridge).filter(device => device.kind === "computer" && device.access);
  const [library, setLibrary] = useState(false);
  const work = useStoreSelector(state => state.dotsWorkBotId === bot.id);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const menu = useDotMenu();
  const canDelete = useStoreSelector((state) => showBotDelete(state.config, bot));
  const deleting = useStoreSelector((state) => state.deletingBots[bot.id] === true);
  const identity = splitBotNameTitle(bot.name, bot.title);
  const title = dotsTitle(identity.name, work);
  // The Customize mode's own bar sits outside the card: a press on it keeps the card there to edit.
  const customizing = useUiCustomize().active;
  useEffect(() => {
    if (confirmDelete || channel || customizing) return;
    const away = (event: MouseEvent) => {
      if (work && window.innerWidth >= 1280) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target || ref.current?.contains(target) || target.closest(KEEPS_OPEN)) return;
      onClose();
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [onClose, confirmDelete, channel, customizing, work]);
  return (
    <div ref={cardRef} role="dialog" aria-label={title} data-dots-profile-card={work ? undefined : ""} data-dots-work-card={work ? "" : undefined} data-panel-card={bot.id}
      onKeyDown={(event) => {
        // Portalled dialogs and the computer's menu handle Escape on window. Keep the panel behind them open.
        if (event.key === "Escape" && (confirmDelete || channel || document.querySelector('[role="menu"]'))) event.preventDefault();
      }}
      className="relative flex min-h-0 w-[414px] max-w-full shrink-0 flex-col gap-4 overflow-y-auto border-l border-hairline bg-raised p-6 text-[15px] text-ink motion-safe:animate-rise [overflow-wrap:anywhere] [--bot-panel-bg:var(--color-raised)] max-xl:absolute max-xl:right-2 max-xl:bottom-[min(calc(var(--dialog-height)*0.18),150px)] max-xl:z-40 max-xl:max-h-[calc(var(--dialog-height)*0.74)] max-xl:max-w-[calc(100%-16px)] max-xl:rounded-[21px] max-xl:border max-xl:p-4 max-xl:shadow-md [&>*]:shrink-0">
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{title}</h2>
        <BotPanelHeadButtons offered={{ close: (
          <button type="button" aria-label={t("common.close")} onClick={onClose}
            className="flex size-9 shrink-0 items-center justify-center rounded-full hover:bg-raised-hover">
            <X size={18} aria-hidden="true" />
          </button>
        ) }} />
      </header>
      {work ? <DotsWorkCard bot={bot} /> : <BotPanelSections className={SECTIONS_DRESS} offered={{
        dotsProfile: (
          <section className="space-y-2">
            <div data-dots-card-head="" className="flex items-center gap-2">
              <BotAvatar bot={bot} size={48} fillBox />
              <div className="min-w-0 flex-1">
                <strong>{identity.name}</strong>
                <p className="text-[13px] text-ink-secondary">@{identity.name.toLowerCase()}{identity.title && " · " + identity.title}</p>
              </div>
              <BotPanelHeadButtons pills offered={{ gear: (
                <button type="button" data-bot-panel-gear="" className={PILL}
                  onClick={() => dispatch({ type: "openPersonaEditor", botId: bot.id, section: "overview" })}>
                  <Pencil size={15} aria-hidden="true" />{t("botPanel.identity.name")}
                </button>
              ) }} />
            </div>
            <BotPanelHeadButtons pills offered={{
              dotsCall: (
                <span className={cn(PILL, CALL_DRESS, "cursor-pointer has-[[data-call-target]:focus-visible]:outline-2 has-[[data-call-target]:focus-visible]:outline-focus [&_[data-call-target]]:outline-none!")}
                  onClick={(event) => { if (!(event.target as Element).closest("button, [role=group]")) event.currentTarget.querySelector<HTMLButtonElement>("[data-call-target]")?.click(); }}>
                  <CallButton bot={bot} /><span aria-hidden="true">{t("floatingBots.menu.call")}</span>
                </span>
              ),
              dotsAvatar: (
                <button type="button" data-dots-appearance="" className={PILL}
                  onClick={() => dispatch({ type: "openPersonaEditor", botId: bot.id, section: "appearance" })}>
                  <Image size={15} aria-hidden="true" />{t("dots.portrait")}
                </button>
              ),
              dotsMenu: window.ogb?.quickBar && isMacPlatform() && menu.owns(bot) && (
                <SwitchRow className="w-full py-2" label={t("dotPanel.menu")}
                  checked={menu.id === bot.id && menu.visible} onChange={on => menu.set(bot.id, on)} />
              ),
            }} />
          </section>
        ),
        dotsContact: (
          <section className="[&_[data-bot-profile-row]>div]:min-h-11 [&_[data-bot-profile-row]>div]:py-0 [&_[data-bot-profile-row]>div]:px-0 [&_[data-bot-profile-row]]:border-b [&_[data-bot-profile-row]]:border-hairline">
            <BotPanelHeadButtons pills offered={{ dotsChannels: (
              <ChannelsCard dots bot={bot} slackUrl={slackUrl} open={channel} onOpen={setChannel} />
            ) }} />
          </section>
        ),
        ...(computer ? { computer: (
          <div data-dots-card-computers="" className={cn("flex flex-col", PART_DRESS)}>
            <h3 className="text-ink-secondary">{t("dots.computers")}</h3>
            {devices.filter(device => device.current).map(device => <DeviceRow key={device.key} device={device} />)}
            <ComputerCard bot={bot} {...computer} dots />
            {devices.filter(device => !device.current).map(device => <DeviceRow key={device.key} device={device} />)}
            {!bridge && <ComputerMacControlRow />}
          </div>
        ) } : {}),
        ...(computer && !computer.readOnly ? { desktopFolders: <DesktopFolders key={bot.id} bot={bot} /> } : {}),
        dotsLibrary: (
          <div className="border-y border-hairline py-3">
            <button type="button" data-dots-card-library="" aria-expanded={library} onClick={() => setLibrary((open) => !open)}
              className="flex w-full items-center gap-1 text-[15px] hover:text-ink-secondary">
              <BookOpen size={16} aria-hidden="true" />{t("botPanel.tab.library")}<ChevronRight size={14} aria-hidden="true" className={cn("ml-auto transition-transform", library && "rotate-90")} />
            </button>
            {library && <div className="-mx-6 max-sm:-mx-4"><LibraryTab bot={bot} /></div>}
          </div>
        ),
        ...(canDelete ? { dotsDelete: (
          <button type="button" data-dots-delete="" disabled={deleting} onClick={() => setConfirmDelete(true)}
            className="flex items-center gap-2 self-start text-sm text-danger hover:underline">
            <Trash2 size={15} aria-hidden="true" />{deleting ? t("sidebar.bot.deleteChecking") : t("dots.delete", { name: identity.name })}
          </button>
        ) } : {}),
      }} />}
      {canDelete && confirmDelete && <ConfirmDialog open {...botConfirmCopy("delete", bot.name)}
        onCancel={() => setConfirmDelete(false)} onConfirm={() => {
          setConfirmDelete(false);
          dispatch({ type: "deleteBot", botId: bot.id });
        }} />}
    </div>
  );
}

function DeviceRow({ device }: { device: MyDevice }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const allow = device.access === "never";
  const Icon = device.current ? Laptop : Monitor;
  const change = async () => {
    setPending(true);
    setError(false);
    try { await setComputerAccess(device.desktopId ?? device.name, allow ? "ask" : "never"); }
    catch { setError(true); }
    finally { setPending(false); }
  };
  return <div className="border-b border-hairline">
    <button type="button" className="flex min-h-11 w-full items-center gap-2 text-left hover:bg-hover" disabled={pending} onClick={change}>
      <Icon size={17} aria-hidden="true" />
      <span className="min-w-0 flex-1">{device.current ? t("settings.thisComputer.title") : device.name}</span>
      <span className="text-sm font-medium">{t(allow ? "osPermission.action.allow" : "botProfile.share.remove")}</span>
    </button>
    {error && <p role="alert" className="text-sm text-danger">{t("computer.change.failed")}</p>}
  </div>;
}
