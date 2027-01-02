import { CornerLeftUp } from "lucide-react";
import { t } from "@/lib/i18n";
import { useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { approvalSurfaceKey, currentRequest, followRequest, useApprovalLocations, useApprovalSurface } from "@/lib/approval-visibility";
import { MAX_DROP, SURFACE_TEXT_GAP, surfaceDropClearOfText } from "@/lib/approval-surface-clearance";
import { pinnedWaitingFace } from "@/lib/waiting-card-face";
import { useStoreDispatch } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { usePiecePosition } from "../ui-customize/UiCustomizeMode";
import type { Bot } from "@/state/store";
import { groupWaitingCards } from "../../../shared/waiting-items";
import { fitsApprovalLine, InlineApproval } from "../InlineApproval";
import { WaitingCardFold } from "../WaitingCardFold";
import type { PinnedWaiting } from "./PinnedWaitingCard";

/** How far the opaque surface must grow below its content so a message it
 * meets does not continue past the bottom edge (#10344: the card is only as
 * tall as what it shows, so nothing grows above it). The transcript is not
 * moved. Zero-width boxes (the test DOM has no layout) stay put. */
function useSurfaceLift(active: boolean) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState(0);
  const [covers, setCovers] = useState(false);
  useLayoutEffect(() => {
    if (!active) {
      setDrop((current) => (current === 0 ? current : 0));
      setCovers(false);
      return;
    }
    const surface = surfaceRef.current;
    const body = bodyRef.current;
    if (!surface || !body) return;
    let frame = 0;
    let stopped = false;
    const apply = (nextDrop: number, nextCovers = false) => {
      if (stopped) return;
      setCovers(nextCovers);
      setDrop((current) => (current === nextDrop ? current : nextDrop));
    };
    const measure = () => {
      if (stopped) return;
      const box = surface.getBoundingClientRect();
      const content = body.getBoundingClientRect();
      if (box.width <= 0 || content.width <= 0 || content.height <= 0) return;
      const root: ParentNode = surface.closest("[data-approval-column]") ?? surface.ownerDocument;
      const boxOf = (node: HTMLElement) => {
        const rect = node.getBoundingClientRect();
        return { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left };
      };
      const texts = [...root.querySelectorAll<HTMLElement>("[data-chat-bubble]")]
        .filter((node) => !surface.contains(node))
        .map(boxOf);
      // The copy still in the thread is the same approval. A sliver of it
      // under the floating card is covered, and the paint stops at the field.
      const duplicates = [...root.querySelectorAll<HTMLElement>("[data-inline-approval]")]
        .filter((node) => !surface.contains(node))
        .map(boxOf);
      const field = surface.closest("[data-composer-dock]")?.querySelector<HTMLElement>("textarea, [contenteditable='true']");
      const fieldTop = field ? field.getBoundingClientRect().top : 0;
      // a request read whole in a low pane stands over the composer
      // (styles.css): it covers what it meets, and grows over nothing
      if (field && fieldTop <= content.bottom && surface.querySelector("[data-request-text]")) return apply(0, true);
      const dropLimit = fieldTop > content.bottom
        ? Math.max(0, Math.min(MAX_DROP, Math.floor(fieldTop - content.bottom - SURFACE_TEXT_GAP)))
        : MAX_DROP;
      const covered = { top: content.top, right: box.right, bottom: content.bottom, left: box.left };
      apply(surfaceDropClearOfText(covered, [...texts, ...duplicates], SURFACE_TEXT_GAP, dropLimit));
    };
    measure();
    const schedule = () => {
      if (stopped || frame) return;
      if (typeof requestAnimationFrame !== "function") {
        measure();
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    // the card's padding under its content moves it too, not only its content
    observer?.observe(surface, { box: "border-box" });
    observer?.observe(body);
    const column = surface.closest("[data-approval-column]");
    const mutations = typeof MutationObserver === "function" ? new MutationObserver(schedule) : null;
    mutations?.observe(column ?? surface, { subtree: true, childList: true });
    column?.addEventListener("scroll", schedule, true);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    const fonts = document.fonts;
    fonts?.addEventListener("loadingdone", schedule);
    void fonts?.ready.then(() => { if (!stopped) schedule(); });
    return () => {
      stopped = true;
      if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
      observer?.disconnect();
      mutations?.disconnect();
      column?.removeEventListener("scroll", schedule, true);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      fonts?.removeEventListener("loadingdone", schedule);
    };
  }, [active]);
  return { surfaceRef, bodyRef, drop: active ? drop : 0, covers: active && covers };
}

/** Bring the transcript's own card back on screen and give it the focus. */
function jumpTo(target: HTMLElement | undefined) {
  if (!target?.isConnected || target.closest('[inert], [aria-hidden="true"]')) return;
  (target.querySelector("[data-approval-buttons]") ?? target).scrollIntoView({ block: "center" });
  target.focus({ preventScroll: true });
}

function toggled(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

export function ApprovalReminder({ pinned, threadId, storeBots, nameFor, groupId, onCancelTurn }: {
  pinned: PinnedWaiting;
  threadId: string;
  storeBots: readonly Bot[];
  nameFor: (item: PinnedWaiting["approvalItems"][number]) => string;
  groupId?: string;
  onCancelTurn: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set());
  // by message: a line opened into its card stays open when its request gets a new id
  const [openLines, setOpenLines] = useState<ReadonlySet<string>>(() => new Set());
  // Grok Bot (#9889): the floating copy is one line under the person's own
  // placement. Hidden from Customize, the line gives its place back to the
  // whole card: hiding never takes away the way to answer (M-20261220-058).
  const place = usePiecePosition("approvalLine");
  const compact = useInterfaceLayout().floatingApproval === "line" && place !== "hidden";
  useLayoutEffect(() => {
    for (const item of pinned.approvalItems) followRequest(item.pending.message, item.pending.threadId ?? item.item.threadId);
  }, [pinned.approvalItems]);
  const items = new Map<string, typeof pinned.approvalItems[number]>();
  for (const item of pinned.approvalItems) {
    const key = approvalSurfaceKey(item.pending.message, item.pending.threadId ?? item.item.threadId);
    if (currentRequest(key, item.pending.message)) items.set(key, item);
  }
  useApprovalSurface(ref, [...items.keys()], true);
  const { locations, destinations, jumps } = useApprovalLocations();
  const dispatch = useStoreDispatch();
  const source = ref.current;
  const fallback = source ? [...items].filter(([key]) => {
    const location = locations.get(key);
    return location?.fallback && location.element === source;
  }) : [];
  const destination = source && destinations.get(source);
  // One surface when this copy floats over the transcript: the rescue, or
  // the strip above the dock. A sheet that took the copy keeps the pill.
  // The chip exists only when there is a card to jump to.
  const oneSurface = Boolean(source && fallback.length > 0 && (!destination || destination.floating));
  const lines = compact && !fallback.some(([, item]) => openLines.has(item.pending.message.id) || !fitsApprovalLine(item.pending));
  // a line is as tall as what it says: it never grows down to the field
  const { surfaceRef, bodyRef, drop, covers } = useSurfaceLift(oneSurface && !lines);
  const target = fallback.map(([key]) => jumps.get(key)).find(Boolean);
  const stop = (event: ReactMouseEvent) => event.stopPropagation();
  const jump = () => jumpTo(target);
  const reminder = !target ? null : oneSurface ? (
    <button type="button" data-approval-reminder="" onClick={jump}
      className="flex min-h-8 w-full shrink-0 items-center gap-1.5 border-b border-hairline px-3.5 py-1.5 text-start text-[12px] text-ink-secondary hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset">
      <CornerLeftUp size={13} aria-hidden="true" />
      {t("approval.card.reviewPending")}
    </button>
  ) : (
    <button type="button" data-approval-reminder="" onClick={jump} className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-composer px-3 text-[12px] text-ink-secondary ring-1 ring-composer-ring hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
      <CornerLeftUp size={13} aria-hidden="true" />
      {t("approval.card.reviewPending")}
    </button>
  );
  // No transition on the card or its band: reduced motion gives every element
  // a short one, and a measure taken during it would move the card back.
  const cards = (source && fallback.length > 0) ? (
    <div
      ref={surfaceRef}
      data-approval-fallback=""
      data-approval-covers-composer={covers ? "" : undefined}
      data-approval-line={lines ? "" : undefined}
      data-approval-scroller={oneSurface ? undefined : ""}
      className={oneSurface
        ? cn("pointer-events-auto mb-2 flex min-h-0 min-w-0 flex-col overflow-hidden transition-none rounded-3xl menu-edge approval-float-fill",
          // no wider than a message bubble
          lines ? "w-fit max-w-[min(80%,560px,calc(100%-82px))] max-md:max-w-full" : "w-full max-w-full",
          lines && (place === "end" ? "ms-auto self-end" : "me-auto self-start"))
        : "pointer-events-auto mb-2 flex max-h-[min(55dvh,32rem)] has-[[data-confined-message]]:max-h-[min(65dvh,36rem)] flex-col items-start gap-2 overflow-auto overscroll-contain p-1"}
      style={oneSurface && drop > 0 ? {
        // the card keeps its bottom margin (mb-2), so its content does not
        // hop when the paint extends and the band's measure stays true
        marginBottom: drop > 0 ? `calc(0.5rem - ${drop}px)` : undefined,
        paddingBottom: drop > 0 ? drop : undefined,
      } : undefined}
      onClick={stop}
    >
      <div ref={bodyRef} className={oneSurface ? "flex min-h-0 w-full min-w-0 flex-col" : "contents"} data-approval-surface-body={oneSurface ? "" : undefined}>
        {!covers && !lines && reminder}
        <div data-approval-scroller={oneSurface ? "" : undefined} className={oneSurface ? "flex max-h-[min(55dvh,32rem)] has-[[data-confined-message]]:max-h-[min(65dvh,36rem)] min-h-0 w-full min-w-0 flex-col gap-2 overflow-auto overscroll-contain p-1.5 has-[[data-request-text]]:max-h-[min(max(55dvh,24rem),32rem)]" : "contents"}>
          {groupWaitingCards(fallback.map(([, item]) => item), pinnedWaitingFace).map((group) => {
            const draw = (item: typeof group.visible) => {
              const key = approvalSurfaceKey(item.pending.message, item.pending.threadId ?? item.item.threadId);
              const { pending } = item;
              const open = openLines.has(pending.message.id);
              const folds = compact && oneSurface && fitsApprovalLine(pending);
              const botId = pending.message.from?.botId ?? item.item.botId;
              const bot = storeBots.find((candidate) => candidate.id === botId);
              const askedIn = pending.threadId ?? item.item.threadId;
              const cancel = askedIn === threadId ? onCancelTurn : () => {
                if (groupId) dispatch({ type: "interruptGroup", groupId, threadId: askedIn });
                else if (botId && pending.parallelTitle !== undefined) dispatch({ type: "stopParallelTask", botId, threadId: askedIn });
                else if (botId) dispatch({ type: "interrupt", botId, threadId: askedIn });
              };
              return (
                <InlineApproval key={item.key} pending={pending} threadId={askedIn} bot={bot} askerName={nameFor(item)}
                  fallback={{ cancel, source }} embedded={oneSurface}
                  line={folds && !open ? { onJump: () => jumpTo(jumps.get(key)) } : undefined}
                  fold={folds ? { open, onToggle: () => setOpenLines((was) => toggled(was, pending.message.id)) } : undefined} />
              );
            };
            const head = group.visible.key;
            const expanded = openGroups.has(head);
            return (
              <div key={head} data-waiting-group={head}>
                {draw(group.visible)}
                <WaitingCardFold count={group.folded.length} open={expanded} onToggle={() => setOpenGroups((was) => toggled(was, head))}>
                  {group.folded.map((item) => <div key={item.key} data-waiting-folded="">{draw(item)}</div>)}
                </WaitingCardFold>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  ) : null;
  return (
    <div ref={ref} className="contents">
      {destination && cards ? createPortal(destination.floating
        ? <div data-approval-rescue="" className="pointer-events-none absolute inset-x-4 bottom-4 z-[49]">{cards}</div>
        : cards, destination.node) : cards}
    </div>
  );
}
