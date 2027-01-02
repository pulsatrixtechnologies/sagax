import { useCallback, useLayoutEffect, useSyncExternalStore, type RefObject } from "react";
import { BOTTOM_FOLLOW_THRESHOLD } from "@/lib/bottom-follow";
import { composerFloor } from "@/lib/composer-floor";
import type { Message } from "@/state/store";

const blocked = '[inert], [aria-hidden="true"], [hidden]';
const column = "[data-approval-column]";
const layer = "[data-approval-layer]";
const rescue = "[data-approval-rescue]";
const strip = "[data-composer-waiting-overlay]";
const pane = "[data-transcript-viewport]";
const entryControl = 'textarea, [contenteditable="true"], [data-exchange-close-chat]';
// A confirm dialog on top of the chat blocks every click until it is answered
// or cancelled; what sits behind it keeps its shape instead of withdrawing
// (#8497: the approval card's buttons changed while the dialog was open).
const modalOverlay = "[data-modal-overlay]";
// The phone's list of conversations, and the shade beside it, pass over the
// whole chat: the copy over the composer would be under them too. Left there
// by the tap that opens a conversation, they sent its card to that copy for a
// moment, and a pane carried to its new end in that moment never gave it back
// (#10796).
const drawer = '[data-sidebar-layout="drawer"], [data-drawer-scrim]';
/** The detail sheet still answers through its row. Probe behind it so
 * opening it never transfers a waiting approval to the floating reminder. */
function approvalMenu(candidate: Element) {
  const list = candidate.closest('[role="listbox"]');
  return list?.id && Array.from(candidate.ownerDocument.querySelectorAll("[data-email-sender] [aria-controls]"))
    .some(button => button.getAttribute("aria-controls") === list.id);
}

const passesOver = (candidate: Element) => Boolean(approvalMenu(candidate) || candidate.closest("[data-approval-sheet]") || candidate.closest(rescue) || candidate.closest(modalOverlay) || candidate.closest(drawer));

// The overlay mounts and unmounts while the chat stays mounted, so its
// presence is watched on its own: the cards behind it are painted but must
// not take an answer while it is open, and answer again the moment it closes.
let overlayCovered = false;
const overlayListeners = new Set<() => void>();
let overlayObserver: MutationObserver | undefined;

function sampleOverlayCovered() {
  const covered = typeof document !== "undefined" && Boolean(document.querySelector(modalOverlay));
  if (covered === overlayCovered) return;
  overlayCovered = covered;
  for (const listener of overlayListeners) listener();
}

/** True while a [data-modal-overlay] (a confirm dialog) covers the page:
 * painted cards behind it stay out of reach until the dialog closes. */
export function useModalOverlayCovered() {
  const subscribeOverlay = useCallback((listener: () => void) => {
    overlayListeners.add(listener);
    overlayObserver ??= new MutationObserver(sampleOverlayCovered);
    overlayObserver.observe(document.documentElement, { subtree: true, childList: true });
    sampleOverlayCovered();
    return () => {
      overlayListeners.delete(listener);
      if (!overlayListeners.size) {
        overlayObserver?.disconnect();
        overlayObserver = undefined;
      }
    };
  }, []);
  return useSyncExternalStore(subscribeOverlay, () => overlayCovered, () => false);
}

type Source = { element: HTMLElement; ids: readonly string[]; fallback: boolean };
type Destination = { node: HTMLElement; floating?: boolean };
type Location = { element: HTMLElement; fallback: boolean };
const sources = new Map<HTMLElement, Source>();
const layers = new Map<HTMLElement, number>();
let answered = new Set<string>();
const reserved = new Set<string>();
const listeners = new Set<() => void>();
let frame: number | undefined;
let stopWatching: (() => void) | undefined;
let resizeObserver: ResizeObserver | undefined;
const motion = new Set<Animation>();
let snapshot = {
  locations: new Map<string, Location>(),
  destinations: new Map<HTMLElement, Destination>(),
  jumps: new Map<string, HTMLElement>(),
  answered,
  expandedMessages: new Set<string>(),
  modal: false,
  staticMarkup: false,
};
const serverSnapshot = { ...snapshot, staticMarkup: true };

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function live(element: HTMLElement) {
  return element.isConnected && !element.closest(blocked);
}

