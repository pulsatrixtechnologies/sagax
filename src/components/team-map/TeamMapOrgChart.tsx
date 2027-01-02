import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRightLeft } from "lucide-react";

import type { Bot } from "@/state/store";
import { pageZoom } from "@/lib/popover-placement";
import { cn } from "@/lib/cn";
import { CIRCLE_LABEL_BUTTON } from "@/lib/circle-button";
import { t } from "@/lib/i18n";
import { fetchEnvironmentDescriptor } from "@/lib/environment-descriptor";
import { loadPerspicaxOrg } from "@/lib/perspicax-org";
import { readableError } from "@/lib/plain-error";
import { MAUS_COLORS } from "@/lib/mascot";
import { botMatches, columnsFor, layoutOrgChart, orderTeamBots, type OrgBot, type OrgLayout, type OrgSection, type Rect } from "@/lib/team-map-layout";
import { lastHandoffOf, orgState, type OrgState } from "@/lib/team-map-format";
import { exportThemeOf, renderTeamMapPng } from "@/lib/team-map-export";
import { loadTeamCanvasLayout, parseBotOrders, reorderBot, teamCanvasKeys, wheelCanvasDelta, zoomAt, type Point, type TeamCanvasKeys, type View } from "@/lib/team-canvas";
import { OrgBotAvatar } from "./OrgCard";
import { POPOVER_W, TeamMapBotPopover } from "./TeamMapBotPopover";
import { TeamMapDetail, type TeamMapDetailScope } from "./TeamMapDetail";
import { TeamMapMiniMap } from "./TeamMapMiniMap";
import { TeamMapMobile } from "./TeamMapMobile";
import { ProfileTeamMapToolbar, TeamMapCornerControls, TeamMapToolbar, useSearchShortcut, type StateFilter } from "./TeamMapToolbar";
import { TeamMapWorld } from "./TeamMapWorld";
import { PageEmpty, useProfileLook } from "../content-page";
import { useProfileInnerBack } from "../my-profile/ProfileViewFrame";
import type { TeamMapOrgChartProps } from "./team-map-props";
import { TEAM_MAP_TOP_RESERVE as TOP_RESERVE, teamMapGestures, type TeamMapGesture } from "./team-map-gestures";
const MIN_FIT_SCALE = 0.75;
const DETAIL_KEY = "sagax.teamMapDetail";
const MINIMAP_KEY = "sagax.teamMapMinimap";
const LARGE = 30;

function readFlag(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeFlag(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* storage refused: the choice lasts until the page closes */ }
}

const rectOf = <T extends OrgBot>(layout: OrgLayout<T>, id: string): Rect | null => {
  if (layout.lead?.bot.id === id) return layout.lead;
  for (const block of layout.blocks) { const found = block.bots.find((placed) => placed.bot.id === id); if (found) return found; }
  return layout.tray?.placed.find((placed) => placed.bot.id === id) ?? null;
};

function botPopoverPosition(layout: OrgLayout<Bot>, selectedBot: Bot, view: View, vs: { w: number; h: number }, profile: boolean) {
  const rect = rectOf(layout, selectedBot.id);
  if (!rect) return null;
  const POP_H = profile ? 294 : 200;
  const home = layout.blocks.find((block) => block.ordered.some((bot) => bot.id === selectedBot.id));
  const cardRight = view.x + (rect.x + rect.w) * view.scale, cardLeft = view.x + rect.x * view.scale;
  const width = profile ? Math.min(POPOVER_W, Math.max(220, Math.max(cardLeft, vs.w - cardRight) - 20)) : POPOVER_W;
  const mid = view.y + (rect.y + rect.h / 2) * view.scale;
  const top = Math.max(TOP_RESERVE + 4, Math.min(mid - 40, vs.h - POP_H - 12));
  // What the popover would cover: the other teams, the lead and the tray, in screen px.
  const others: Rect[] = [...layout.blocks.filter((block) => block !== home), ...(layout.lead ? [layout.lead] : []), ...(layout.tray ? [layout.tray] : [])]
    .map((item) => ({ x: view.x + item.x * view.scale, y: view.y + item.y * view.scale, w: item.w * view.scale, h: item.h * view.scale }));
  const covered = (left: number) => others.reduce((sum, item) => {
    const w = Math.min(left + width, item.x + item.w) - Math.max(left, item.x), h = Math.min(top + POP_H, item.y + item.h) - Math.max(top, item.y);
    return sum + (w > 0 && h > 0 ? w * h : 0);
  }, 0);
  const rightLeft = Math.min(cardRight + 12, vs.w - 8 - width), leftLeft = Math.max(8, cardLeft - 12 - width);
  // The side with room: the one that covers less of another team, the right on a tie.
  const side: "left" | "right" = covered(leftLeft) < covered(rightLeft) ? "left" : "right";
  return { side, width, left: side === "right" ? rightLeft : leftLeft, top, arrowTop: Math.max(12, mid - top - 6) };
}

