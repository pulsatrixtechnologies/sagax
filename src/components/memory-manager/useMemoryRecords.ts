import { useEffect, useState } from "react";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { api } from "@/state/store";

export type RecordKind = "person" | "company" | "project" | "decision" | "promise" | "document" | "group" | "me";
export type ListKind = RecordKind | "notes";
export interface MemoryRecord {
  id: string;
  kind: RecordKind;
  title: string;
  description?: string;
  facts?: { text: string }[];
}
export interface BotNote {
  botId: string;
  botName: string;
  path: string;
  title: string;
  line?: string;
}
interface Overview {
  kinds: { kind: Exclude<ListKind, "me">; count: number }[];
  total: number;
  me: MemoryRecord | null;
  migration: { state: "idle" | "running" | "done" | "undone" };
}
export interface MemorySource {
  id: string;
  records: number;
  lastRead: string | null;
}
interface Snapshot {
  records: MemoryRecord[];
  notes: BotNote[];
  sources: MemorySource[];
}
interface Matches {
  hits: MemoryRecord[];
  notes: BotNote[];
}
const base = "/api/me/memory-records";

// Keep only counters for the last signed-in viewer of this store, never titles or search results.
const lastCounts = new WeakMap<ReturnType<typeof useStoreDispatch>, { owner: string; kinds: Overview["kinds"] }>();

export function useMemoryRecords(query: string) {
  const dispatch = useStoreDispatch();
  const owner = useStoreSelector((state) => state.config?.viewer?.principalId);
  const [cached] = useState(() => {
    const previous = lastCounts.get(dispatch);
    return owner && previous?.owner === owner ? previous.kinds : undefined;
  });
  const [overview, setOverview] = useState<Overview>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [matches, setMatches] = useState<{ query: string; data: Matches }>();
  const [failure, setFailure] = useState<string>();
  const [copying, setCopying] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    let loaded = false;
    // Reads in a row that found the copy running.
    let running = 0;
    async function load() {
      try {
        const next = await api<Overview>(base, { signal });
        if (signal.aborted) return;
        if (owner) lastCounts.set(dispatch, { owner, kinds: next.kinds });
        setOverview(next);
        const copying = next.migration.state === "running";
        running = copying ? running + 1 : 0;
        // Opening the page starts a due check of the earlier stores, which answers "running" for a few
        // milliseconds. A copy is announced once a second read still finds it running, and stays announced.
        setCopying((announced) => copying && (announced || running > 1));
        // Poll counts only. Fetch full lists once up front and again when the copy finishes.
        if (!loaded || !copying) {
          const [{ records }, { notes }, { sources }] = await Promise.all([
            api<{ records: MemoryRecord[] }>(base + "/list", { signal }),
            api<{ notes: BotNote[] }>(base + "/list?kind=notes", { signal }),
            api<{ sources: MemorySource[] }>(base + "/sources", { signal }),
          ]);
          if (signal.aborted) return;
          loaded = true;
          setSnapshot({ records, notes, sources });
        }
        if (copying) timer = setTimeout(load, running === 1 ? 250 : 1000);
      } catch {
        if (!signal.aborted) setFailure("");
      }
    }
    void load();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [attempt, dispatch, owner]);

  useEffect(() => {
    if (query.length < 2) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q: query });
      void api<Matches>(base + "/search?" + params, { signal }).then((data) => {
        if (!signal.aborted) {
          setFailure(undefined);
          setMatches({ query, data });
        }
      }).catch(() => { if (!signal.aborted) setFailure(query); });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, snapshot, attempt]);

  return {
    overview, copying, counts: overview?.kinds ?? cached,
    snapshot, results: matches?.query === query ? matches.data : undefined,
    failed: failure === "" || failure === query,
    retry: () => { setFailure(undefined); setAttempt((value) => value + 1); },
  };
}