/** `aside` reads past the strip the composer floats over the thread. */
function hit(element: HTMLElement, aside = false) {
  const { left, top, width, height } = element.getBoundingClientRect();
  if (width <= 0 || height <= 0) return null;
  const document = element.ownerDocument;
  const x = left + width / 2;
  const y = top + height / 2;
  if (element.closest(rescue)) return document.elementFromPoint?.(x, y) ?? null;
  // The confirm dialog's own layer is skipped: it covers the viewport by
  // design and says nothing about what is behind it (#8497). The strip is
  // skipped where this control is clear of it.
  const yields = aside || Boolean(element.closest(pane) && clearOfStrip(element));
  return document.elementsFromPoint?.(x, y).find((candidate) =>
    !passesOver(candidate) && !(yields && candidate.closest(strip)),
  ) ?? null;
}

/** The reader rests: the pane has not been scrolled, or the end of the log is
 * flush with the pane. The room kept after the log is not a rest. */
function readerRests(viewport: HTMLElement) {
  const log = viewport.querySelector<HTMLElement>('[role="log"]');
  if (!log) return false;
  const slack = viewport.getBoundingClientRect().bottom - log.getBoundingClientRect().bottom;
  if (slack < -BOTTOM_FOLLOW_THRESHOLD) return false;
  if (slack <= BOTTOM_FOLLOW_THRESHOLD) return true;
  return viewport.scrollTop <= BOTTOM_FOLLOW_THRESHOLD;
}

/** The strip height each pane has already made room for. */
const clearedStrips = new WeakMap<HTMLElement, number>();

/** The pane moved, or had nothing to move, for the strip at this height. A
 * card still under the strip goes to the strip from here on. */
export function stripCleared(overlay: HTMLElement, height: number) {
  clearedStrips.set(overlay, height);
  if (stopWatching) requestSample();
}

/** Whether a card under the strip stays answered in the thread all the same.
 * Only for a reader at rest, and only in two cases (#8393):
 * - the strip just grew over a card answered in the thread, and the pane is
 *   about to move that card clear of it;
 * - the strip holds nothing but cards that are free without it, so it leaves
 *   as soon as they are handed back.
 * A reader can scroll back to a rest, where nothing moves. Any other card
 * under the strip is then the strip's to hold: it is never held nowhere. */
function stripYields(element: HTMLElement, id: string) {
  const viewport = element.closest<HTMLElement>(pane);
  const scope = element.closest(column);
  const overlay = scope?.querySelector<HTMLElement>(strip);
  if (!viewport || !scope || !overlay || !readerRests(viewport)) return false;
  const cleared = clearedStrips.get(overlay);
  const growing = cleared !== undefined && Math.ceil(overlay.getBoundingClientRect().height) > cleared;
  if (growing && snapshot.locations.get(id)?.element === element) return true;
  // a pinned question is a section of its own: the strip stays for it
  if (Array.from(overlay.children).some((child) => child.tagName === "SECTION")) return false;
  const held = [...snapshot.locations].filter(([, location]) => location.fallback && location.element.closest(column) === scope);
  return held.length > 0 && held.every(([key]) => [...sources.values()].some((source) =>
    !source.fallback && source.ids.includes(key) && source.element.closest(column) === scope && live(source.element) && onScreen(source.element, true)));
}

/** This control sits above the strip, so the strip is not over it. */
function clearOfStrip(element: HTMLElement) {
  const overlay = element.closest(column)?.querySelector<HTMLElement>(strip);
  if (!overlay) return false;
  const box = overlay.getBoundingClientRect();
  if (box.height <= 0) return false;
  return element.getBoundingClientRect().bottom <= box.top + BOTTOM_FOLLOW_THRESHOLD;
}

