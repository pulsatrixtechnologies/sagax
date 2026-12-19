// #8509: a data-change event (GitHub first) refreshes the published pages
// that declare that source, on the spot and with no model turn: the app's
// live stream carries the page.changed data frame and the page's person's
// open bars get their `data` events; a page that does not declare the source
// hears nothing.
import { describe, expect, it } from "vitest";

import { composePageDataRefresh, type Host } from "./pageDataRefreshHost.ts";
import { createPageDataEvents } from "../pages/page-data-events.ts";
import { PAGE_CHANGED_FRAME } from "../../shared/page-changed.ts";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

function world() {
  const pageDataEvents = createPageDataEvents({ debounceMs: 5 });
  const frames: Array<Record<string, unknown>> = [];
  const dataEvents: string[] = [];
  const pages = [
    { id: "page-a", ownerId: "owner-1", status: "published", currentVersion: 2 },
    { id: "page-b", ownerId: "owner-2", status: "published", currentVersion: 1 },
  ];
  const caps: Record<string, { data: string[] }> = { "page-a": { data: ["team-board"] }, "page-b": { data: ["bot"] } };
  const host = {
    IDENTITY: { kind: "perspicax" },
    localPrincipalId: () => "owner-1",
    sessions: { forPrincipal: () => [] },
    principals: { byId: () => null },
    publishedPages: {
      list: () => pages,
      get: (id: string) => pages.find((page) => page.id === id) ?? null,
      capabilities: (id: string) => caps[id],
      setDataRefresh: () => {},
    },
    pageSources: { get: () => undefined },
    pageDataApprovals: { allowed: () => false },
    pageLive: {
      people: (pageId: string) => (pageId === "page-a" ? [{ id: "owner-1" }, { id: "someone-else" }] : []),
      data: (pageId: string, person: string, name: string) => { dataEvents.push(`${pageId} ${person} ${name}`); },
      connector: () => {},
      isOpen: () => true,
    },
    broadcast: (frame: Record<string, unknown>) => { frames.push(frame); },
    customRules: { orgRules: () => [] },
    pageReaderConnectors: {},
    pageDataEvents,
  } as unknown as Host;
  const refresher = composePageDataRefresh(() => host);
  return { pageDataEvents, frames, dataEvents, refresher };
}

describe("data-change events refresh published pages (#8509)", () => {
  it("composes the schedule itself, with the tick the server's pass calls", () => {
    const { refresher } = world();
    expect(typeof refresher.tick).toBe("function");
    expect(typeof refresher.refreshNow).toBe("function");
  });
  it("announces the pages that declare the source, the person's bars only", async () => {
    const { pageDataEvents, frames, dataEvents } = world();
    pageDataEvents.emit({ source: "team-board", topic: "acme/shared" });
    await wait(30);
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ kind: PAGE_CHANGED_FRAME, pageId: "page-a", change: "data", sources: ["team-board"], audience: "owner-1" });
    expect(dataEvents).toEqual(["page-a owner-1 team-board"]);
  });

  it("leaves a page that does not declare the source alone", async () => {
    const { pageDataEvents, frames, dataEvents } = world();
    pageDataEvents.emit({ source: "bot" });
    await wait(30);
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ pageId: "page-b" });
    expect(dataEvents).toEqual([]);
  });
});