/**
 * A card grows into its window and shrinks back to the card (D-20261210-041).
 * The browser's View Transitions API moves the surface, and the title and the
 * image keep one picture through the motion. No second duration or curve: the
 * open uses the enter token and the emphasized curve, the close uses the ui
 * token and the exit curve (src/styles.css, src/lib/motion.ts). A record
 * window is the shared 200 ms open and 120 ms close (D-20261210-044).
 *
 * Reduced motion (the system setting or :root[data-reduced-motion]) does not
 * morph. A short fade plays instead, the same 120ms step as
 * `--transition-duration-fade`. That fade is read here as `REDUCED_FADE_MS`
 * because the fade token stays off the collapsing scale on purpose.
 *
 * A window of the operating system (a page or a record beside the app) fades
 * in its own document. The morph is only an in-app open. Menus, settings and
 * confirmation boxes never call this.
 */
import { flushSync } from "react-dom";
import { prefersReducedMotion } from "./motion";
import { REDUCED_FADE_MS, scheduleMotionExit } from "../components/MenuMotion";

export type MorphKind = "page-card" | "record" | "pinned-page" | "library" | "bot";
export type MorphResult = "morph" | "fade" | "plain";

export interface MorphParts {
  surface: HTMLElement | null;
  title: HTMLElement | null;
  image: HTMLElement | null;
}

interface Session {
  id: string;
  kind: MorphKind;
  source: MorphParts;
  opener: HTMLElement | null;
  restoreFocus: boolean;
  returnFocus?: () => HTMLElement | null;
}

export interface MorphPlay {
  id: string;
  source: MorphParts;
  destination: () => MorphParts;
  /** A replaced page can only supply its card after the close commits. */
  sourceAfterClose?: () => MorphParts;
  /** Return false when this close no longer owns the surface, so the fade is dropped. */
  update: () => boolean | void;
  inApp: boolean;
  restoreFocus?: boolean;
  opener?: HTMLElement | null;
  returnFocus?: () => HTMLElement | null;
}

const sessions = new Map<string, Session>();
let morphToken = 0;

const NAME = "view-transition-name";
const CLASS = "view-transition-class";
const tagOwners = new WeakMap<HTMLElement, number>();

function empty(): MorphParts {
  return { surface: null, title: null, image: null };
}

/** Page card, pinned chip and library row share one id: they open one panel. */
export function morphItemId(kind: MorphKind, key: string): string {
  if (kind === "page-card" || kind === "pinned-page" || kind === "library") return `page:${key}`;
  if (kind === "record") return `record:${key}`;
  return `bot:${key}`;
}

export function pageMorphId(pageId: string): string {
  return morphItemId("page-card", pageId);
}

function safeIdent(id: string): string {
  const clean = id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  return clean || "item";
}

function transitionName(part: string, id: string): string {
  return `morph-${part}-${safeIdent(id)}`;
}

function dedupe(surface: HTMLElement | null, title: HTMLElement | null, image: HTMLElement | null): MorphParts {
  const same = (el: HTMLElement | null, other: HTMLElement | null) => !el || el === other;
  return {
    surface,
    title: same(title, surface) ? null : title,
    image: same(image, surface) || same(image, title) ? null : image,
  };
}

function rows(parts: MorphParts, id: string): Array<[HTMLElement, string, string]> {
  const out: Array<[HTMLElement, string, string]> = [];
  const seen = new Set<HTMLElement>();
  const add = (el: HTMLElement | null, part: string, cls: string) => {
    if (!el || seen.has(el)) return;
    seen.add(el);
    out.push([el, transitionName(part, id), cls]);
  };
  add(parts.surface, "surface", "morph-surface");
  add(parts.title, "title", "morph-title");
  add(parts.image, "image", "morph-image");
  return out;
}

function tag(parts: MorphParts, id: string, token: number): void {
  for (const [el, name, cls] of rows(parts, id)) {
    tagOwners.set(el, token);
    el.style.setProperty(NAME, name);
    el.style.setProperty(CLASS, cls);
  }
}

function tagResting(parts: MorphParts, id: string, token: number): void {
  for (const [el, name] of rows({ ...parts, surface: null }, id)) {
    if (!el.isConnected) continue;
    tagOwners.set(el, token);
    el.style.setProperty(NAME, `${name}-resting`);
    el.style.setProperty(CLASS, "morph-resting");
  }
}