/** The end of the log is on screen or above the pane: the reader is at that
 * end, or anywhere in the room kept after the log for the strip. The nudge
 * that keeps a card clear of the strip reads this. Read from the layout, never
 * from the follow flag: a clamp can switch that flag off while the reader has
 * not moved. The probe does not use this wider reading: see `stripYields`. */
export function restsAtEnd(viewport: HTMLElement) {
  const log = viewport.querySelector<HTMLElement>('[role="log"]');
  return Boolean(log && log.getBoundingClientRect().bottom <= viewport.getBoundingClientRect().bottom + BOTTOM_FOLLOW_THRESHOLD);
}

/** A request read before it is confirmed, in a pane that leaves it two or
 * three lines: the copy over the composer takes the pane instead, and the
 * keyboard with it. The box's height is the pane's, whichever copy has the
 * card, so this never turns back. */
function requestTooLow(element: HTMLElement) {
  const request = element.querySelector<HTMLElement>("[data-request-text]");
  return Boolean(request && request.clientHeight < 80 && request.scrollHeight > request.clientHeight);
}

/** Probe the real controls at their laid-out positions. The inactive set
 * keeps its geometry, but stays invisible and inert outside this sync read. */
function onScreen(element: HTMLElement, aside = false) {
  const group = element.querySelector<HTMLElement>("[data-approval-buttons]");
  if (!group) return false;
  const buttons = group.querySelectorAll<HTMLElement>(
    'button:not(:disabled):not([data-x-draft] button), [data-x-discard]:not(:disabled), [data-x-post-button]:not(:disabled)',
  );
  if (!buttons.length) return false;
  if (requestTooLow(element)) return false;
  // The dock paints over the thread even where it lets pointer events
  // through. A hit at the centre alone can miss a covered answer (#10936).
  const floor = composerFloor(element) ?? Infinity;
  const inert = group.hasAttribute("inert");
  const changing = group.querySelector<HTMLElement>("[data-email-answers][inert]");
  if (changing) changing.removeAttribute("inert");
  if (inert) group.removeAttribute("inert");
  try {
    return Array.from(buttons).every((button) => button.getBoundingClientRect().bottom <= floor && button.contains(hit(button, aside)));
  } finally {
    if (inert) group.setAttribute("inert", "");
    if (changing) changing.setAttribute("inert", "");
  }
}

/** The strip's room lets the pane sit lower than the end of the log. When the
 * strip leaves, the pane falls back by what it uses of that room, and the card
 * with it. A card the strip holds is handed back only when nothing covers the
 * place it falls to; handed back on its raised place alone, a notice over the
 * card made the strip come and go on every frame (#8393). */
function freeWithoutStrip(element: HTMLElement) {
  const viewport = element.closest<HTMLElement>(pane);
  const overlay = element.closest(column)?.querySelector<HTMLElement>(strip);
  if (!viewport || !overlay) return true;
  const below = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
  const fall = overlay.getBoundingClientRect().height - Math.max(0, below);
  if (fall <= 0) return true;
  const floor = composerFloor(element) ?? Infinity;
  return Array.from(element.querySelectorAll<HTMLElement>("[data-approval-buttons] button:not(:disabled)")).every((button) => {
    const { left, top, bottom, width, height } = button.getBoundingClientRect();
    if (bottom + fall > floor) return false;
    const over = button.ownerDocument.elementsFromPoint?.(left + width / 2, top + height / 2 + fall)
      .find((candidate) => !passesOver(candidate) && !candidate.closest(strip));
    return !over || viewport.contains(over);
  });
}

/** The pane was carried into the room the strip took (a row settled while it
 * followed its end), and the card with it, above the window. Without the strip
 * the pane falls back, and the card stands where the reader left it: it is
 * handed back when every answer is free there, and the strip holds nothing
 * else that would keep that room (#10796). */
