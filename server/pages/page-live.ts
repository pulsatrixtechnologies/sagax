// Who is reading a published page right now, and its annotations as they
// change (2026-10-28, the reader's bar). One event stream per open reader's
// bar (GET /api/pages/:id/live, server/routes/published-pages.ts), for the
// people who may annotate or edit the page only:
//   event: presence  { people: [{ id, name }] }  who has the page open
//   event: threads   {}                          the annotations changed: read them again
//   event: state     {}                          the page's shared state changed (#1544)
//   event: board     {}                          the page's drawing changed: read it again
//   event: data      { name }                    a data source this person's page
//                                                reads changed (#3413): to that person only
//   event: connector { name }                    the page's data schedule read this
//                                                person's connector again (#6378): to them only
// The stream carries no comment: a bar reads the threads with its own rights
// (GET /api/pages/:id/threads). Nothing is stored; a stream that closes
// leaves at once. Comment lines every 25 s keep proxies from closing it.
//
// A reading link's own stream (GET /pages/live/<token>, D-20261211-002) is
// another room of the same page, for whoever may read that link, signed in
// or not: it hears the page.changed frames of that one page (shared/
// page-changed.ts) and nothing else, never who reads it, never an id:
//   event: page.changed { change: "data" }    the page refreshed itself:
//                                             read its stored last data again
import type { ServerResponse } from "node:http";
import { pageHasEditor } from "../../shared/published-pages.ts";
import type { PageRecord } from "./page-record-types.ts";
import type { PageChangedFrame } from "../../shared/page-changed.ts";

export const boardRoom = (pageId: string) => "board:" + pageId;

export interface LiveReader {
  id: string;
  name: string;
}

interface Listener extends LiveReader {
  owner?: boolean;
  editorOnly?: boolean;
  res: Pick<ServerResponse, "write" | "end">;
}

export const LIVE_LIMITS = {
  /** Open streams on one page, and by one person on one page. */
  perPage: 100,
  perPerson: 6,
  heartbeatMs: 25_000,
} as const;

/** Who has the page open: each person once, in the order they came. Pure. */
export function presenceOf(listeners: Iterable<LiveReader>): LiveReader[] {
  const seen = new Map<string, LiveReader>();
  for (const entry of listeners) {
    const key = entry.id.toLowerCase();
    if (!seen.has(key)) seen.set(key, { id: entry.id, name: entry.name });
  }
  return [...seen.values()];
}