function untag(parts: MorphParts, token: number): void {
  for (const el of [parts.surface, parts.title, parts.image]) {
    if (!el || tagOwners.get(el) !== token) continue;
    tagOwners.delete(el);
    el.style.removeProperty(NAME);
    el.style.removeProperty(CLASS);
  }
}

function onScreen(el: HTMLElement | null): boolean {
  if (!el?.isConnected) return false;
  const view = el.ownerDocument?.defaultView;
  if (view && typeof view.getComputedStyle === "function") {
    const style = view.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  if (typeof el.getBoundingClientRect !== "function") return true;
  const box = el.getBoundingClientRect();
  if (box.width < 1 || box.height < 1) return false;
  const width = view?.innerWidth ?? 0;
  const height = view?.innerHeight ?? 0;
  if (width < 1 || height < 1) return true;
  if (box.bottom <= 0 || box.right <= 0 || box.top >= height || box.left >= width) return false;
  const clip = el.closest?.("[data-team-canvas]")?.getBoundingClientRect();
  return !clip || (box.bottom > clip.top && box.right > clip.left && box.top < clip.bottom && box.left < clip.right);
}

function beginMark(kind: "open" | "close" | "fade", itemKind?: MorphKind): number {
  morphToken += 1;
  const token = morphToken;
  if (typeof document !== "undefined" && document.documentElement?.dataset) {
    document.documentElement.dataset.morph = kind;
    if (itemKind) document.documentElement.dataset.morphKind = itemKind;
    else delete document.documentElement.dataset.morphKind;
  }
  return token;
}

function endMark(token: number): void {
  if (token !== morphToken || typeof document === "undefined" || !document.documentElement?.dataset) return;
  delete document.documentElement.dataset.morph;
  delete document.documentElement.dataset.morphKind;
}

type ViewTransitionLike = { finished: Promise<void> };

function startViewTransition(doc: Document, update: () => void): ViewTransitionLike | null {
  const start = (doc as Document & { startViewTransition?: (cb: () => void) => ViewTransitionLike }).startViewTransition;
  if (typeof start !== "function") return null;
  return start.call(doc, update);
}

/** The short fade. `micro` and `--transition-duration-fade` are the same step. */
function fadeElement(el: HTMLElement, direction: "open" | "close"): { done: Promise<void>; cancel: () => void } {
  const clear = () => { el.style.opacity = ""; };
  if (typeof el.animate !== "function") return { done: Promise.resolve(), cancel: clear };
  if (direction === "open") el.style.opacity = "0";
  const animation = el.animate(
    direction === "open" ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }],
    { duration: REDUCED_FADE_MS, easing: "linear", fill: direction === "open" ? "backwards" : "forwards" },
  );
  const done = animation.finished.then(() => undefined, () => undefined);
  if (direction === "open") void done.then(clear);
  return {
    done,
    cancel: () => {
      if (typeof animation.cancel === "function") animation.cancel();
      clear();
    },
  };
}

function restoreOpener(play: MorphPlay, token: number): void {
  if (!play.restoreFocus) return;
  const run = () => {
    if (token !== morphToken) return;
    const opener = play.opener?.isConnected ? play.opener : play.returnFocus?.();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  };
  const raf = typeof requestAnimationFrame === "function"
    ? requestAnimationFrame
    : typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
      ? window.requestAnimationFrame.bind(window)
      : null;
  if (raf) raf(run);
  else run();
}

function fadeOpen(play: MorphPlay, token: number): MorphResult {
  flushSync(play.update);
  const dest = play.destination();
  const surface = dest.surface;
  if (!surface) endMark(token);
  else void fadeElement(surface, "open").done.then(() => endMark(token));
  return "fade";
}

