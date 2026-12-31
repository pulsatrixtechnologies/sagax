import { Fragment, useState, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowRightLeft, ArrowUp, ChevronDown, ChevronUp, MessageCircle, Monitor, UserRound, Users } from "lucide-react";
import { openBot, useStore, type Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { openBotProfile } from "@/lib/open-bot-profile";
import { useShowThreads } from "@/lib/thread-preferences";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { botMatches, type OrgLayout, type OrgLink } from "@/lib/team-map-layout";
import { orgState, type OrgState } from "@/lib/team-map-format";
import type { TeamMapPair } from "@/lib/team-map";
import { OrgBotAvatar, OrgCard } from "./OrgCard";
import { TeamMapBotPopover } from "./TeamMapBotPopover";
import { TeamMapDetail } from "./TeamMapDetail";
import { PAGE_ACTION_BUTTON, PageEmpty, PageMenuItem, PageMenuSeparator, RowMenu, useProfileLook } from "../content-page";
import { ProfileCard } from "../profile-card";
import { TeamMenu } from "./TeamMenu";
import type { TeamMapOrgChartProps } from "./team-map-props";

const tone = (state: OrgLink["state"]) => state === "running" ? "var(--color-success)" : state === "queued" ? "var(--color-warning)" : "color-mix(in srgb, var(--color-ink) 42%, transparent)";

/** A delegation (or review) between two cards: a line with its arrow and count. */
function Connector({ link, label }: { link: OrgLink; label?: string }) {
  const color = tone(link.state);
  return (
    <div className="flex h-[22px] items-center gap-2 pl-[22px]" data-mobile-link={link.id}>
      <svg width="12" height="22" aria-hidden="true"><line x1="6" y1="0" x2="6" y2="15" stroke={color} strokeWidth="1.6" strokeDasharray={link.reviews ? "3 3" : undefined} />{link.reviews ? <circle cx="6" cy="17" r="3" fill="var(--color-app)" stroke={color} strokeWidth="1.3" /> : <polygon points="6,22 2,14 10,14" fill={color} />}</svg>
      {link.badge && <span className={cn("rounded-full border bg-app px-1.5 text-[11px] leading-4 tabular-nums", link.state === "running" ? "border-success text-success" : "border-hairline text-ink-secondary")}>{link.badge.text}</span>}
      {label && <span className="truncate text-[11px] text-ink-tertiary">{label}</span>}
    </div>
  );
}

function ProfileBotMenu({ bot, up, down, destinations, onMove }: {
  bot: Bot;
  up?: () => void;
  down?: () => void;
  destinations: Array<{ key: string; name: string }>;
  onMove: (destination: string) => void;
}) {
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  return <RowMenu kind="team-map-bot" menu={{
    name: bot.name,
    items: (close) => <ProfileBotMenuItems {...{ bot, up, down, destinations, onMove, close, dispatch, showThreads }} />,
  }} />;
}

function ProfileBotMenuItems({ bot, up, down, destinations, onMove, close, dispatch, showThreads }: Parameters<typeof ProfileBotMenu>[0] & {
  close: () => void;
  dispatch: ReturnType<typeof useStore>["dispatch"];
  showThreads: boolean;
}) {
  const [chooseTeam, setChooseTeam] = useState(false);
  const run = (action: () => void) => { close(); action(); };
  if (chooseTeam) return (
    <>
      <PageMenuItem icon={ArrowLeft} onClick={() => setChooseTeam(false)}>{t("breadcrumb.back")}</PageMenuItem>
      <PageMenuSeparator />
      <div className="max-h-[50dvh] overflow-y-auto">
        {destinations.map((team) => <PageMenuItem key={team.key} icon={Users} onClick={() => run(() => onMove(team.key))}>{team.name}</PageMenuItem>)}
      </div>
    </>
  );
  return (
    <>
      <PageMenuItem icon={MessageCircle} onClick={() => run(() => openBot(dispatch, bot, showThreads))}>{t("canvas.openChat")}</PageMenuItem>
      {up && <PageMenuItem icon={ArrowUp} onClick={() => run(up)}>{t("sidebar.section.moveUp")}</PageMenuItem>}
      {down && <PageMenuItem icon={ArrowDown} onClick={() => run(down)}>{t("sidebar.section.moveDown")}</PageMenuItem>}
      {destinations.length > 0 && <PageMenuItem icon={Users} onClick={() => setChooseTeam(true)}>{t("sidebar.bot.moveToSection")}</PageMenuItem>}
      <PageMenuItem icon={UserRound} onClick={() => run(() => openBotProfile(dispatch, bot.id))}>{t("teamMap.org.openPage")}</PageMenuItem>
    </>
  );
}

function ProfileMobileTeam({ sectionKey, count, teamName, chart, onHandoffs, children }: {
  sectionKey: string;
  count: number;
  teamName: string;
  chart: TeamMapOrgChartProps;
  onHandoffs?: () => void;
  children: ReactNode;
}) {
  const section = chart.sections.find((item) => item.key === sectionKey);
  const computer = chart.teamComputers && Object.hasOwn(chart.teamComputers, sectionKey) ? chart.teamComputers[sectionKey] : undefined;
  return (
    <div data-team-key={sectionKey} data-team-depth={section?.depth ?? 0} className="[&_h3]:shrink [&_h3]:whitespace-normal [&_h3]:[overflow-wrap:anywhere]">
      <ProfileCard groupId={sectionKey || "unassigned"} title={`${teamName} · ${count}`} accessory={
        <div className="flex min-w-0 max-w-1/2 shrink-0 items-center gap-1">
          {computer && chart.onTeamComputer && <button type="button" aria-label={t("canvas.teamComputer", { team: teamName, name: computer.name })}
            title={`${computer.name}${computer.state ? ` · ${computer.state}` : ""}`} onClick={() => chart.onTeamComputer?.(sectionKey)}
            className="flex min-w-0 items-center gap-1 rounded-md px-1 py-1 text-[11px] text-ink-secondary hover:bg-control hover:text-ink">
            <Monitor size={12} className="shrink-0" /><span className="truncate">{computer.name}</span>
          </button>}
          {onHandoffs && <button type="button" aria-label={t("teamMap.org.teamHandoffs", { name: teamName })} title={t("canvas.handoffs")}
            className={cn(PAGE_ACTION_BUTTON, "size-8 justify-center rounded-full p-0")} onClick={onHandoffs}><ArrowRightLeft size={14} /></button>}
          {chart.canManage && <TeamMenu {...chart} sectionKey={sectionKey} label={teamName} />}
        </div>
      }>
        {section?.parent && <div data-sub-team-of={section.parent} className="px-3 py-1 text-[12px] text-ink-secondary">{t("team.subTeamOf", { name: section.parent })}</div>}
        {children}
      </ProfileCard>
    </div>
  );
}

/** The org chart at phone width: the lead, then each team as a block in the
 * order of the work, links as connectors with their counts, "Sans équipe",
 * and the handoffs always listed below. A tapped bot opens in place. */
export function TeamMapMobile({ layout, pairs, bots, query, selectedBotId, onSelect, stateOf, lastOf, teamName, dim, onComputer, onClose, onToggleExpanded, onToggleTray,
  showBusiest, onBotHandoffs, onTeamHandoffs, teamOfBot, onArrange, requestMove, layoutLoaded, chart }: {
  layout: OrgLayout<Bot>;
  pairs: TeamMapPair[];
  bots: Bot[];
  query: string;
  selectedBotId: string | null;
  onSelect: (bot: Bot) => void;
  stateOf: (bot: Bot) => OrgState;
  lastOf: (id: string) => string | null;
  teamName: (key: string) => string;
  dim: (bot: Bot) => boolean;
  onComputer?: (bot: Bot) => void;
  onClose: () => void;
  onToggleExpanded: (key: string) => void;
  onToggleTray: () => void;
  showBusiest: boolean;
  onBotHandoffs: (bot: Bot) => void;
  onTeamHandoffs: (key: string) => void;
  teamOfBot: (id: string) => string;
  onArrange: (bot: Bot, delta: number) => void;
  requestMove: (bot: Bot, key: string) => void;
  layoutLoaded: boolean;
  chart: TeamMapOrgChartProps;
}) {
  const profile = useProfileLook();
  const [handoffsOf, setHandoffsOf] = useState<string | null>(null);
  const leadWeight = (key: string) => layout.links.find((link) => link.kind === "lead" && link.toKey === key)?.count ?? 0;
  const ordered = [...layout.blocks].sort((a, b) => a.tier - b.tier || leadWeight(b.key) - leadWeight(a.key) || a.col - b.col);
  const selected = selectedBotId ? bots.find((bot) => bot.id === selectedBotId) ?? null : null;
  const card = (bot: Bot, lead = false) => (
    <Fragment key={bot.id}>
      <OrgCard bot={bot} lead={lead} state={stateOf(bot)} selected={selectedBotId === bot.id} dim={dim(bot)} match={Boolean(query.trim()) && botMatches(bot, query)} last={lastOf(bot.id)}
        onSelect={onSelect} className="h-[48px] w-full" />
      {selected && selected.id === bot.id && (
        <div className="my-1 flex flex-col gap-2">
          <TeamMapBotPopover inline bot={bot} state={stateOf(bot)} last={lastOf(bot.id)} teamName={teamName(layout.blocks.find((block) => block.ordered.some((other) => other.id === bot.id))?.key ?? "")}
            side="right" left={0} top={0} arrowTop={0} onClose={() => { setHandoffsOf(null); onClose(); }} onComputer={onComputer} onShowHandoffs={handoffsOf === bot.id ? undefined : () => setHandoffsOf(bot.id)} />
          {handoffsOf === bot.id && <TeamMapDetail fluid scope={{ kind: "bot", bot }} pairs={pairs} bots={bots} onSelect={onSelect} />}
        </div>
      )}
    </Fragment>
  );
  if (profile) {
    const row = (bot: Bot, group: Bot[], lead = false) => {
      const home = teamOfBot(bot.id);
      const index = group.findIndex((item) => item.id === bot.id);
      const destinations = lead || !chart.canManage ? [] : [
        ...chart.sections.filter((team) => team.key && team.key !== home).map((team) => ({ key: team.key, name: team.name })),
        ...(home ? [{ key: "", name: teamName("") }] : []),
      ];
      return (
        <div key={bot.id}>
          <div className="flex items-center gap-2 p-2">
            <OrgCard bot={bot} lead={lead} state={stateOf(bot)} last={lastOf(bot.id)} dim={dim(bot)} selected={selectedBotId === bot.id}
              match={Boolean(query.trim()) && botMatches(bot, query)} onSelect={onSelect} className="h-12 min-w-0 flex-1 border-transparent bg-transparent" />
            <ProfileBotMenu bot={bot} destinations={destinations} onMove={(key) => requestMove(bot, key)}
              up={layoutLoaded && index > 0 ? () => onArrange(bot, -1) : undefined}
              down={layoutLoaded && index >= 0 && index < group.length - 1 ? () => onArrange(bot, 1) : undefined} />
          </div>
          {selectedBotId === bot.id && <div className="px-2 pb-2">
            <TeamMapBotPopover inline bot={bot} state={stateOf(bot)} last={lastOf(bot.id)} teamName={teamName(home)}
              side="right" left={0} top={0} arrowTop={0} onClose={onClose} onComputer={onComputer}
              onShowHandoffs={() => onBotHandoffs(bot)}
              handoffCount={pairs.reduce((sum, pair) => sum + (pair.sourceBotId === bot.id || pair.targetBotId === bot.id ? pair.count : 0), 0)} />
          </div>}
        </div>
      );
    };
    return (
      <div className="flex flex-col gap-3" data-team-map-body="">
        {layout.lead && <ProfileCard title={t("teamMap.org.lead")} groupId="lead">{row(layout.lead.bot, [], true)}</ProfileCard>}
        {ordered.map((block) => (
          <ProfileMobileTeam key={block.key} sectionKey={block.key} teamName={teamName(block.key)} count={block.total} chart={chart} onHandoffs={() => onTeamHandoffs(block.key)}>
            {block.bots.map(({ bot }) => row(bot, block.ordered))}
            {block.total === 0 && <PageEmpty>{t("canvas.dropHere")}</PageEmpty>}
            {block.total > 4 && <button type="button" onClick={() => onToggleExpanded(block.key)} aria-expanded={block.expanded}
              className="flex h-9 w-full items-center justify-center gap-1 text-[12px] text-ink-secondary hover:bg-control">
              {block.expanded ? <><ChevronUp size={13} />{t("teamMap.org.showLess")}</> : <>{block.hidden === 1 ? t("teamMap.org.moreBotsOne") : t("teamMap.org.moreBots", { count: block.hidden })}<ChevronDown size={13} /></>}
            </button>}
          </ProfileMobileTeam>
        ))}
        {layout.tray && layout.tray.bots.length > 0 && (
          <ProfileMobileTeam sectionKey="" teamName={teamName("")} count={layout.tray.bots.length} chart={chart}>
            {layout.tray.bots.map((bot) => row(bot, layout.tray!.bots))}
          </ProfileMobileTeam>
        )}
        {showBusiest && <TeamMapDetail fluid scope={{ kind: "busiest" }} pairs={pairs} bots={bots} onSelect={onBotHandoffs} />}
      </div>
    );
  }
  return (
    <div className="flex shrink-0 flex-col gap-3 px-4 pb-8 pt-1" data-team-map-body="">
      {layout.lead && card(layout.lead.bot, true)}
      {ordered.map((block) => {
        const incoming = layout.links.filter((link) => link.kind !== "bot" && link.toKey === block.key);
        return (
          <section key={block.key} data-team-key={block.key} aria-label={t("canvas.teamRegion", { name: teamName(block.key) })} className="flex flex-col">
            {incoming.map((link) => (
              <div key={link.id} className="-mb-1 mt-0">
                <Connector link={link} label={`${link.kind === "lead" ? layout.lead?.bot.name ?? "" : teamName(link.fromKey)} → ${teamName(block.key)}`} />
              </div>
            ))}
            <div className="rounded-2xl border border-hairline/40 bg-panel p-2">
              <div className="flex min-h-9 items-center gap-2 px-2 text-[13px]"><span className="min-w-0 flex-1 [overflow-wrap:anywhere] font-medium text-ink">{teamName(block.key)}</span>
                <span className="flex items-center gap-1.5 text-[11px] text-ink-secondary">
                  {block.ordered.filter((bot) => orgState(bot) === "working").length > 0 && <span className="flex items-center gap-1"><span className="size-1.5 rounded-full bg-success" />{block.ordered.filter((bot) => orgState(bot) === "working").length}</span>}
                  {block.ordered.filter((bot) => orgState(bot) === "waiting").length > 0 && <span className="flex items-center gap-1"><span className="size-1.5 rounded-full bg-warning" />{block.ordered.filter((bot) => orgState(bot) === "waiting").length}</span>}
                  <span className="text-ink-tertiary">{block.total}</span></span></div>
              <div className="flex flex-col">
                {block.bots.map((placed, index) => {
                  const next = block.bots[index + 1];
                  const link = next ? layout.links.find((item) => item.kind === "bot" && item.fromBot === placed.bot.id && item.toBot === next.bot.id) : undefined;
                  return <Fragment key={placed.bot.id}>{card(placed.bot)}{next && (link ? <Connector link={link} /> : <div className="h-2" />)}</Fragment>;
                })}
                {block.total === 0 && <p className="rounded-xl border border-dashed border-hairline/70 px-4 py-3 text-center text-[12px] text-ink-secondary">{t("canvas.dropHere")}</p>}
              </div>
              {block.total > 4 && <button type="button" onClick={() => onToggleExpanded(block.key)} aria-expanded={block.expanded}
                className="mt-1 flex h-8 w-full items-center justify-center gap-1 rounded-lg text-[12px] text-ink-secondary hover:bg-control">{block.expanded ? <><ChevronUp size={13} />{t("teamMap.org.showLess")}</> : <>{block.hidden === 1 ? t("teamMap.org.moreBotsOne") : t("teamMap.org.moreBots", { count: block.hidden })}<ChevronDown size={13} /></>}</button>}
            </div>
          </section>
        );
      })}
      {layout.tray && (
        <section data-team-key="" aria-label={t("teamMap.org.unassignedAria")} className="rounded-2xl border border-dashed border-hairline bg-panel/50 p-2">
          <button type="button" aria-expanded={layout.tray.open} onClick={onToggleTray} className="flex h-9 w-full items-center gap-2 px-2 text-left text-[13px]">
            <span className="font-medium text-ink">{t("sidebar.section.general")}</span><span className="text-[11px] text-ink-tertiary">{layout.tray.bots.length}</span>
            {layout.tray.open ? <ChevronUp size={14} className="ml-auto text-ink-tertiary" /> : <ChevronDown size={14} className="ml-auto text-ink-tertiary" />}
          </button>
          {layout.tray.open
            ? <div className="flex flex-col gap-2">{layout.tray.bots.map((bot) => card(bot))}</div>
            : <div className="flex flex-wrap gap-2 px-2 pb-1">{layout.tray.bots.map((bot) => <button key={bot.id} type="button" data-bot-id={bot.id} aria-label={t("canvas.editBot", { name: bot.name })} onClick={() => onSelect(bot)}><OrgBotAvatar bot={bot} size={28} state={stateOf(bot)} ring="var(--color-panel)" /></button>)}</div>}
          {!layout.tray.open && selected && layout.tray.bots.some((bot) => bot.id === selected.id) && <div className="mt-2">{card(selected)}</div>}
        </section>
      )}
      {!selected && <TeamMapDetail fluid scope={{ kind: "busiest" }} pairs={pairs} bots={bots} onSelect={onSelect} />}
    </div>
  );
}
