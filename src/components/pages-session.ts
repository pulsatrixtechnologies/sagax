import type { PageAppSampleCard } from "@/lib/page-app-samples";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import type { PublishedPageSummary } from "../../shared/published-pages";

export interface CachedPageRead<T> {
  value?: T;
  pending?: Promise<T>;
}

function newSession(principal: string | null) {
  return {
    principal,
    pages: {} as CachedPageRead<PublishedPageSummary[]>,
    samples: {} as CachedPageRead<PageAppSampleCard[]>,
    previews: new Map<string, CachedPageRead<string | null>>(),
  };
}

const sessions = new WeakMap<object, ReturnType<typeof newSession>>();

// One store belongs to one signed-in app. An identity change drops its cache,
// including entries that were stored while a previous account was active.
export function usePagesSession() {
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const principal = state.config?.viewer?.principalId ?? null;
  const previous = sessions.get(dispatch);
  if (previous?.principal === principal) return previous;
  const session = newSession(principal);
  sessions.set(dispatch, session);
  return session;
}

/** Revalidate on mount, sharing concurrent reads. A local update during a
 * refresh wins over that request's older snapshot. */
export function refreshPageRead<T>(entry: CachedPageRead<T>, read: () => Promise<T>): Promise<T> {
  if (entry.pending) return entry.pending;
  const previous = entry.value;
  entry.pending = read().then((value) => {
    if (entry.value === previous) entry.value = value;
    return entry.value ?? value;
  }).finally(() => { delete entry.pending; });
  return entry.pending;
}