function fadeClose(play: MorphPlay, token: number): MorphResult {
  const dest = play.destination();
  const surface = dest.surface;
  let cancelDeadline: (() => void) | undefined;
  let settled = false;
  let fade: { done: Promise<void>; cancel: () => void } | null = null;
  const finish = () => {
    if (settled) return;
    settled = true;
    cancelDeadline?.();
    if (surface) {
      surface.inert = false;
      surface.removeAttribute?.("aria-hidden");
    }
    const live = token === morphToken;
    const closed = flushSync(() => play.update());
    // A rename keeps the opening. A newer open returns false: drop the fade
    // so fill-forwards does not leave the live surface transparent.
    if (closed === false || !live) fade?.cancel();
    if (closed !== false) restoreOpener(play, token);
    if (live) endMark(token);
  };
  if (!surface) {
    finish();
    return "fade";
  }
  surface.inert = true;
  surface.setAttribute?.("aria-hidden", "true");
  cancelDeadline = scheduleMotionExit(finish, REDUCED_FADE_MS);
  if (typeof surface.animate === "function") {
    fade = fadeElement(surface, "close");
    void fade.done.then(finish);
  }
  return "fade";
}

/** What plays. Own-window and reduced motion fade. A card still on screen morphs. */
export function morphDecision(input: { reduced: boolean; supported: boolean; sourceOnScreen: boolean; inApp: boolean }): "morph" | "fade" {
  if (!input.inApp || input.reduced || !input.supported || !input.sourceOnScreen) return "fade";
  return "morph";
}

export function playMorphOpen(play: MorphPlay): MorphResult {
  if (typeof document === "undefined") {
    play.update();
    return "plain";
  }
  const reduced = prefersReducedMotion();
  const supported = typeof document.startViewTransition === "function";
  const decision = morphDecision({ reduced, supported, sourceOnScreen: onScreen(play.source.surface), inApp: play.inApp });
  const token = beginMark(decision === "morph" ? "open" : "fade", morphSession(play.id)?.kind);
  if (decision === "fade") return fadeOpen(play, token);
  tag(play.source, play.id, token);
  let dest = empty();
  let ran = false;
  const vt = startViewTransition(document, () => {
    ran = true;
    const opened = flushSync(play.update);
    untag(play.source, token);
    if (opened === false || token !== morphToken) return;
    dest = play.destination();
    if (dest.surface && dest.surface !== play.source.surface) tagResting(play.source, play.id, token);
    tag(dest, play.id, token);
  });
  if (!vt) {
    untag(play.source, token);
    untag(dest, token);
    if (!ran) return fadeOpen(play, token);
    const surface = dest.surface;
    if (surface) void fadeElement(surface, "open").done.then(() => endMark(token));
    else endMark(token);
    return "fade";
  }
  const clear = () => {
    untag(play.source, token);
    untag(dest, token);
    endMark(token);
  };
  void vt.finished.then(clear, clear);
  return "morph";
}

export function playMorphClose(play: MorphPlay): MorphResult {
  if (typeof document === "undefined") {
    play.update();
    return "plain";
  }
  const reduced = prefersReducedMotion();
  const supported = typeof document.startViewTransition === "function";
  const decision = morphDecision({ reduced, supported, sourceOnScreen: !!play.sourceAfterClose || onScreen(play.source.surface), inApp: play.inApp });
  const token = beginMark(decision === "morph" ? "close" : "fade", morphSession(play.id)?.kind);
  if (decision === "fade") return fadeClose(play, token);
  const dest = play.destination();
  if (!dest.surface) return fadeClose(play, token);
  let source = play.source;
  if (play.sourceAfterClose) {
    dest.surface.inert = true;
    dest.surface.setAttribute("aria-hidden", "true");
    if (document.activeElement instanceof HTMLElement && dest.surface.contains(document.activeElement)) document.activeElement.blur();
  } else if (dest.surface !== source.surface) tagResting(source, play.id, token);
  tag(dest, play.id, token);
  let ran = false;
  const vt = startViewTransition(document, () => {
    ran = true;
    untag(dest, token);
    const closed = flushSync(play.update);
    if (closed === false || token !== morphToken) return;
    // Unmatched snapshots fade in place. Never fly to a stale rectangle.
    if (play.sourceAfterClose) {
      source = play.sourceAfterClose();
      if (!source.surface) document.documentElement.dataset.morph = "fade";
    }
    tag(source, play.id, token);
    restoreOpener(play, token);
  });
  if (!vt) {
    untag(source, token);
    untag(dest, token);
    if (!ran) return fadeClose(play, token);
    endMark(token);
    return "fade";
  }
  const clear = () => {
    untag(source, token);
    untag(dest, token);
    endMark(token);
  };
  void vt.finished.then(clear, clear);
  return "morph";
}

