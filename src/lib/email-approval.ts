import { useCallback, useSyncExternalStore } from "react";

// Chat, sheet and floating reminder may mount at different times. Keep the
// old id locked through a successful response until its last copy leaves.
const listeners = new Map<string, Set<() => void>>();
const changing = new Set<string>();
const revisions = new Map<string, number>();

export function refreshEmailSender(id: string) {
  if (!listeners.has(id)) return;
  revisions.set(id, (revisions.get(id) ?? 0) + 1);
  for (const update of listeners.get(id)!) update();
}

export function beginSenderChange(id: string) {
  if (changing.has(id)) return false;
  changing.add(id);
  for (const update of listeners.get(id) ?? []) update();
  return true;
}

export function failSenderChange(id: string) {
  changing.delete(id);
  refreshEmailSender(id);
}

export function useEmailSenderState(id: string) {
  const subscribe = useCallback((update: () => void) => {
    const group = listeners.get(id) ?? new Set();
    listeners.set(id, group);
    group.add(update);
    return () => {
      group.delete(update);
      if (!group.size) {
        listeners.delete(id);
        changing.delete(id);
        revisions.delete(id);
      }
    };
  }, [id]);
  const revision = useSyncExternalStore(subscribe, () => revisions.get(id) ?? 0, () => 0);
  const busy = useSyncExternalStore(subscribe, () => changing.has(id), () => false);
  return { revision, busy };
}