function returnsWithoutStrip(element: HTMLElement) {
  const viewport = element.closest<HTMLElement>(pane);
  const scope = element.closest(column);
  const overlay = scope?.querySelector<HTMLElement>(strip);
  if (!viewport || !scope || !overlay || !restsAtEnd(viewport)) return false;
  if (Array.from(overlay.children).some((child) => child.tagName === "SECTION")) return false;
  const held = [...snapshot.locations].filter(([, location]) => location.fallback && location.element.closest(column) === scope);
  if (!held.every(([key]) => [...sources.values()].some((source) => !source.fallback && source.element === element && source.ids.includes(key)))) return false;
  const view = viewport.getBoundingClientRect();
  // read from the end of the log: the room outlives the strip by a frame
  const log = viewport.querySelector('[role="log"]')!.getBoundingClientRect();
  const fall = Math.min(viewport.scrollTop, view.bottom - log.bottom);
  const buttons = Array.from(element.querySelectorAll<HTMLElement>("[data-approval-buttons] button:not(:disabled)"));
  if (fall <= BOTTOM_FOLLOW_THRESHOLD || !buttons.length || buttons[0]!.getBoundingClientRect().top >= view.top) return false;
  const floor = Math.min(view.bottom, composerFloor(element) ?? Infinity);
  return buttons.every((button) => {
    const { left, top, bottom, width, height } = button.getBoundingClientRect();
    if (top + fall < view.top || bottom + fall > floor) return false;
    const over = button.ownerDocument.elementsFromPoint?.(left + width / 2, top + height / 2 + fall)
      .find((candidate) => !passesOver(candidate) && !candidate.closest(strip));
    return !over || viewport.contains(over);
  });
}

/** The keyboard is on one of the card's controls and some of the card is in
 * the pane: hiding it would drop the focus on the page (#10796). An open
 * message can push the answers out of the pane, and each Tab brings its own
 * control into view. The card itself takes the focus only when the reminder
 * jumps to it: that says nothing of where the reader goes next. */
function holdsFocus(element: HTMLElement) {
  const focused = element.ownerDocument.activeElement;
  if (!focused || focused === element || !element.contains(focused)) return false;
  const box = element.getBoundingClientRect();
  const view = element.closest(pane)?.getBoundingClientRect();
  const dock = element.closest(column)?.querySelector("[data-composer-dock]")?.getBoundingClientRect();
  const bottom = Math.min(window.innerHeight, view?.bottom ?? Infinity, dock?.height ? dock.top : Infinity);
  if (box.bottom <= Math.max(0, view?.top ?? 0) || box.top >= bottom) return false;
  // a panel over the card is not the composer the control may have slid under
  const over = hit(focused as HTMLElement);
  return !over || element.contains(over) || Boolean(over.closest("[data-composer-dock]") || element.closest(pane)?.contains(over));
}

/** Whether the thread's own card takes the answer. */
function answersInThread(element: HTMLElement, id: string) {
  if (element.querySelector('[data-approval-detail][aria-expanded="true"]')) return true;
  // the press that opened the request left the keyboard on the card
  if (!requestTooLow(element) && holdsFocus(element)) return true;
  if (returnsWithoutStrip(element)) return true;
  if (!onScreen(element) && !(stripYields(element, id) && onScreen(element, true))) return false;
  return !snapshot.locations.get(id)?.fallback || freeWithoutStrip(element);
}