export function armMorph(session: Session): void {
  sessions.set(session.id, session);
}

export function disarmMorph(id: string): void {
  sessions.delete(id);
}

export function morphSession(id: string): Session | null {
  return sessions.get(id) ?? null;
}

export function disarmOtherPages(pageId: string): void {
  const keep = pageMorphId(pageId);
  for (const id of sessions.keys()) {
    if (id.startsWith("page:") && id !== keep) sessions.delete(id);
  }
}

/** Tests and the page store's reset. */
export function resetMorph(): void {
  sessions.clear();
  morphToken += 1;
  if (typeof document !== "undefined" && document.documentElement?.dataset) {
    delete document.documentElement.dataset.morph;
    delete document.documentElement.dataset.morphKind;
  }
}

/** Arm the page the click is on. A menu passes no surface and arms nothing. */
export function armPageMorph(kind: "page-card" | "pinned-page" | "library", pageId: string, surface: HTMLElement | null, opener: HTMLElement | null, restoreFocus: boolean): void {
  if (!surface) return;
  const title = surface.querySelector<HTMLElement>("[data-morph-title]");
  const image = surface.querySelector<HTMLElement>("[data-morph-image]");
  armMorph({ id: pageMorphId(pageId), kind, source: dedupe(surface, title, image), opener, restoreFocus });
}

