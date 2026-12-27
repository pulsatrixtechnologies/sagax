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
  const sent = useRef(0);
  const [move, setMove] = useState<{ movedBy: string; ids: string[] }>();
  function receive(next: Snapshot) {
    setBoard(old => next.revision >= old.revision ? { ...old, ...next } : old);
  }
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    function read() {
      void api<Snapshot>(url + "?editor=1", { signal }).then(receive).catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    }
    read();
    const stream = new EventSource(url);
    stream.addEventListener("open", read);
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
    stream.onerror = () => { setPeople([]); setPointers({}); if (stream.readyState === EventSource.CLOSED) setFailed(true); };
    return () => { controller.abort(); stream.close(); };
  }, [url, attempt]);
  const post = <T,>(body: unknown) => api<T>(url, { method: "POST", body: JSON.stringify(body) });
  function point(cursor: Point) {
    if (performance.now() - sent.current < 85 || people.length < 2) return;
    sent.current = performance.now();
    void post({ cursor: [cursor] }).catch(() => {});
  }
  async function save(operations: BoardOperation[], selection?: string[]) {
    try {
      const next = await post<Snapshot>({ operations, selection });
      receive(next);
      if (next.statuses?.every(value => value === "applied" || value === "duplicate")) return next;
    } catch { /* keep the last good board */ }
    setFailed(true);
    return null;
  }
  return { ...board, move, people: othersHere(people, board.me), pointers, point, failed, setFailed, save,
    ask: (selection: string[], request: string) => post<{ operations: Proposal }>({ selection, request }),
    retry() { setFailed(false); setAttempt(n => n+1); } };
}