function frontLayers() {
  const front = new Map<Element, { node: HTMLElement; rank: number }>();
  for (const [node, rank] of layers) {
    const scope = node.closest(column);
    if (!scope || !live(node)) continue;
    const current = front.get(scope);
    if (!current || rank > current.rank || (rank === current.rank && current.node.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) {
      front.set(scope, { node, rank });
    }
  }
  return front;
}

function sameEntries<K, V>(before: Map<K, V>, after: Map<K, V>, equal: (a: V, b: V) => boolean) {
  return before.size === after.size && [...after].every(([key, value]) => {
    const old = before.get(key);
    return old !== undefined && equal(old, value);
  });
}

function publish({ deferFallback = false } = {}) {
  const locations = new Map<string, Location>();
  const destinations = new Map<HTMLElement, Destination>();
  const jumps = new Map<string, HTMLElement>();
  const front = frontLayers();
  const modal = [...layers].some(([node, rank]) => rank === Infinity && live(node));
  const choices = new Map<string, { source: Source; surface: Element | null; native: boolean }>();
  for (const source of sources.values()) {
    if (modal || !source.fallback) continue;
    const { element } = source;
    const scope = element.closest<HTMLElement>(column);
    const sheet = scope && front.get(scope)?.node;
    const surface = sheet ? sheet.closest(layer) ?? sheet.parentElement : scope;
    const native = !sheet || Boolean(surface?.contains(element));
    if (native && !live(element)) continue;
    if (scope) {
      const dock = sheet ? surface : element.closest("[data-composer-dock]") ?? element.parentElement;
      const anchor = dock?.querySelector<HTMLElement>(entryControl);
      const cover = anchor && hit(anchor);
      if (dock && cover && !dock.contains(cover) && scope.contains(cover)) {
        destinations.set(element, { node: scope, floating: true });
      } else if (sheet && !native) {
        destinations.set(element, { node: sheet });
      }
    }
    for (const id of source.ids) {
      if (!choices.has(id) || (native && !choices.get(id)?.native)) choices.set(id, { source, surface, native });
    }
  }
  for (const [id, { source }] of choices) {
    if (!answered.has(id) && (!deferFallback || snapshot.locations.get(id)?.element === source.element)) locations.set(id, source);
  }
  for (const source of sources.values()) {
    const { element } = source;
    if (modal || source.fallback || !live(element)) continue;
    const scope = element.closest(column);
    const sheet = scope && front.get(scope)?.node;
    const surface = sheet ? sheet.closest(layer) ?? sheet.parentElement : scope;
    if (sheet && !surface?.contains(element)) continue;
    for (const id of source.ids) {
      if (answered.has(id) || locations.get(id)?.fallback === false) continue;
      const choice = choices.get(id);
      if (!choice || (choice.surface === surface && answersInThread(element, id))) {
        locations.set(id, source);
        jumps.delete(id);
      } else if (choice.surface === surface && !destinations.get(choice.source.element)?.floating) {
        jumps.set(id, element);
      }
    }
  }
  if (sameEntries(snapshot.locations, locations, (a, b) => a.element === b.element && a.fallback === b.fallback)
    && sameEntries(snapshot.destinations, destinations, (a, b) => a.node === b.node && a.floating === b.floating)
    && sameEntries(snapshot.jumps, jumps, (a, b) => a === b) && snapshot.modal === modal
    && snapshot.answered === answered) return;
  snapshot = { ...snapshot, locations, destinations, jumps, answered, modal, staticMarkup: false };
  for (const listener of listeners) listener();
}

function requestSample() {
  if (frame === undefined) frame = requestAnimationFrame(() => {
    frame = undefined;
    publish();
    for (const animation of motion) {
      if (animation.playState !== "running") motion.delete(animation);
    }
    if (motion.size && stopWatching) requestSample();
  });
}

// An approval can move with its scroller, a portal, a resize, or an
// animating overlay. Coalesce those changes and leave a static chat idle.
function watchLayout() {
  const listener = () => requestSample();
  const events = ["focusout", "scroll", "resize", "load", "transitionend", "transitioncancel", "animationend", "animationcancel"];
  for (const event of events) window.addEventListener(event, listener, true);
  const moving = (event: Event) => {
    if (!(event.target instanceof Element)) return;
    for (const animation of event.target.getAnimations()) {
      const effect = animation.effect;
      if (!(effect instanceof KeyframeEffect) || !Number.isFinite(effect.getComputedTiming().endTime)) continue;
      if (effect.getKeyframes().some((keyframe) => Object.keys(keyframe).some((property) =>
        /^(transform|translate|rotate|scale|width|height|minWidth|maxWidth|minHeight|maxHeight|inset|top|left|right|bottom|margin|padding|grid|clip|visibility|zIndex)/.test(property)))) {
        motion.add(animation);
      }
    }
    requestSample();
  };
  window.addEventListener("transitionstart", moving, true);
  window.addEventListener("animationstart", moving, true);
  const mutations = new MutationObserver((entries) => {
    if (entries.some(({ target, attributeName }) =>
      attributeName !== "inert" || !(target as Element).matches("[data-approval-buttons], [data-email-answers]"))) requestSample();
  });
  mutations.observe(document.documentElement, {
    subtree: true, childList: true, characterData: true,
    attributeFilter: ["class", "style", "inert", "aria-hidden", "hidden", "open"],
  });
  resizeObserver = new ResizeObserver(listener);
  document.fonts?.addEventListener("loadingdone", listener);
  return () => {
    for (const event of events) window.removeEventListener(event, listener, true);
    window.removeEventListener("transitionstart", moving, true);
    window.removeEventListener("animationstart", moving, true);
    motion.clear();
    mutations.disconnect();
    resizeObserver?.disconnect();
    resizeObserver = undefined;
    document.fonts?.removeEventListener("loadingdone", listener);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  };
}

function update() {
  const pending = [...sources.values()].some(({ ids }) => ids.some((id) => !answered.has(id)));
  if (pending) {
    stopWatching ??= watchLayout();
    resizeObserver?.disconnect();
    for (const { element } of sources.values()) {
      resizeObserver?.observe(element);
      const scope = element.closest(column) ?? element.parentElement;
      if (scope) resizeObserver?.observe(scope);
    }
    requestSample();
  } else {
    stopWatching?.();
    stopWatching = undefined;
  }
  // Let the transcript finish its first scroll and layout before adding a
  // reminder. Existing surfaces still withdraw synchronously when covered.
  publish({ deferFallback: pending });
}

/** A covering layer registers the slot where the underlying chat's cards go.
 * Higher ranks follow the column's stacking order. Settings blocks the column. */
export function useApprovalLayer(rank: number) {
  return useCallback((element: HTMLElement | null) => {
    if (!element) return;
    layers.set(element, rank);
    update();
    return () => { layers.delete(element); update(); };
  }, [rank]);
}

export function useApprovalLocations() {
  return useSyncExternalStore(subscribe, () => snapshot, () => serverSnapshot);
}

export function approvalSurfaceKey(message: Message, threadId: string) {
  const origin = message.card?.approvalOrigin;
  // A change of sender gives an email a new request id under the same
  // message. Its card stays the same one, or it would come back scrolled to
  // the top, with another request's answers under the pointer.
  const request = origin?.requestId ?? (message.card?.emailSendRequest ? "" : message.card?.requestId);
  return JSON.stringify([origin?.threadId ?? threadId, request, origin?.messageId ?? message.id]);
}

// The transcript and reminder draw the same request, even when one of
// them unmounts. Forget the fold when the last surface leaves.
export function setMessageExpanded(id: string, open: boolean) {
  if (snapshot.expandedMessages.has(id) === open) return;
  const expandedMessages = new Set(snapshot.expandedMessages);
  if (open) expandedMessages.add(id);
  else expandedMessages.delete(id);
  snapshot = { ...snapshot, expandedMessages };
  for (const listener of listeners) listener();
}

// Rule saves can start before the response request. Hold the decision
// across surface changes while the rule is being written.
export function reserveApproval(id: string, source?: HTMLElement) {
  publish();
  // A confirm dialog asks first: its painted buttons take no answer (#8497).
  if (snapshot.modal || overlayCovered || answered.has(id) || reserved.has(id) || snapshot.locations.get(id)?.element !== source) return false;
  reserved.add(id);
  return true;
}

export function settleApproval(id: string) {
  reserved.delete(id);
  answered = new Set(answered).add(id);
  update();
}

export function reopenApproval(id: string) {
  reserved.delete(id);
  if (!answered.has(id)) return;
  answered = new Set(answered);
  answered.delete(id);
  update();
}

/** The request ids an email's card has stood for, by card. */
type RequestOrder = { senderRevision: number; at: number; created: number };
const requests = new Map<string, RequestOrder & { current: string; seen: Set<string> }>();

function orderOf(message: Message): RequestOrder {
  const request = message.card?.emailSendRequest;
  return { senderRevision: request?.senderRevision ?? 0, at: request?.at ?? 0, created: message.at };
}

function follows(next: RequestOrder, previous: RequestOrder) {
  // A server downgrade can leave this page following a revision the
  // older writer cannot increment. Only a strictly later legacy request
  // may cross that boundary. The original request predates the message
  // itself, even if the clock went back before the first revision.
  if (!next.senderRevision && previous.senderRevision) return next.at > Math.max(previous.at, next.created);
  return next.senderRevision > previous.senderRevision ||
    (next.senderRevision === 0 && previous.senderRevision === 0 && next.at >= previous.at);
}

/** Check again in deferred rule and error callbacks, after a sender change. */
export function currentRequest(id: string, message: Message) {
  const latest = requests.get(id);
  const card = message.card;
  if (!latest || !card?.requestId || latest.current === card.requestId) return true;
  // The new sender renders before its layout effect registers it. Keep
  // the floating surface mounted for that frame so it retains its scroll.
  return !latest.seen.has(card.requestId) && follows(orderOf(message), latest);
}

/** An answer given on an id that a change of sender replaced counted for
 * nothing: the same card takes answers again once its new request is here. An
 * id it already stood for (a list that is late) changes nothing. */
export function followRequest(message: Message, threadId: string) {
  const card = message.card;
  // Every other card has its request id in its key; a relayed one is drawn
  // under two ids for one request.
  if (!card?.emailSendRequest || !card.requestId || card.approvalOrigin) return;
  const id = approvalSurfaceKey(message, threadId);
  const known = requests.get(id);
  const order = orderOf(message);
  if (known?.seen.has(card.requestId)) return;
  const seen = known?.seen ?? new Set<string>();
  seen.add(card.requestId);
  if (!known || follows(order, known)) {
    requests.set(id, { current: card.requestId, ...order, seen });
    if (known) reopenApproval(id);
  }
  if (!known) return;
  // Even an unanswered request can have a stale copy on another surface.
  snapshot = { ...snapshot };
  for (const listener of listeners) listener();
}

function replaceSource(element: HTMLElement, source?: Source) {
  const previous = sources.get(element);
  if (source) sources.set(element, source);
  else sources.delete(element);
  for (const id of previous?.ids ?? []) {
    if (snapshot.expandedMessages.has(id) && ![...sources.values()].some((current) => current.ids.includes(id))) setMessageExpanded(id, false);
  }
  update();
}

export function useApprovalSurface(ref: RefObject<HTMLElement | null>, ids: readonly string[], fallback: boolean) {
  const idKey = ids.join("\u0000");
  const active = Boolean(idKey);
  // Only withdraw the surface when it leaves. Publishing an empty list
  // between two sets of requests unmounts the scroller for one frame.
  useLayoutEffect(() => {
    const element = ref.current;
    if (active && element) return () => replaceSource(element);
  }, [ref, active]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (idKey && element) replaceSource(element, { element, ids: idKey.split("\u0000"), fallback });
  }, [ref, idKey, fallback]);
}
