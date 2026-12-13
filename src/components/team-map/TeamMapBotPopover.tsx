import { useEffect, useRef, type MouseEvent } from "react";
import { ArrowRight, MessageCircle, Monitor, UserRound, X } from "lucide-react";
import { openBot, type Bot } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { useShowThreads } from "@/lib/thread-preferences";
import { openBotProfile } from "@/lib/open-bot-profile";
import { botRowSource } from "@/lib/morph-transition";
import { cn } from "@/lib/cn";
import { effectivePlace, placeLabelKey } from "@/lib/place";
import { t } from "@/lib/i18n";
import { orgStateLabel, type OrgState } from "@/lib/team-map-format";
import { InstanceProviderMark, ProviderMark } from "../ProviderIcons";
import { OrgBotAvatar, useModelLabel } from "./OrgCard";
import { PAGE_ACTION_BUTTON, useProfileLook } from "../content-page";

const PROFILE_POPOVER_ROW = "flex min-h-7 items-center gap-2 rounded-md px-1.5 text-left text-[12px] text-ink hover:bg-control focus-visible:outline-2 focus-visible:outline-accent [&>svg]:shrink-0";

export const POPOVER_W = 296;

/** A bot's card on the map: who it is, what it is doing, its last handoff, and
 * the actions the old card had (chat, page, model, computer). It is drawn
 * beside the card it points at, never in a free slot. */
