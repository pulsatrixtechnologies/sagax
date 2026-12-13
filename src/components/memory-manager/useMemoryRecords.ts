import { useEffect, useState } from "react";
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
  me: MemoryRecord | null;
  migration: { state: "idle" | "running" | "done" | "undone" };
}
export interface MemorySource {
  id: string;
  records: number;
  lastRead: string | null;
}
interface Snapshot {
  overview: Overview;
  records: MemoryRecord[];
  notes: BotNote[];
  sources: MemorySource[];
}
interface Matches {
  hits: MemoryRecord[];
  notes: BotNote[];
}
const base = "/api/me/memory-records";

export function useMemoryRecords(query: string) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [matches, setMatches] = useState<{ query: string; data: Matches }>();
  const [failure, setFailure] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const overview = await api<Overview>(base, { signal });
        if (signal.aborted) return;
        // The first read starts the copy. Never freeze its partial counts on screen.
        if (overview.migration.state === "running") {
          timer = setTimeout(load, 1000);
          return;
        }
        // One pass for all previews and lists. Bot files have their own list.
        const [{ records }, { notes }, { sources }] = await Promise.all([
          api<{ records: MemoryRecord[] }>(base + "/list", { signal }),
          api<{ notes: BotNote[] }>(base + "/list?kind=notes", { signal }),
          api<{ sources: MemorySource[] }>(base + "/sources", { signal }),
        ]);
        if (!signal.aborted) setSnapshot({ overview, records, notes, sources });
      } catch {
        if (!signal.aborted) setFailure("");
      }
    }
    void load();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [attempt]);

  useEffect(() => {
    if (!snapshot || query.length < 2) return;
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
    snapshot, results: matches?.query === query ? matches.data : undefined,
    failed: failure === "" || failure === query,
    retry: () => { setFailure(undefined); setAttempt((value) => value + 1); },
  };
}
