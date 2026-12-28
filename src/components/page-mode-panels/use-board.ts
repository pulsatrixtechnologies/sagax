import { useEffect, useRef, useState } from "react";
import { api } from "@/state/store";
import { parsePresence, othersHere, type LivePerson } from "@/page-reader/live";
import type { Point } from "../../../shared/board-art";
import type { BoardOperation } from "../../../shared/board-operations";
import type { Shapes } from "./board-geometry";

type Snapshot = { revision: number; shapes: Shapes; me?: string; bot?: string; statuses?: string[] };
export type Proposal = Extract<BoardOperation, { kind: "reshape" }>[];

export function useBoard(pageId: string) {
  const url = "/api/pages/" + encodeURIComponent(pageId) + "/board";
  const [board, setBoard] = useState<Snapshot>({ revision: -1, shapes: {} });
  const [people, setPeople] = useState<LivePerson[]>([]);
  const [pointers, setPointers] = useState<Record<string, Point>>({});
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Keep the original request and its caller together until the server
  // acknowledges it. A lost reply must not create a second undo step.
  const pending = useRef(new Set<(retry: boolean) => void>());
  const [readFailed, setReadFailed] = useState(false);
  const [offline, setOffline] = useState(false);
  function resume() {
    const waiting = [...pending.current];
    pending.current.clear();
    setOffline(false);
    for (const wake of waiting) wake(true);
  }
  useEffect(() => {
    const waiting = pending.current;
    return () => {
      for (const wake of waiting) wake(false);
      waiting.clear();
    };
  }, []);
  const sent = useRef(0);
  const [move, setMove] = useState<{ movedBy: string; ids: string[] }>();
  function receive(next: Snapshot) {
    setBoard(old => next.revision >= old.revision ? { ...old, ...next } : old);
  }
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let latest = 0;
    function read() {
      const request = ++latest;
      void api<Snapshot>(url + "?editor=1", { signal }).then(next => {
        if (signal.aborted) return;
        receive(next);
        if (request === latest) setReadFailed(false);
      }).catch(() => {
        if (!signal.aborted && request === latest) setReadFailed(true);
      });
    }
    read();
    const stream = new EventSource(url);
    function reconnect() { resume(); read(); }
    window.addEventListener("online", reconnect);
    stream.addEventListener("open", reconnect);
    stream.addEventListener("board", event => {
      setMove(JSON.parse(event.data));
      read();
    });
    stream.addEventListener("presence", event => {
      setPeople(parsePresence(JSON.parse(event.data)) ?? []);
    });
    stream.addEventListener("cursor", event => {
      const { id, point } = JSON.parse(event.data);
      setPointers(old => ({ ...old, [id]: point }));
    });
    stream.onerror = () => { setPeople([]); setPointers({}); if (stream.readyState === EventSource.CLOSED) setReadFailed(true); };
    return () => { window.removeEventListener("online", reconnect); controller.abort(); stream.close(); };
  }, [url, attempt]);
  const post = <T,>(body: unknown) => api<T>(url, { method: "POST", body: JSON.stringify(body) });
  function point(cursor: Point) {
    if (performance.now() - sent.current < 85 || people.length < 2) return;
    sent.current = performance.now();
    void post({ cursor: [cursor] }).catch(() => {});
  }
  async function save(operations: BoardOperation[], selection?: string[]) {
    const body = JSON.stringify({ operations, selection });
    for (;;) {
      try {
        const next = await api<Snapshot>(url, { method: "POST", body });
        receive(next);
        if (!next.statuses?.every(value => value === "applied" || value === "duplicate")) break;
        // PageBoard builds Undo from the returned shape version. A replay
        // can already include someone else's later edit. Show it, but never
        // use that newer version to authorize an inverse operation.
        if (!selection && operations.some((op, i) =>
          next.statuses?.[i] === "duplicate" && op.kind !== "delete"
          && next.shapes[op.shapeId]?.version !== op.baseVersion + 1)) return null;
        return next;
      } catch (error) {
        // HTTP refusals (including revoked access) are final.
        if (!(error instanceof TypeError || error instanceof DOMException)) break;
        setOffline(true);
        if (!await new Promise<boolean>(wake => pending.current.add(wake))) return null;
      }
    }
    setFailed(true);
    return null;
  }
  return { ...board, move, people: othersHere(people, board.me), pointers, point, failed: failed || offline || readFailed, setFailed, save,
    ask: (selection: string[], request: string) => post<{ operations: Proposal }>({ selection, request }),
    retry() { resume(); setFailed(false); setAttempt(n => n+1); } };
}