function attr(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value);
  return value.replace(/["\\]/g, "\\$&");
}

function fromRoot(surface: HTMLElement | null, titleSelector: string, imageSelector: string): MorphParts {
  if (!surface) return empty();
  return dedupe(
    surface,
    surface.querySelector<HTMLElement>(titleSelector),
    surface.querySelector<HTMLElement>(imageSelector),
  );
}

export function pagePanelParts(pageId: string): MorphParts {
  if (typeof document === "undefined") return empty();
  const surface = document.querySelector<HTMLElement>(`[data-page-panel="${attr(pageId)}"]`);
  return fromRoot(surface, "[data-morph-title]", "[data-page-viewer-frame]");
}

export function botProfileParts(): MorphParts {
  if (typeof document === "undefined") return empty();
  const surface = document.querySelector<HTMLElement>("[data-bot-profile-page]");
  return fromRoot(surface, "[data-bot-profile-title]", "[data-bot-profile-hero] [data-mascot-stage]");
}

function botParts(root: HTMLElement | null): MorphParts {
  if (!root) return empty();
  const title = root.querySelector<HTMLElement>("[data-sidebar-bot-title], [data-morph-title], span.truncate");
  const image = root.querySelector<HTMLElement>("[data-sidebar-row-avatar], [data-morph-image]");
  return dedupe(root, title, image);
}

const PLAIN_OPEN = "[data-command-palette], [role=\"menu\"], [role=\"menuitem\"], [data-settings-surface], [data-settings-dialog]";
const CARD_SURFACE = "[data-sidebar-bot-row], [data-org-card], [data-bot-tile]";

/** A row or tile inside `root` only. The selected map card wins. */
export function botRowSource(botId: string, root: ParentNode | null): HTMLElement | null {
  if (!root || typeof root.querySelectorAll !== "function") return null;
  const id = attr(botId);
  const found = [
    ...root.querySelectorAll<HTMLElement>(`[data-sidebar-bot-row="${id}"]`),
    ...root.querySelectorAll<HTMLElement>(`[data-org-card][data-bot-id="${id}"]`),
    ...root.querySelectorAll<HTMLElement>(`[data-bot-tile="${id}"]`),
  ];
  found.sort((a, b) => Number(b.getAttribute("aria-pressed") === "true") - Number(a.getAttribute("aria-pressed") === "true"));
  return found.find((node) => onScreen(node)) ?? null;
}

/** The control that opened this bot, when it is still connected. */
export function botMorphOpener(botId: string): HTMLElement | null {
  const opener = morphSession(morphItemId("bot", botId))?.opener ?? null;
  return opener?.isConnected ? opener : null;
}

/** A record chip and its window. Hover closes and menus call `apply` only. */
export function morphRecordSwitch(morphId: string | undefined, from: string, to: string, anchor: HTMLElement | null, card: () => HTMLElement | null, apply: () => void): void {
  const opening = to === "pinned" && from !== "pinned";
  const closing = to === "closed" && from === "pinned";
  if (!morphId || (!opening && !closing)) {
    apply();
    return;
  }
  const source = recordParts(anchor);
  if (opening) {
    // Grow from an already visible preview. Only the chip survives the close.
    const preview = from === "hover" ? card()?.querySelector<HTMLElement>("[data-record-card-body]") : null;
    armMorph({ id: morphId, kind: "record", source, opener: anchor, restoreFocus: false });
    playMorphOpen({
      id: morphId,
      source: preview ? recordParts(preview) : source,
      destination: () => recordParts(card()),
      update: apply,
      inApp: !isOwnAppWindow(),
    });
    return;
  }
  const session = morphSession(morphId);
  playMorphClose({
    id: morphId,
    source: session?.source.surface ? session.source : source,
    destination: () => recordParts(card()),
    update: () => {
      apply();
      if (morphSession(morphId) === session) disarmMorph(morphId);
    },
    opener: anchor,
    restoreFocus: false,
    inApp: !isOwnAppWindow(),
  });
}

export function recordParts(root: HTMLElement | null): MorphParts {
  // A pinned window positions its frame inside a zero-size hover portal.
  const surface = root?.querySelector<HTMLElement>("[data-record-card-body]") ?? root;
  if (!surface) return empty();
  const title = surface.querySelector<HTMLElement>("[data-record-title]") ?? surface.querySelector<HTMLElement>("[data-morph-title]");
  const head = surface.querySelector<HTMLElement>("[data-record-head]");
  const image = head
    ? head.querySelector<HTMLElement>("[data-morph-image]")
    : surface.querySelector<HTMLElement>("[data-morph-image], img, svg");
  return dedupe(surface, title, image);
}

/** A page or record document beside the app, not the in-app panel. */
export function isOwnAppWindow(): boolean {
  if (typeof window === "undefined") return false;
  const path = typeof location !== "undefined" ? location.pathname : "";
  if (path === "/artifact-window" || path === "/data-window") return true;
  return Boolean((window as Window & { artifactWindowSelf?: unknown }).artifactWindowSelf);
}

/** The own-window document fades in. In the app this does nothing. */
export function fadeOwnWindow(el: HTMLElement | null): void {
  if (!el || !isOwnAppWindow()) return;
  const token = beginMark("fade");
  void fadeElement(el, "open").done.then(() => endMark(token));
}

export function openBotMorph(botId: string, update: () => void, control?: HTMLElement | null, opener = control, returnFocus?: () => HTMLElement | null): MorphResult {
  if (typeof document === "undefined") {
    update();
    return "plain";
  }
  // The main pane can show only one bot profile, even when reached from a menu.
  for (const id of sessions.keys()) if (id.startsWith("bot:")) sessions.delete(id);
  const plain = !control || Boolean(control.closest(PLAIN_OPEN));
  const sourceControl = control?.closest("[data-team-map]") ? opener : control;
  const sourceEl = sourceControl?.closest<HTMLElement>(CARD_SURFACE) ?? null;
  if (plain || (!sourceEl && !returnFocus)) {
    update();
    return "plain";
  }
  const id = morphItemId("bot", botId);
  const source = botParts(sourceEl);
  armMorph({ id, kind: "bot", source, opener: opener ?? null, restoreFocus: true, returnFocus });
  return playMorphOpen({
    id,
    source,
    destination: botProfileParts,
    update,
    inApp: !isOwnAppWindow(),
  });
}

export function closeBotMorph(botId: string, update: () => void): MorphResult {
  const id = morphItemId("bot", botId);
  const session = morphSession(id);
  if (!session) {
    update();
    return "plain";
  }
  const findCard = session.returnFocus;
  return playMorphClose({
    id,
    source: session.source,
    destination: botProfileParts,
    sourceAfterClose: findCard ? () => botParts(findCard()) : undefined,
    update: () => {
      if (morphSession(id) !== session) return false;
      disarmMorph(id);
      update();
    },
    restoreFocus: session.restoreFocus,
    opener: session.opener,
    returnFocus: session.returnFocus,
    inApp: !isOwnAppWindow(),
  });
}
