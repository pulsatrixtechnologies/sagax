import { useLayoutEffect, useSyncExternalStore, type RefObject } from "react";

interface ApprovalLocation {
  element: HTMLElement;
  fallback: boolean;
  visible: boolean;
}

type Surface = { ids: readonly string[]; location: ApprovalLocation | undefined };
const surfaces = new Map<RefObject<HTMLElement | null>, Surface>();
const answered = new Set<string>();
const listeners = new Set<() => void>();
interface ApprovalSurfaces {
  locations: ReadonlyMap<string, ApprovalLocation>;
  composers: ReadonlyMap<string, HTMLElement>;
  answered: ReadonlySet<string>;
}
let snapshot: ApprovalSurfaces = { locations: new Map(), composers: new Map(), answered: new Set() };

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function priority(location: ApprovalLocation) {
  return location.fallback ? 0 : location.visible ? 2 : 1;
}

function publish() {
  const next = new Map<string, ApprovalLocation>();
  const listed = new Set<string>();
  const composers = new Map<string, HTMLElement>();
  for (const { ids, location } of surfaces.values()) for (const id of ids) {
    listed.add(id);
    if (!location || answered.has(id)) continue;
    if (location.fallback && !composers.has(id)) composers.set(id, location.element);
    const current = next.get(id);
    if (!current || priority(location) > priority(current)) next.set(id, location);
  }
  for (const id of answered) if (!listed.has(id)) answered.delete(id);
  snapshot = { locations: next, composers, answered: new Set(answered) };
  for (const listener of listeners) listener();
}

export function useApprovalLocations() {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

// A composer can still hold the previous server list after another surface
// answers. Keep that copy closed until the waiting lists and transcript catch up.
export function setApprovalAnswered(messageId: string, settled: boolean) {
  if (settled) answered.add(messageId);
  else answered.delete(messageId);
  publish();
}

/** An on-screen transcript wins, then a reachable transcript to jump to,
 * then one composer. A page can keep the transcript mounted under [inert]. */
export function useApprovalSurface(ref: RefObject<HTMLElement | null>, ids: readonly string[], fallback: boolean, visible = false) {
  const idKey = ids.join("\u0000");
  useLayoutEffect(() => () => {
    if (surfaces.delete(ref)) publish();
  }, [ref]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!idKey || !element) {
      if (surfaces.delete(ref)) publish();
      return;
    }
    const ids = idKey.split("\u0000");
    const location = { element, fallback, visible };
    const update = () => {
      surfaces.set(ref, { ids, location: element.closest("[inert]") ? undefined : location });
      publish();
    };
    update();
    const observer = new MutationObserver(update);
    // IntersectionObserver reports geometry, including under a covering page.
    for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
      observer.observe(parent, { attributes: true, attributeFilter: ["inert"] });
    }
    return () => observer.disconnect();
  }, [ref, idKey, fallback, visible]);
}