async function exportImage(element: HTMLElement, layout: OrgLayout<Bot>, teamName: (key: string) => string) {
  const blob = await renderTeamMapPng(layout, {
    theme: exportThemeOf(element), teamName, role: (bot) => bot.title || (bot.chiefOfStaff ? t("chat.chiefOfStaff") : t("canvas.bot")),
    state: (bot) => orgState(bot), color: (bot) => (MAUS_COLORS as Record<string, string>)[bot.color] ?? "#777777",
    fontFamily: getComputedStyle(element).fontFamily,
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = `${t("teamMap.org.exportName")}.png`;
  document.body.append(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function TeamMapOrgChart(props: TeamMapOrgChartProps) {
  const { sections, pairs, canManage, leadId, onMove, onComputer } = props;
  const profile = useProfileLook();
  useSearchShortcut();
  const outer = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const mobileDetail = useRef<HTMLDivElement>(null);
  const gesture = useRef<TeamMapGesture | null>(null);
  const suppressClick = useRef(false);
  const touched = useRef(false);
  const storageKeys = useRef<TeamCanvasKeys | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ x: 0, y: TOP_RESERVE, scale: 1 });
  const [query, setQuery] = useState("");
  const [teamFilter, setTeamFilter] = useState<string | null>(null);
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const [selectedTeam, setSelectedTeam] = useState<string | null>(null);
  // One surface per bot: a click opens the popover; the column shows a bot only when it is asked for.
  const [detailBotId, setDetailBotId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [trayOpen, setTrayOpen] = useState(profile);
  const [detailOpen, setDetailOpen] = useState(() => !profile && readFlag(DETAIL_KEY) !== "0");
  useEffect(() => {
    if (profile && detailOpen && mobileDetail.current) {
      mobileDetail.current.focus({ preventScroll: true });
      mobileDetail.current.scrollIntoView({ block: "nearest" });
    }
  }, [profile, detailOpen]);
  const [mobileHandoffs, setMobileHandoffs] = useState(true);
  const [minimapChoice, setMinimapChoice] = useState<"on" | "off" | null>(() => { const v = readFlag(MINIMAP_KEY); return v === "on" || v === "off" ? v : null; });
  const [botOrders, setBotOrders] = useState<Record<string, string[]>>({});
  const [layoutLoaded, setLayoutLoaded] = useState(false);
  const [dragged, setDragged] = useState<{ bot: Bot; point: Point } | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [insertion, setInsertion] = useState<{ botId: string; after: boolean } | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [help, setHelp] = useState(false);

  // The person's own card order (drag to arrange) is presentation, kept where
  // it always was (team-canvas.ts); the team positions are no longer used.
  useEffect(() => {
    let active = true;
    const environment = fetchEnvironmentDescriptor({ signal: AbortSignal.timeout(5_000) }).then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))));
    void Promise.all([environment, loadPerspicaxOrg()]).then(([environment, org]) => {
      if (!active || typeof environment.environmentId !== "string") return;
      try {
        const layout = loadTeamCanvasLayout(localStorage, environment.environmentId, org !== null);
        storageKeys.current = layout.keys;
        setBotOrders(layout.botOrders);
      } catch { storageKeys.current = teamCanvasKeys(environment.environmentId, org !== null); }
    }).catch(() => { /* an older companion arranges without keeping it */ }).finally(() => { if (active) setLayoutLoaded(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      const keys = storageKeys.current;
      if (!keys) return;
      try { if (event.key === null || event.key === keys.botOrder) setBotOrders(parseBotOrders(localStorage.getItem(keys.botOrder))); } catch { /* storage refused */ }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const mobile = size.w > 0 && size.w < (profile ? 560 : 640);
  const profileList = profile && mobile;
  // The return transition snapshots the fitted chart before ResizeObserver runs.
  useLayoutEffect(() => {
    const element = outer.current;
    if (!element) return;
    const measure = () => {
      // The chart and its bot card use local coordinates. The browser rect includes text zoom.
      const box = element.getBoundingClientRect();
      const zoom = pageZoom(element);
      setSize({ w: Math.round(box.width / zoom), h: Math.round(box.height / zoom) });
    };
    const observer = new ResizeObserver(measure);
    if (document.documentElement.dataset.morph === "close") measure();
    observer.observe(element);
    return () => observer.disconnect();
  }, [profileList]);
  // Closing the editor can swap the compact list for the chart. Restore
  // focus to the matching menu only once the chart reflects its new width.
  const returnSection = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (props.editingSection !== undefined) {
      returnSection.current = props.editingSection;
      return;
    }
    const section = returnSection.current;
    const root = outer.current;
    if (section === undefined || !root || size.w !== Math.round(root.getBoundingClientRect().width)) return;
    returnSection.current = undefined;
    if (document.activeElement === document.body) {
      root.querySelector<HTMLElement>(`[data-team-key="${CSS.escape(section)}"] [data-team-map-team-more]`)?.focus({ preventScroll: true });
    }
  }, [props.editingSection, size.w]);
  // The canvas is the area minus the detail column (248 plus its 12 px gutter).
  const vs = { w: size.w - (!profile && !mobile && detailOpen ? 260 : 0), h: size.h };

  const allBots = useMemo(() => sections.flatMap((section) => [...section.chiefs, ...section.members]), [sections]);
  const botById = useMemo(() => new Map(allBots.map((bot) => [bot.id, bot])), [allBots]);
  const nameOf = useCallback((id: string) => botById.get(id)?.name, [botById]);
  const lastOf = useCallback((id: string) => lastHandoffOf(id, pairs, nameOf), [pairs, nameOf]);
  const matchesState = useCallback((bot: Bot) => {
    if (stateFilter === "all") return true;
    const state = orgState(bot);
    return stateFilter === "working" ? state === "working" : state === "waiting";
  }, [stateFilter]);
  const counts = useMemo(() => ({
    all: allBots.length,
    working: allBots.filter((bot) => orgState(bot) === "working").length,
    waiting: allBots.filter((bot) => orgState(bot) === "waiting").length,
  }), [allBots]);

  // What the filters leave: the team filter hides other teams, the state filter hides other bots.
  const shownSections = useMemo<OrgSection<Bot>[]>(() => sections
    .filter((section) => teamFilter === null || section.key === teamFilter)
    .map((section) => ({
      ...section,
      chiefs: section.chiefs.filter((bot) => (!profile && bot.id === leadId) || matchesState(bot)),
      members: section.members.filter(matchesState),
    }))
    .filter((section) => stateFilter === "all" || section.chiefs.length + section.members.length > 0), [sections, teamFilter, stateFilter, leadId, matchesState, profile]);
  const columns = columnsFor(vs.w || 900);
  const personalOrder = useCallback((key: string) => (Object.hasOwn(botOrders, key) ? botOrders[key] : []), [botOrders]);
  const compute = useCallback((open: ReadonlySet<string>, tray: boolean) => layoutOrgChart(shownSections, {
    columns, leadId: leadId && shownSections.some((section) => [...section.chiefs, ...section.members].some((bot) => bot.id === leadId)) ? leadId : null,
    pairs, personalOrder, expanded: open, trayOpen: tray, orderTray: profile,
  }), [shownSections, columns, leadId, pairs, personalOrder, profile]);
  const layout = useMemo(() => {
    const first = compute(expanded, trayOpen);
    if (!query.trim()) return first;
    // A search that matches a bot behind "+N" or in the tray opens it.
    const open = new Set(expanded);
    let tray = trayOpen;
    for (const block of first.blocks) if (block.ordered.slice(block.bots.length).some((bot) => botMatches(bot, query))) open.add(block.key);
    if (first.tray && first.tray.bots.some((bot) => botMatches(bot, query))) tray = true;
    return open.size === expanded.size && tray === trayOpen ? first : compute(open, tray);
  }, [compute, expanded, trayOpen, query]);

  const selectedBot = selectedBotId ? botById.get(selectedBotId) ?? null : null;
  const searching = query.trim().length > 0;
  const focusId = selectedBotId ?? detailBotId;
  const connectedIds = useMemo(() => new Set(focusId ? pairs.filter((pair) => pair.count > 0 || pair.live).flatMap((pair) => pair.sourceBotId === focusId ? [pair.targetBotId] : pair.targetBotId === focusId ? [pair.sourceBotId] : []) : []), [pairs, focusId]);
  const teamName = useCallback((key: string) => (key ? sections.find((section) => section.key === key)?.name ?? key : t("sidebar.section.general")), [sections]);
  const teamOfBot = useCallback((id: string) => sections.find((section) => [...section.chiefs, ...section.members].some((bot) => bot.id === id))?.key ?? "", [sections]);
  const minimapOn = minimapChoice ? minimapChoice === "on" : allBots.length > LARGE;

  // Fit: the whole chart, never smaller than 75% on open (a large map scrolls).
  const fit = useCallback((floor: number) => {
    if (!vs.w || !vs.h) return;
    // The toolbar floats over the top TOP_RESERVE px; the chart sits under it.
    const availableH = vs.h - TOP_RESERVE - 8;
    const scale = Math.max(floor, Math.min(1, vs.w / layout.width, availableH / layout.height));
    const contentH = layout.height * scale;
    setView({ scale, x: (vs.w - layout.width * scale) / 2, y: TOP_RESERVE + (contentH < availableH ? (availableH - contentH) / 2 : 0) });
  }, [vs.w, vs.h, layout.width, layout.height]);
  const sig = `${Math.round(layout.width)}x${Math.round(layout.height)}:${vs.w}x${vs.h}:${mobile}`;
  useLayoutEffect(() => { if (!touched.current) fit(MIN_FIT_SCALE); }, [fit, sig]);
  const fitButton = () => { touched.current = false; fit(0.3); };
  const zoom = (factor: number) => {
    touched.current = true;
    setView((previous) => zoomAt(previous, Math.max(0.3, Math.min(1.5, previous.scale * factor)), { x: vs.w / 2, y: vs.h / 2 }));
  };
  useEffect(() => {
    const element = viewport.current;
    if (!element || mobile) return;
    const wheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest("[data-team-map-popover], [role=menu], [role=listbox], [data-team-map-toolbar], details[open]")) return;
      event.preventDefault();
      if (gesture.current) return;
      touched.current = true;
      const bounds = element.getBoundingClientRect();
      const delta = wheelCanvasDelta(event, bounds.height);
      setView((previous) => delta.kind === "zoom"
        ? zoomAt(previous, Math.min(1.5, Math.max(0.3, previous.scale * delta.factor)), { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
        : { ...previous, x: previous.x - delta.dx, y: previous.y - delta.dy });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [mobile]);

  const saveBotOrder = (block: Pick<OrgLayout<Bot>["blocks"][number], "key" | "name" | "ordered">, bot: Bot, index: number) => {
    let order = reorderBot(block.ordered, bot.id, index);
    const team = profile && sections.find((item) => item.key === block.key);
    if (team && stateFilter !== "all") {
      const members = [...team.chiefs, ...team.members].filter((member) => member.id !== leadId);
      const visible = new Set(order);
      const rest = order.values();
      order = orderTeamBots(members, pairs, new Set(botById.keys()), personalOrder(block.key))
        .map((member) => visible.has(member.id) ? rest.next().value ?? member.id : member.id);
    }
    const next = { ...botOrders, [block.key]: order };
    setBotOrders(next);
    if (storageKeys.current) { try { localStorage.setItem(storageKeys.current.botOrder, JSON.stringify(next)); } catch { /* ordering stays usable without storage */ } }
    setAnnouncement(t("canvas.arrangedBot", { name: bot.name, team: block.key ? block.name : t("sidebar.section.general") }));
  };
  const arrangeBot = (bot: Bot, delta: number) => {
    const block = layout.blocks.find((item) => item.ordered.some((other) => other.id === bot.id))
      ?? (profile && layout.tray?.bots.some((item) => item.id === bot.id) ? { key: "", name: teamName(""), ordered: layout.tray.bots } : null);
    if (!block) return;
    saveBotOrder(block, bot, block.ordered.findIndex((other) => other.id === bot.id) + delta);
  };

  const requestTeamMove = (bot: Bot, destination: string) => {
    if (!canManage || moving) return;
    setMoving(bot.id);
    setAnnouncement(t("canvas.reviewMove", { name: bot.name, team: teamName(destination) }));
    void onMove(bot, destination).then((moved) => {
      setAnnouncement(moved === false ? t("canvas.moveCancelled") : t("canvas.moved", { name: bot.name, team: teamName(destination) }));
    }).catch((error: unknown) => setAnnouncement(readableError(error))).finally(() => setMoving(null));
  };
  const select = (bot: Bot) => {
    if (suppressClick.current) return;
    setSelectedBotId((was) => (was === bot.id ? null : bot.id));
    setSelectedTeam(null);
    setDetailBotId(null);
    if (profile) setDetailOpen(false);
  };
  const closeSelection = () => { setSelectedBotId(null); setSelectedTeam(null); setDetailBotId(null); };

  const { startGesture, finish, moveGesture, onKeyDown } = teamMapGestures({
    profile, mobile, canManage, layoutLoaded, moving, layout, view, viewport, outer, gesture, suppressClick,
    touched, botById, teamOfBot, setView, setDragged, setDropKey, setInsertion, saveBotOrder,
    arrangeBot, requestTeamMove, closeSelection, setHelp, zoom, fitButton,
  });

  const toggleExpanded = (key: string) => setExpanded((previous) => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const toggleTray = () => setTrayOpen((was) => !was);
  const openDetail = () => {
    setDetailOpen(true);
    if (!profile) writeFlag(DETAIL_KEY, "1");
  };
  const toggleDetail = () => {
    if (detailOpen) {
      setDetailOpen(false);
      setDetailBotId(null);
      if (profile) {
        setSelectedTeam(null);
        (mobile ? outer.current : viewport.current)?.focus({ preventScroll: true });
      } else writeFlag(DETAIL_KEY, "0");
      return;
    }
    openDetail();
    // Opened from the toolbar with a bot selected: the column takes the bot and the popover closes.
    if (selectedBotId) { setDetailBotId(selectedBotId); setSelectedBotId(null); }
  };
  const focusMap = () => (mobile ? outer.current : viewport.current)?.focus({ preventScroll: true });
  const showHandoffs = (id: string) => {
    setDetailBotId(id);
    setSelectedBotId(null);
    setSelectedTeam(null);
    openDetail();
    if (profile) focusMap();
  };
  const showTeamHandoffs = (key: string) => {
    setSelectedTeam(key);
    setSelectedBotId(null);
    setDetailBotId(null);
    openDetail();
  };
  useProfileInnerBack(() => {
    if (gesture.current) { finish(undefined, true); return true; }
    if (selectedBotId) {
      const card = [...(outer.current?.querySelectorAll<HTMLButtonElement>("[data-org-card]") ?? [])]
        .find((button) => button.dataset.botId === selectedBotId);
      closeSelection();
      card?.focus({ preventScroll: true });
      return true;
    }
    if (detailOpen) { toggleDetail(); return true; }
    if (help) { setHelp(false); focusMap(); return true; }
    return false;
  });
  const toggleMinimap = () => { const next = minimapOn ? "off" : "on"; setMinimapChoice(next); writeFlag(MINIMAP_KEY, next); };
  const panTo = (worldX: number, worldY: number) => { touched.current = true; setView((previous) => ({ ...previous, x: vs.w / 2 - worldX * previous.scale, y: (vs.h + TOP_RESERVE) / 2 - worldY * previous.scale })); };

  const detailBot = detailBotId ? botById.get(detailBotId) ?? null : null;
  const scopedSection = profile && selectedTeam !== null ? sections.find((section) => section.key === selectedTeam) : null;
  const scopedBots = scopedSection ? [...scopedSection.chiefs, ...scopedSection.members]
    : layout.blocks.find((block) => block.key === selectedTeam)?.ordered ?? sections.find((section) => section.key === selectedTeam)?.members ?? [];
  const scope: TeamMapDetailScope = detailBot ? { kind: "bot", bot: detailBot }
    : selectedTeam !== null ? { kind: "team", key: selectedTeam, name: teamName(selectedTeam), botIds: scopedBots.map((bot) => bot.id) }
    : { kind: "busiest" };
  const Toolbar = profile ? ProfileTeamMapToolbar : TeamMapToolbar;
  const handoffsVisible = (profileList && mobileHandoffs) || detailOpen;
  const toggleHandoffs = () => {
    if (!profileList) { toggleDetail(); return; }
    if (detailOpen) toggleDetail();
    setMobileHandoffs(!handoffsVisible);
  };
  const toolbar = (
    <Toolbar query={query} onQuery={setQuery}
      teams={sections.map((section) => ({ key: section.key, name: section.key ? section.name : t("sidebar.section.general"), count: section.chiefs.length + section.members.length })).filter((team) => profile || team.key !== "")}
      teamFilter={teamFilter} onTeamFilter={setTeamFilter} stateFilter={stateFilter} onStateFilter={setStateFilter} counts={counts}
      scale={view.scale} onFit={fitButton} onZoom={zoom} detailOpen={handoffsVisible} onToggleDetail={toggleHandoffs}
      minimap={minimapOn} onMinimap={toggleMinimap} onExport={() => {
        const element = viewport.current ?? (profile ? outer.current : null);
        if (element) void exportImage(element, layout, teamName).catch(() => setAnnouncement(t("teamMap.org.exportFailed")));
      }} onKeyboard={() => setHelp((was) => !was)} compact={mobile} />
  );

  const stateOf = (bot: Bot): OrgState => orgState(bot);
  const dimmed = (bot: Bot) => (searching && !botMatches(bot, query)) || (!searching && focusId !== null && bot.id !== focusId && !connectedIds.has(bot.id));
  const linkDim = (link: OrgLayout<Bot>["links"][number]) => {
    if (!focusId) return false;
    if (link.kind === "bot") return link.fromBot !== focusId && link.toBot !== focusId;
    const home = teamOfBot(focusId);
    return !(home === link.fromKey || home === link.toKey || (link.kind === "lead" && layout.lead?.bot.id === focusId));
  };

  const popover = selectedBot && !mobile ? botPopoverPosition(layout, selectedBot, view, vs, profile) : null;
  const noBotMatches = searching && !allBots.some((bot) => {
    return (teamFilter === null || teamOfBot(bot.id) === teamFilter) && (matchesState(bot) || (!profile && bot.id === leadId)) && botMatches(bot, query);
  });
  const detail = <TeamMapDetail scope={scope} pairs={pairs} bots={allBots} onSelect={(bot) => showHandoffs(bot.id)} onClose={toggleDetail} fluid={profile && mobile} />;

  if (mobile) {
    return (
      <div ref={outer} role="region" aria-label={t("canvas.region")} data-team-canvas data-team-map-mobile="" tabIndex={profile ? -1 : undefined} className={cn("relative flex min-h-0 flex-1 flex-col", profile ? "gap-3" : "overflow-y-auto")} onKeyDown={onKeyDown}>
        {toolbar}
        {profile && (noBotMatches || (layout.blocks.length === 0 && !layout.lead && !layout.tray)) && <PageEmpty>
          {t(searching || stateFilter !== "all" ? "teamMap.org.noBotMatches" : "canvas.dropHere")}
        </PageEmpty>}
        <TeamMapMobile layout={layout} pairs={pairs} bots={allBots} query={query} selectedBotId={selectedBotId} onSelect={select} stateOf={stateOf} lastOf={lastOf}
          teamName={teamName} dim={dimmed} onComputer={onComputer} onClose={closeSelection} onToggleExpanded={toggleExpanded} onToggleTray={toggleTray}
          showBusiest={mobileHandoffs && !detailOpen} onBotHandoffs={(bot) => showHandoffs(bot.id)}
          onTeamHandoffs={showTeamHandoffs} teamOfBot={teamOfBot} onArrange={arrangeBot}
          requestMove={requestTeamMove} layoutLoaded={layoutLoaded} chart={props} />
        {profile && detailOpen && <div ref={mobileDetail} tabIndex={-1}>{detail}</div>}
        {help && <p role="status" className="mx-4 mb-4 rounded-lg bg-panel px-3 py-2 text-[12px] text-ink-secondary">{t(profile ? "teamMap.org.keyboardList" : "teamMap.org.keyboardHelp")}</p>}
        {profile && <p role="status" aria-live="polite" className="sr-only">{announcement}</p>}
      </div>
    );
  }

  return (
    <>
    {profile && toolbar}
    <div ref={outer} className={cn("relative flex min-h-0 flex-1", profile && "isolate h-[clamp(420px,58dvh,560px)] flex-none rounded-2xl border border-hairline/50")}>
      <div ref={viewport} role="region" aria-label={t("canvas.region")} tabIndex={0} data-team-canvas data-virtual-root="both"
        className={cn("relative min-h-0 min-w-0 flex-1 touch-none select-none overflow-clip outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40", gesture.current?.moved && gesture.current.kind === "pan" && "cursor-grabbing", profile && "rounded-2xl bg-panel")}
        style={{ backgroundImage: `radial-gradient(circle, color-mix(in srgb, var(--color-ink-secondary) ${profile ? 12 : 18}%, transparent) 1px, transparent 1px)`, backgroundSize: `${24 * view.scale}px ${24 * view.scale}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        onPointerDown={startGesture} onPointerMove={moveGesture} onPointerUp={(event) => finish(event)} onPointerCancel={(event) => finish(event, true)}
        onDragStart={(event) => event.preventDefault()} onKeyDown={onKeyDown}
        onPointerDownCapture={(event) => { if (!(event.target as HTMLElement).closest("details")) event.currentTarget.querySelectorAll("details[open]").forEach((element) => element.removeAttribute("open")); }}
        onClickCapture={(event) => { if (suppressClick.current) { suppressClick.current = false; event.preventDefault(); event.stopPropagation(); } }}
        onLostPointerCapture={() => { if (gesture.current) finish(undefined, true); }}>
        {profile ? <button type="button" data-team-map-busiest="" aria-pressed={detailOpen && scope.kind === "busiest"}
          className={cn(CIRCLE_LABEL_BUTTON, "absolute right-3 top-3 z-30 h-8", detailOpen && "right-[272px]")}
          onClick={() => {
            if (detailOpen && scope.kind === "busiest") { toggleDetail(); return; }
            closeSelection();
            openDetail();
          }}><ArrowRightLeft size={14} aria-hidden="true" />{t("teamMap.org.busiest")}</button>
          : <div className="absolute inset-x-4 top-3 z-40">{toolbar}</div>}
        <TeamMapWorld {...props} layout={layout} view={view} query={query} selectedBotId={selectedBotId}
          selectedTeam={selectedTeam} botById={botById} teamName={teamName} teamOfBot={teamOfBot} linkDim={linkDim}
          stateOf={stateOf} dimmed={dimmed} lastOf={lastOf} select={select} connectedIds={connectedIds}
          dragged={dragged} dropKey={dropKey} insertion={insertion} moving={moving}
          onTeamHandoffs={showTeamHandoffs} toggleExpanded={toggleExpanded} onToggleTray={toggleTray} />
        {selectedBot && popover && (
          <TeamMapBotPopover bot={selectedBot} state={stateOf(selectedBot)} last={lastOf(selectedBot.id)} teamName={teamName(teamOfBot(selectedBot.id))}
            side={popover.side} width={popover.width} left={popover.left} top={popover.top} arrowTop={popover.arrowTop} onClose={closeSelection} onComputer={onComputer} onShowHandoffs={() => showHandoffs(selectedBot.id)}
            handoffCount={pairs.reduce((total, pair) => total + (pair.sourceBotId === selectedBot.id || pair.targetBotId === selectedBot.id ? pair.count : 0), 0)} />
        )}
        {minimapOn && <TeamMapMiniMap layout={layout} view={view} size={{ w: vs.w, h: vs.h }} onPan={panTo} />}
        {profile && <TeamMapCornerControls scale={view.scale} onFit={fitButton} onZoom={zoom} />}
        {dragged && <div className="pointer-events-none absolute z-50 rounded-xl border border-accent/40 bg-card px-3 py-2 text-[13px] shadow-lg" style={{ left: dragged.point.x + 16, top: dragged.point.y + 16 }}>
          <span className="flex items-center gap-2"><OrgBotAvatar bot={dragged.bot} size={22} state={stateOf(dragged.bot)} />{dragged.bot.name}</span>
          {dropKey !== null && <p className="mt-1 text-[10px] text-ink-secondary">{dropKey === teamOfBot(dragged.bot.id) ? t("canvas.arrangeBot", { name: dragged.bot.name, team: teamName(dropKey) }) : t("canvas.moveBot", { name: dragged.bot.name, team: teamName(dropKey) })}</p>}</div>}
        {help && <p role="status" data-team-map-keys="" className={cn("absolute right-4 z-40 max-w-[320px] rounded-xl border border-hairline/60 bg-panel px-3 py-2 text-[12px] leading-4 text-ink-secondary shadow-sm", profile ? "bottom-14" : "bottom-4")}>{t("teamMap.org.keyboardHelp")}</p>}
        <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
        {announcement && <p aria-hidden="true" className="pointer-events-none absolute bottom-4 left-1/2 z-40 max-w-[440px] -translate-x-1/2 rounded-lg bg-app/90 px-2 py-1.5 text-[11px] text-ink-secondary">{announcement}</p>}
        {profile && (noBotMatches || (layout.blocks.length === 0 && !layout.lead && !layout.tray)) &&
          <div className="absolute inset-x-4 top-16">
            <PageEmpty>{t(searching || stateFilter !== "all" ? "teamMap.org.noBotMatches" : "canvas.dropHere")}</PageEmpty>
          </div>}
        {!profile && searching && !layout.blocks.some((block) => block.ordered.some((bot) => botMatches(bot, query))) && !layout.tray?.bots.some((bot) => botMatches(bot, query)) && !(layout.lead && botMatches(layout.lead.bot, query))
          && <p className="absolute left-1/2 top-24 z-30 -translate-x-1/2 rounded-lg bg-panel px-3 py-2 text-[12px] text-ink-secondary">{t("teamMap.org.noBotMatches")}</p>}
      </div>
      {detailOpen && (
        <div className={profile ? "absolute bottom-14 right-3 top-3 z-40" : "shrink-0 py-3 pr-3"}>
          {detail}
        </div>
      )}
    </div>
    </>
  );
}
