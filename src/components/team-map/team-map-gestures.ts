import type { Dispatch, KeyboardEvent, PointerEvent, RefObject, SetStateAction } from "react";
import type { Bot } from "@/state/store";
import type { OrgBlock, OrgLayout } from "@/lib/team-map-layout";
import type { Point, View } from "@/lib/team-canvas";

export const TEAM_MAP_TOP_RESERVE = 56;

export type TeamMapGesture = { id: number; start: Point; view: View; moved: boolean } & ({ kind: "pan" } | { kind: "bot"; bot: Bot });

export function teamMapGestures({ profile, mobile, canManage, layoutLoaded, moving, layout, view, viewport, outer,
  gesture, suppressClick, touched, botById, teamOfBot, setView, setDragged, setDropKey, setInsertion,
  saveBotOrder, arrangeBot, requestTeamMove, closeSelection, setHelp, zoom, fitButton }: {
  profile: boolean;
  mobile: boolean;
  canManage: boolean;
  layoutLoaded: boolean;
  moving: string | null;
  layout: OrgLayout<Bot>;
  view: View;
  viewport: RefObject<HTMLDivElement | null>;
  outer: RefObject<HTMLDivElement | null>;
  gesture: RefObject<TeamMapGesture | null>;
  suppressClick: RefObject<boolean>;
  touched: RefObject<boolean>;
  botById: Map<string, Bot>;
  teamOfBot: (id: string) => string;
  setView: Dispatch<SetStateAction<View>>;
  setDragged: (dragged: { bot: Bot; point: Point } | null) => void;
  setDropKey: (key: string | null) => void;
  setInsertion: (insertion: { botId: string; after: boolean } | null) => void;
  saveBotOrder: (block: OrgBlock<Bot>, bot: Bot, index: number) => void;
  arrangeBot: (bot: Bot, delta: number) => void;
  requestTeamMove: (bot: Bot, destination: string) => void;
  closeSelection: () => void;
  setHelp: (help: boolean) => void;
  zoom: (factor: number) => void;
  fitButton: () => void;
}) {
  // Pointer: a drag on a card arranges it or moves it to another team; a drag on empty space pans.
  const destinationAt = (x: number, y: number) => {
    const node = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-team-key]");
    return node && viewport.current?.contains(node) ? node.dataset.teamKey ?? null : null;
  };
  const insertionAt = (bot: Bot, y: number) => {
    const block = layout.blocks.find((item) => item.ordered.some((other) => other.id === bot.id));
    if (!block) return null;
    const remaining = block.bots.filter((placed) => placed.bot.id !== bot.id);
    const index = remaining.findIndex((placed) => {
      const node = viewport.current?.querySelector<HTMLElement>(`[data-bot-id="${placed.bot.id}"]`);
      const box = node?.getBoundingClientRect();
      return box ? y < box.top + box.height / 2 : false;
    });
    return { block, remaining, index: index < 0 ? remaining.length : index };
  };
  const startGesture = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || gesture.current || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("button:not([data-org-card]), a, input, [data-team-map-popover], [data-team-map-minimap], [data-team-map-toolbar]")) return;
    if (profile && target.closest("summary, [data-team-map-detail], [data-team-map-corner], [role=menu]")) return;
    const card = target.closest<HTMLElement>("[data-org-card]");
    const bot = card?.dataset.botId ? botById.get(card.dataset.botId) : undefined;
    if (card && !bot) return;
    if (bot && (moving || !layoutLoaded || bot.id === layout.lead?.bot.id)) return;
    if (!bot) { event.preventDefault(); window.getSelection()?.removeAllRanges(); }
    gesture.current = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, view, moved: false, ...(bot ? { kind: "bot" as const, bot } : { kind: "pan" as const }) } as TeamMapGesture;
    suppressClick.current = false;
  };
  const finish = (event?: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const active = gesture.current;
    if (!active || (event && active.id !== event.pointerId)) return;
    gesture.current = null;
    suppressClick.current = active.moved;
    window.setTimeout(() => { suppressClick.current = false; }, 0);
    setDragged(null); setDropKey(null); setInsertion(null);
    if (viewport.current?.hasPointerCapture(active.id)) viewport.current.releasePointerCapture(active.id);
    if (cancelled) { setView(active.view); return; }
    if (!active.moved) { if (active.kind === "pan") closeSelection(); return; }
    if (active.kind === "bot" && event) {
      const destination = destinationAt(event.clientX, event.clientY);
      if (destination === null) return;
      const home = teamOfBot(active.bot.id);
      if (destination === home) {
        const position = insertionAt(active.bot, event.clientY);
        if (position) saveBotOrder(position.block, active.bot, position.index);
        return;
      }
      requestTeamMove(active.bot, destination);
    }
  };
  const moveGesture = (event: PointerEvent<HTMLDivElement>) => {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    if (event.buttons === 0) { finish(event, true); return; }
    const dx = event.clientX - active.start.x, dy = event.clientY - active.start.y;
    if (!active.moved && Math.hypot(dx, dy) < 5) return;
    if (!active.moved) { event.preventDefault(); window.getSelection()?.removeAllRanges(); }
    active.moved = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (active.kind === "pan") { touched.current = true; setView({ ...active.view, x: active.view.x + dx, y: active.view.y + dy }); return; }
    const bounds = event.currentTarget.getBoundingClientRect();
    setDragged({ bot: active.bot, point: { x: event.clientX - bounds.left, y: event.clientY - bounds.top } });
    const destination = destinationAt(event.clientX, event.clientY);
    const same = destination === teamOfBot(active.bot.id);
    setDropKey(same || canManage ? destination : null);
    const position = same ? insertionAt(active.bot, event.clientY) : null;
    const anchor = position?.remaining[position.index] ?? position?.remaining.at(-1);
    setInsertion(position && anchor ? { botId: anchor.bot.id, after: position.index === position.remaining.length } : null);
  };

  // Keyboard: arrows walk the bots by where they are, Enter selects, Alt+arrows reorder.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      if (profile) return;
      finish(undefined, true);
      const open = [...(viewport.current?.querySelectorAll("details[open]") ?? [])];
      if (open.length) { open.forEach((element) => { element.querySelector("summary")?.focus({ preventScroll: true }); element.removeAttribute("open"); }); return; }
      closeSelection(); setHelp(false); return;
    }
    const target = event.target as HTMLElement;
    if (target.closest("input, [role=menu], [role=listbox]")) return;
    const card = target.closest<HTMLElement>("[data-org-card]");
    if (event.altKey && card && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      const bot = card.dataset.botId ? botById.get(card.dataset.botId) : undefined;
      if (bot && layoutLoaded) { event.preventDefault(); arrangeBot(bot, event.key === "ArrowUp" ? -1 : 1); }
      return;
    }
    const keys: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
    const dir = keys[event.key];
    if (dir && card) {
      event.preventDefault();
      const here = card.getBoundingClientRect();
      const cards = [...((viewport.current ?? outer.current)?.querySelectorAll<HTMLElement>("[data-org-card]") ?? [])].filter((node) => node !== card);
      let best: { node: HTMLElement; score: number } | null = null;
      for (const node of cards) {
        const box = node.getBoundingClientRect();
        const dx = box.left + box.width / 2 - (here.left + here.width / 2), dy = box.top + box.height / 2 - (here.top + here.height / 2);
        const along = dir.x * dx + dir.y * dy, across = Math.abs(dir.x * dy - dir.y * dx);
        if (along <= 4) continue;
        const score = along + across * 2.5;
        if (!best || score < best.score) best = { node, score };
      }
      if (best) {
        best.node.focus({ preventScroll: mobile ? false : true });
        if (mobile || !viewport.current) return;
        const box = best.node.getBoundingClientRect(), bounds = viewport.current.getBoundingClientRect();
        const dx = box.left < bounds.left + 16 ? bounds.left + 16 - box.left : box.right > bounds.right - 16 ? bounds.right - 16 - box.right : 0;
        const dy = box.top < bounds.top + TEAM_MAP_TOP_RESERVE + 8 ? bounds.top + TEAM_MAP_TOP_RESERVE + 8 - box.top : box.bottom > bounds.bottom - 16 ? bounds.bottom - 16 - box.bottom : 0;
        if (dx || dy) { touched.current = true; setView((previous) => ({ ...previous, x: previous.x + dx, y: previous.y + dy })); }
      }
      return;
    }
    if ((profile && mobile) || (target !== event.currentTarget && !card)) return;
    if (event.key === "+" || event.key === "=") { event.preventDefault(); zoom(1.2); }
    else if (event.key === "-") { event.preventDefault(); zoom(1 / 1.2); }
    else if (event.key === "0") { event.preventDefault(); fitButton(); }
    else if (dir && !card) { event.preventDefault(); touched.current = true; setView((previous) => ({ ...previous, x: previous.x - dir.x * 60, y: previous.y - dir.y * 60 })); }
  };

  return { startGesture, finish, moveGesture, onKeyDown };
}
