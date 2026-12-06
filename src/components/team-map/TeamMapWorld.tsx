import { ChevronDown, ChevronUp, Monitor } from "lucide-react";
import type { Bot } from "@/state/store";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { botMatches, CARD_H, type OrgLayout } from "@/lib/team-map-layout";
import { orgState, orgStateLabel, type OrgState } from "@/lib/team-map-format";
import type { View } from "@/lib/team-canvas";
import { useProfileLook } from "../content-page";
import { OrgBotAvatar, OrgCard } from "./OrgCard";
import { TeamMenu } from "./TeamMenu";
import type { TeamMapOrgChartProps } from "./TeamMapOrgChart";

export function TeamMapWorld({ sections, canManage, onInstructions, onMemory, onEditTeam, onDeleteTeam, onTeamComputer,
  teamComputers = {}, layout, view, query, selectedBotId, selectedTeam, botById, teamName, teamOfBot, linkDim, stateOf, dimmed,
  lastOf, select, connectedIds, dragged, dropKey, insertion, moving, onTeamHandoffs, toggleExpanded, onToggleTray }: Pick<
    TeamMapOrgChartProps, "sections" | "canManage" | "onInstructions" | "onMemory" | "onEditTeam" | "onDeleteTeam" | "onTeamComputer" | "teamComputers"
  > & {
  layout: OrgLayout<Bot>;
  view: View;
  query: string;
  selectedBotId: string | null;
  selectedTeam: string | null;
  botById: Map<string, Bot>;
  teamName: (key: string) => string;
  teamOfBot: (id: string) => string;
  linkDim: (link: OrgLayout<Bot>["links"][number]) => boolean;
  stateOf: (bot: Bot) => OrgState;
  dimmed: (bot: Bot) => boolean;
  lastOf: (id: string) => string | null;
  select: (bot: Bot) => void;
  connectedIds: ReadonlySet<string>;
  dragged: { bot: Bot } | null;
  dropKey: string | null;
  insertion: { botId: string; after: boolean } | null;
  moving: string | null;
  onTeamHandoffs: (key: string) => void;
  toggleExpanded: (key: string) => void;
  onToggleTray: () => void;
}) {
  const profile = useProfileLook();
  const searching = Boolean(query.trim());
  return (
    <div data-canvas-world className="absolute left-0 top-0 origin-top-left" style={{ width: layout.width, height: layout.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
      <svg width={layout.width} height={layout.height} className="pointer-events-none absolute left-0 top-0 z-10" aria-hidden="true" data-team-map-links="">
        {layout.links.map((link) => {
          const color = link.state === "running" ? "var(--color-success)" : link.state === "queued" ? "var(--color-warning)" : "color-mix(in srgb, var(--color-ink) 42%, transparent)";
          return (
            <g key={link.id} data-link={link.id} data-link-kind={link.kind} data-link-state={link.state} opacity={linkDim(link) ? 0.3 : 1}>
              <path d={link.path} fill="none" stroke={color} strokeWidth={link.state === "running" ? 2 : 1.5} strokeDasharray={link.reviews ? "5 4" : undefined} strokeLinecap="round" />
              {link.reviews
                ? <circle cx={link.end.x} cy={link.end.y} r={3.5} fill="var(--color-app)" stroke={color} strokeWidth={1.5} />
                : <polygon points="0,0 -8,-4 -8,4" fill={color} transform={`translate(${link.end.x} ${link.end.y}) rotate(${link.end.angle})`} />}
            </g>
          );
        })}
      </svg>
      {layout.links.filter((link) => link.badge).map((link) => (
        <span key={`b:${link.id}`} data-link-badge={link.id} title={t("teamMap.org.linkAria", { from: link.kind === "bot" ? botById.get(link.fromBot!)?.name ?? "" : teamName(link.fromKey), to: link.kind === "bot" ? botById.get(link.toBot!)?.name ?? "" : teamName(link.toKey), count: link.count })}
          className={cn("pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border bg-app px-1.5 text-center text-[11px] font-medium leading-4 tabular-nums",
            link.state === "running" ? "border-success text-success" : "border-hairline text-ink-secondary", linkDim(link) && "opacity-30")}
          style={{ left: link.badge!.x, top: link.badge!.y }}>{link.badge!.text}</span>
      ))}
      {layout.lead && (
        <div className="absolute z-20" style={{ left: layout.lead.x, top: layout.lead.y, width: layout.lead.w, height: layout.lead.h }}>
          <OrgCard bot={layout.lead.bot} lead state={stateOf(layout.lead.bot)} selected={selectedBotId === layout.lead.bot.id} dim={dimmed(layout.lead.bot) && selectedBotId !== layout.lead.bot.id}
            match={searching && botMatches(layout.lead.bot, query)} last={lastOf(layout.lead.bot.id)} onSelect={select} className="h-full w-full" />
        </div>
      )}
      {layout.blocks.map((block) => {
        const section = sections.find((item) => item.key === block.key);
        const label = block.key ? block.name : t("sidebar.section.general");
        const dropping = dragged !== null && dropKey === block.key && teamOfBot(dragged.bot.id) !== block.key;
        const computer = Object.hasOwn(teamComputers, block.key) ? teamComputers[block.key] : undefined;
        const members = block.ordered;
        const summary = { working: members.filter((bot) => orgState(bot) === "working").length, waiting: members.filter((bot) => orgState(bot) === "waiting").length };
        return (
          <section key={block.key} data-team-key={block.key} data-team-depth={section?.depth ?? 0} aria-label={t("canvas.teamRegion", { name: label })}
            className={cn("absolute rounded-2xl border bg-panel", dropping ? "border-accent ring-2 ring-accent/25" : "border-hairline/40", selectedTeam === block.key && "ring-1 ring-accent/40", section?.parent && "border-l-[3px] border-l-accent/40")}
            style={{ left: block.x, top: block.y, width: block.w, height: block.h }}>
            <header className={cn("flex h-11 items-center", profile ? "gap-1 px-2" : "gap-1.5 px-3")}>
              <button type="button" data-team-select={block.key} aria-label={t("teamMap.org.teamHandoffs", { name: label })} title={profile ? label : undefined} onClick={() => onTeamHandoffs(block.key)}
                className="flex min-w-0 flex-1 flex-col rounded-md py-0.5 text-left leading-[16px] focus-visible:outline-2 focus-visible:outline-accent">
                <span className="truncate text-[13px] font-medium text-ink">{label}</span>
                {section?.parent && <span data-sub-team-of={section.parent} className="truncate text-[11px] text-ink-secondary">{t("team.subTeamOf", { name: section.parent })}</span>}
              </button>
              {computer && (!profile || onTeamComputer) && <button type="button" aria-label={t("canvas.teamComputer", { team: label, name: computer.name })} title={`${computer.name}${computer.state ? ` · ${computer.state}` : ""}`} disabled={!onTeamComputer} onClick={() => onTeamComputer?.(block.key)}
                className={cn("flex min-w-0 shrink items-center gap-1 rounded-md px-1 py-1 text-[11px] text-ink-secondary hover:bg-control hover:text-ink disabled:pointer-events-none", profile ? "max-w-[58px]" : "max-w-[70px]")}><Monitor size={12} className="shrink-0" /><span className="truncate">{computer.name}</span></button>}
              <span className="flex items-center gap-1.5 whitespace-nowrap text-[11px] text-ink-secondary" data-team-count={block.total}>
                {summary.working > 0 && <span className="flex items-center gap-1" title={t("teamMap.org.state.working")}><span className="size-1.5 rounded-full bg-success" />{summary.working}</span>}
                {summary.waiting > 0 && <span className="flex items-center gap-1" title={t("teamMap.org.state.waiting")}><span className="size-1.5 rounded-full bg-warning" />{summary.waiting}</span>}
                <span className="tabular-nums text-ink-tertiary">{block.total}</span>
              </span>
              {canManage && <TeamMenu sectionKey={block.key} label={label} onEditTeam={onEditTeam} onInstructions={onInstructions} onMemory={onMemory} onDeleteTeam={onDeleteTeam} />}
            </header>
            {dropping && <div className="pointer-events-none absolute -top-7 left-2 z-30 max-w-[calc(100%-16px)] truncate rounded-md bg-accent px-2 py-1 text-[10px] text-accent-ink shadow-sm">{t("canvas.moveBot", { name: dragged!.bot.name, team: label })}</div>}
            {block.total === 0 && <p className="absolute flex items-center justify-center rounded-xl border border-dashed border-hairline/70 px-4 text-center text-[12px] leading-4 text-ink-secondary" style={{ left: 12, top: 44, width: block.w - 24, height: CARD_H }}>{t("canvas.dropHere")}</p>}
            {block.bots.map((placed) => (
              <div key={placed.bot.id} className="absolute z-[15]" style={{ left: placed.x - block.x, top: placed.y - block.y, width: placed.w, height: placed.h }}>
                {insertion?.botId === placed.bot.id && <div className={cn("pointer-events-none absolute inset-x-1 h-0.5 rounded bg-accent", insertion.after ? "-bottom-[9px]" : "-top-[9px]")} />}
                <OrgCard bot={placed.bot} arrangeable state={stateOf(placed.bot)} selected={selectedBotId === placed.bot.id} dim={dimmed(placed.bot)} match={searching && botMatches(placed.bot, query)}
                  connected={connectedIds.has(placed.bot.id)} moving={dragged?.bot.id === placed.bot.id || moving === placed.bot.id} last={lastOf(placed.bot.id)} onSelect={select} className="h-full w-full" />
              </div>
            ))}
            {block.total > 4 && (
              <button type="button" data-team-more={block.key} aria-expanded={block.expanded} onClick={() => toggleExpanded(block.key)}
                className="absolute flex items-center justify-center gap-1 rounded-lg text-[12px] text-ink-secondary hover:bg-control hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                style={{ left: 12, width: block.w - 24, bottom: 12, height: 24 }}>
                {block.expanded ? <><ChevronUp size={13} />{t("teamMap.org.showLess")}</> : <>{block.hidden === 1 ? t("teamMap.org.moreBotsOne") : t("teamMap.org.moreBots", { count: block.hidden })}<ChevronDown size={13} /></>}
              </button>
            )}
          </section>
        );
      })}
      {layout.tray && (
        <section data-team-key="" aria-label={t("teamMap.org.unassignedAria")}
          className={cn("absolute rounded-2xl border border-dashed bg-panel/50", dragged !== null && dropKey === "" && teamOfBot(dragged.bot.id) !== "" ? "border-accent ring-2 ring-accent/25" : "border-hairline")}
          style={{ left: layout.tray.x, top: layout.tray.y, width: layout.tray.w, height: layout.tray.h }}>
          <div className={cn("flex items-center gap-3 px-4 text-[13px]", layout.tray.open ? "h-11" : "h-full")}>
            <button type="button" data-team-tray="" aria-expanded={layout.tray.open} onClick={onToggleTray} className="flex items-center gap-2 rounded-md py-1 text-left focus-visible:outline-2 focus-visible:outline-accent">
              <span className="font-medium text-ink">{t("sidebar.section.general")}</span><span className="text-[11px] text-ink-tertiary">{layout.tray.bots.length}</span>
              {layout.tray.open ? <ChevronUp size={14} className="text-ink-tertiary" /> : <ChevronDown size={14} className="text-ink-tertiary" />}
            </button>
            {!layout.tray.open && <div className="flex items-center gap-2">{layout.tray.bots.slice(0, 12).map((bot) => (
              <button key={bot.id} type="button" data-bot-id={bot.id} data-org-card="" title={`${bot.name} · ${orgStateLabel(stateOf(bot))}`} aria-label={t("canvas.editBot", { name: bot.name })}
                onClick={() => select(bot)}
                className={cn("rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/60", searching && botMatches(bot, query) && "ring-2 ring-accent/50", selectedBotId === bot.id && "ring-2 ring-accent")}>
                <OrgBotAvatar bot={bot} size={28} state={stateOf(bot)} ring="var(--color-panel)" /></button>
            ))}{layout.tray.bots.length > 12 && <span className="text-[11px] text-ink-tertiary">+{layout.tray.bots.length - 12}</span>}</div>}
            {canManage && <span className="ml-auto"><TeamMenu sectionKey="" label={t("sidebar.section.general")} onEditTeam={onEditTeam} onInstructions={onInstructions} onMemory={onMemory} onDeleteTeam={onDeleteTeam} /></span>}
          </div>
          {layout.tray.placed.map((placed) => (
            <div key={placed.bot.id} className="absolute z-[15]" style={{ left: placed.x - layout.tray!.x, top: placed.y - layout.tray!.y, width: placed.w, height: placed.h }}>
              <OrgCard bot={placed.bot} arrangeable state={stateOf(placed.bot)} selected={selectedBotId === placed.bot.id} dim={dimmed(placed.bot)} match={searching && botMatches(placed.bot, query)}
                moving={dragged?.bot.id === placed.bot.id || moving === placed.bot.id} last={lastOf(placed.bot.id)} onSelect={select} className="h-full w-full" />
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