export function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export class PageLive {
  private readonly rooms = new Map<string, Set<Listener>>();
  /** The reading links' streams, by page: no reader, no presence. */
  private readonly links = new Map<string, Set<Listener["res"]>>();
  private timer: ReturnType<typeof setInterval> | null = null;

  /** A reader's bar opened; null when the page or the person has too many
   * streams. The returned function leaves. */
  join(pageId: string, reader: LiveReader, res: Listener["res"], access?: Pick<Listener, "owner" | "editorOnly">): (() => void) | null {
    const room = this.rooms.get(pageId) ?? new Set<Listener>();
    const mine = [...room].filter((entry) => entry.id.toLowerCase() === reader.id.toLowerCase()).length;
    if (room.size >= LIVE_LIMITS.perPage || mine >= LIVE_LIMITS.perPerson) return null;
    const listener: Listener = { ...reader, ...access, res };
    room.add(listener);
    this.rooms.set(pageId, room);
    this.ensureHeartbeat();
    this.presence(pageId);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      if (!room.delete(listener)) return;
      if (!room.size) this.rooms.delete(pageId);
      else this.presence(pageId);
      this.stopWhenEmpty();
    };
  }

  private stopWhenEmpty(): void {
    if (!this.rooms.size && !this.links.size && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** A reading link's own stream opened (D-20261211-002); null when the
   * page has too many. The returned function leaves. */
  joinLink(pageId: string, res: Listener["res"]): (() => void) | null {
    const room = this.links.get(pageId) ?? new Set<Listener["res"]>();
    if (room.size >= LIVE_LIMITS.perPage) return null;
    room.add(res);
    this.links.set(pageId, room);
    this.ensureHeartbeat();
    let left = false;
    return () => {
      if (left) return;
      left = true;
      room.delete(res);
      if (!room.size) this.links.delete(pageId);
      this.stopWhenEmpty();
    };
  }

  /** A page changed: its reading links hear what a link reader may read
   * again, its new data, with no id and no person (D-20261210-033). */
  link(frame: PageChangedFrame): void {
    if (frame.change !== "data") return;
    const event = sseEvent("page.changed", { change: "data" });
    for (const res of this.links.get(frame.pageId) ?? []) {
      try {
        res.write(event);
      } catch { /* a closed stream leaves on its own close */ }
    }
  }

  /** The people who have this page open now. */
  people(pageId: string): LiveReader[] {
    return presenceOf(this.rooms.get(pageId) ?? []);
  }

  /** The page's annotations changed: every open bar reads them again. */
  changed(pageId: string): void {
    this.send(pageId, sseEvent("threads", {}));
  }

  /** The page's shared state changed: every open bar reads it again. */
  stateChanged(pageId: string): void {
    this.send(pageId, sseEvent("state", {}));
  }

  point(room: string, id: string, point: [number, number]): void {
    this.send(room, sseEvent("cursor", { id, point }));
  }

  /** The page's drawing changed: every open editor reads it again. */
  boardChanged(page: PageRecord, move?: { movedBy: string; ids: string[] }): void {
    this.send(boardRoom(page.id), sseEvent("board", move ?? {}));
    this.send(page.id, sseEvent("board", {}), (entry) => entry.owner || pageHasEditor(page.editors, entry.id));
  }

  /** A draft editor admitted solely by the editors list loses the stream with that access. */
  refreshEditors(page: PageRecord): void {
    this.refreshRoom(page.id, page);
    this.refreshRoom(boardRoom(page.id), page);
  }

  private refreshRoom(roomId: string, page: PageRecord): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const before = room.size;
    for (const entry of room) {
      if (!entry.editorOnly || pageHasEditor(page.editors, entry.id)) continue;
      room.delete(entry);
      entry.res.end();
    }
    if (room.size === before) return;
    if (!room.size) this.rooms.delete(roomId);
    else this.presence(roomId);
    this.stopWhenEmpty();
  }

  /** Whether this person has the page open now. */
  isOpen(pageId: string, personId: string): boolean {
    const me = personId.toLowerCase();
    for (const entry of this.rooms.get(pageId) ?? []) if (entry.id.toLowerCase() === me) return true;
    return false;
  }

  /** A data source this person's page reads changed (#3413): their own
   * streams on that page only, never another reader's (each reads their own
   * data). */
  data(pageId: string, personId: string, name: string): void {
    this.toPerson(pageId, personId, sseEvent("data", { name }));
  }

  /** #6378: the page's data schedule read this person's connector again:
   * their own streams on that page only, as for `data`. */
  connector(pageId: string, personId: string, name: string): void {
    this.toPerson(pageId, personId, sseEvent("connector", { name }));
  }

  private toPerson(pageId: string, personId: string, frame: string): void {
    const me = personId.toLowerCase();
    for (const entry of this.rooms.get(pageId) ?? []) {
      if (entry.id.toLowerCase() !== me) continue;
      try {
        entry.res.write(frame);
      } catch { /* closed */ }
    }
  }

  /** A store collection of the page changed (#3413 lot 3): every open bar,
   * or only this person's for a collection each reader keeps for themselves. */
  store(pageId: string, name: string, personId?: string): void {
    const frame = sseEvent("store", { name });
    if (personId === undefined) return this.send(pageId, frame);
    const me = personId.toLowerCase();
    for (const entry of this.rooms.get(pageId) ?? []) {
      if (entry.id.toLowerCase() !== me) continue;
      try {
        entry.res.write(frame);
      } catch { /* closed */ }
    }
  }

  /** The page is gone or no longer readable: every stream closes. */
  close(pageId: string): void {
    for (const id of [pageId, boardRoom(pageId)]) {
      for (const entry of this.rooms.get(id) ?? []) entry.res.end();
      this.rooms.delete(id);
    }
    for (const res of this.links.get(pageId) ?? []) res.end();
    this.links.delete(pageId);
    this.stopWhenEmpty();
  }

  private presence(pageId: string): void {
    this.send(pageId, sseEvent("presence", { people: this.people(pageId) }));
  }

  private send(pageId: string, frame: string, include?: (entry: Listener) => boolean): void {
    for (const entry of this.rooms.get(pageId) ?? []) {
      if (include && !include(entry)) continue;
      try {
        entry.res.write(frame);
      } catch { /* a closed stream leaves on its own close */ }
    }
  }

  private ensureHeartbeat(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      const streams = [...[...this.rooms.values()].flatMap((room) => [...room].map((entry) => entry.res)), ...[...this.links.values()].flatMap((room) => [...room])];
      for (const res of streams) {
        try {
          res.write(": keep\n\n");
        } catch { /* closed */ }
      }
    }, LIVE_LIMITS.heartbeatMs);
    this.timer.unref?.();
  }
}