export function TeamMapBotPopover({ bot, state, last, teamName, side, top, left, arrowTop, width = POPOVER_W, onClose, onComputer, onShowHandoffs, handoffCount, inline = false }: {
  bot: Bot;
  state: OrgState;
  last: string | null;
  teamName: string;
  side: "left" | "right";
  top: number;
  left: number;
  arrowTop: number;
  width?: number;
  onClose: () => void;
  onComputer?: (bot: Bot) => void;
  /** The bot's own seven-day handoffs: the detail column (desktop) or the list in place (phone). */
  onShowHandoffs?: () => void;
  handoffCount?: number;
  inline?: boolean;
}) {
  const store = useStoreFields("instances");
  const dispatch = useStoreDispatch();
  const profile = useProfileLook();
  const showThreads = useShowThreads();
  const model = useModelLabel(bot);
  const instance = store.instances.find((item) => item.instanceId === bot.modelSelection.instanceId);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (profile) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, profile]);
  const openProfile = (event: MouseEvent<HTMLButtonElement>) => {
    const control = event.currentTarget;
    const map = control.closest("[data-team-map]");
    const opener = botRowSource(bot.id, map);
    openBotProfile(dispatch, bot.id, control, opener, () => {
      const currentMap = map?.isConnected ? map : control.ownerDocument.querySelector("[data-team-map]");
      return botRowSource(bot.id, currentMap);
    });
  };
  const tone = state === "working" ? "text-success" : state === "waiting" ? "text-warning" : state === "noSignal" ? "text-danger" : "text-ink-secondary";
  return (
    <div ref={root} role="dialog" aria-label={bot.name} data-team-map-popover="" data-side={inline ? undefined : side}
      className={cn("z-40 rounded-xl border-[0.5px] border-border p-3 popover-surface menu-surface bg-elevated text-ink", inline ? "relative w-full" : "absolute")}
      style={inline ? undefined : { left, top, width }}>
      {!inline && <span aria-hidden="true" className="absolute size-3 rotate-45 border-border bg-elevated"
        style={{ top: arrowTop, [side === "right" ? "left" : "right"]: -6, borderWidth: 0, ...(side === "right" ? { borderBottomWidth: 0.5, borderLeftWidth: 0.5 } : { borderTopWidth: 0.5, borderRightWidth: 0.5 }) }} />}
      <div className="flex items-center gap-2.5">
        <OrgBotAvatar bot={bot} size={36} state={state} lead={Boolean(bot.chiefOfStaff)} ring="var(--color-elevated)" />
        <div className="min-w-0 flex-1 leading-[18px]">
          <div className="truncate text-[14px] font-medium">{bot.name}</div>
          <div className="truncate text-[12px] text-ink-secondary">{bot.title || (bot.chiefOfStaff ? t("chat.chiefOfStaff") : t("canvas.bot"))} · {teamName}</div>
        </div>
        <button type="button" aria-label={t("common.close")} onClick={onClose} className="flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary hover:bg-raised hover:text-ink"><X size={14} /></button>
      </div>
      {profile ? (
        <div className="mt-2 flex flex-col gap-1">
          <div className={cn("px-1.5 text-[12px] font-medium", tone)}>{orgStateLabel(state)}</div>
          <div className="px-1.5 text-[11px] text-ink-tertiary">{last ?? t("teamMap.org.noHandoffYet")}</div>
          <button type="button" aria-label={t("canvas.changeModel", { name: bot.name })} className={PROFILE_POPOVER_ROW}
            onClick={() => dispatch({ type: "toggleSettings", botId: bot.id, section: "model", open: true })}>
            {instance ? <InstanceProviderMark instance={instance} size={14} /> : <ProviderMark driverKind="" size={14} />}
            {t("canvas.defaultModel")}<span className="ml-auto truncate text-ink-secondary">{model}</span>
          </button>
          {onComputer && <button type="button" aria-label={t("canvas.botComputer", { name: bot.name })} className={PROFILE_POPOVER_ROW} onClick={() => onComputer(bot)}>
            <Monitor size={14} />{t("computer.tab.computer")}
            <span className="ml-auto truncate text-ink-secondary">{t(placeLabelKey(effectivePlace(bot)))}</span>
          </button>}
          {onShowHandoffs && <button type="button" className={PROFILE_POPOVER_ROW} data-team-map-show-handoffs="" onClick={onShowHandoffs}>
            <ArrowRight size={14} />{t("teamMap.org.seeHandoffs")}
            {handoffCount != null && <span className="ml-auto tabular-nums text-ink-secondary">{handoffCount}</span>}
          </button>}
          <div className="my-0.5 border-t border-hairline/50" />
          <button type="button" className={PROFILE_POPOVER_ROW} aria-label={t("canvas.openBotChat", { name: bot.name })}
            onClick={() => openBot(dispatch, bot, showThreads)}><MessageCircle size={14} />{t("canvas.openChat")}</button>
          <button type="button" className={PROFILE_POPOVER_ROW} onClick={openProfile}><UserRound size={14} />{t("teamMap.org.openPage")}</button>
        </div>
      ) : <>
      <div className="mt-2 text-[12px]"><span className={cn("font-medium", tone)}>{orgStateLabel(state)}</span></div>
      <div className="mt-1 flex items-center gap-1">
        <button type="button" aria-label={t("canvas.changeModel", { name: bot.name })} title={`${t("canvas.defaultModel")}: ${model}`}
          onClick={() => dispatch({ type: "toggleSettings", botId: bot.id, section: "model", open: true })}
          className="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-[12px] text-ink-secondary hover:bg-control hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
          <span className="flex size-3.5 shrink-0 items-center justify-center">{instance ? <InstanceProviderMark instance={instance} size={13} /> : <ProviderMark driverKind="" size={13} />}</span>
          <span className="truncate">{model || t("canvas.defaultModel")}</span>
        </button>
        {onComputer && <button type="button" className="ml-auto flex size-7 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-control hover:text-ink focus-visible:outline-2 focus-visible:outline-accent" aria-label={t("canvas.botComputer", { name: bot.name })} title={t("computer.tab.computer")} onClick={() => onComputer(bot)}><Monitor size={14} /></button>}
      </div>
      <div className="mt-0.5 truncate text-[11px] text-ink-tertiary">{last ?? t("teamMap.org.noHandoffYet")}</div>
      {onShowHandoffs && <button type="button" data-team-map-show-handoffs="" onClick={onShowHandoffs} className="mt-1 flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] text-ink-secondary hover:bg-control hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">{t("teamMap.org.seeHandoffs")}<ArrowRight size={12} aria-hidden="true" /></button>}
      <div className="mt-2 flex gap-2">
        <button type="button" className={cn(PAGE_ACTION_BUTTON, "min-w-0 flex-1 justify-center whitespace-nowrap px-2")} aria-label={t("canvas.openBotChat", { name: bot.name })}
          onClick={() => openBot(dispatch, bot, showThreads)}><MessageCircle size={14} />{t("canvas.openChat")}</button>
        <button type="button" className={cn(PAGE_ACTION_BUTTON, "min-w-0 flex-1 justify-center whitespace-nowrap px-2")} onClick={openProfile}><UserRound size={14} />{t("teamMap.org.openPage")}</button>
      </div>
      </>}
    </div>
  );
}
