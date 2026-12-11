// An open page shows its new version and its new data at once (M-20261210-015,
// D-20261210-026): the page store raises one page.changed frame for a bot's
// revision, the person's own edit and a publish; the page's data schedule
// raises one for its person when it read the data again; and each stream
// hears a frame only when its reader may read that page (two people).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { PublishedPages } from "./published-pages.ts";
import { pageChangedFrameAllowed, type PageChangedAudienceDeps } from "./page-changed-audience.ts";
import { createPageDataRefreshHost, type Host as RefreshHost } from "../index-leaves/pageDataRefreshHost.ts";
import { pageDataChanged, pageVersionChanged, parsePageChanged, PAGE_CHANGED_FRAME, type PageChangedFrame } from "../../shared/page-changed.ts";
import type { PageViewer } from "./published-page-access.ts";
import { createSseFrameFor } from "../index-leaves/sseFrameFor.ts";

const HTML = "<!doctype html><title>Sales</title><p>Sales</p>";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function store() {
  const dir = mkdtempSync(join(tmpdir(), "page-changed-"));
  dirs.push(dir);
  const pages = new PublishedPages(dir);
  const frames: PageChangedFrame[] = [];
  pages.onVersion((pageId, version, published) => frames.push(pageVersionChanged(pageId, version, published)));
  return { pages, frames };
}

const ada: PageViewer = { principalId: "pr_ada", computerOwner: false };
const ben: PageViewer = { principalId: "pr_ben", computerOwner: false };
const deps = (pages: PublishedPages, extra: Partial<PageChangedAudienceDeps> = {}): PageChangedAudienceDeps => ({ pages, teamsOf: () => [], mayUseBot: () => false, ownerActive: () => true, ...extra });

describe("the page store raises page.changed", () => {
  it("for a bot's revision, the person's own edit and a publish, with the version and whether readers get it", () => {
    const { pages, frames } = store();
    const made = pages.propose({ ownerId: "pr_ada", botId: "bot1", threadId: "t1", title: "Sales", kind: "html", content: HTML });
    if (!("page" in made)) throw new Error("not made");
    const id = made.page.id;
    expect(frames).toEqual([pageVersionChanged(id, 1, false)]);
    pages.edit(id, { kind: "html", content: `${HTML}<p>mine</p>`, by: "pr_ada" });
    expect(frames.at(-1)).toEqual(pageVersionChanged(id, 2, false));
    pages.publish(id, { version: 2, access: "org", expiresAt: null, by: "pr_ada" });
    expect(frames.at(-1)).toEqual(pageVersionChanged(id, 2, true));
    // Keep updated: the bot's next version is the published one at once
    pages.setKeepUpdated(id, true, "pr_ada");
    pages.propose({ pageId: id, ownerId: "pr_ada", botId: "bot1", threadId: "t1", title: "Sales", kind: "html", content: `${HTML}<p>v3</p>` });
    expect(frames.at(-1)).toEqual(pageVersionChanged(id, 3, true));
    expect(frames.every((frame) => frame.kind === PAGE_CHANGED_FRAME)).toBe(true);
  });

  it("nothing for a refused proposal or a refused publish", () => {
    const { pages, frames } = store();
    expect("ok" in pages.propose({ pageId: "nopage00000001", ownerId: "pr_ada", botId: "bot1", threadId: "t1", title: "x", kind: "html", content: HTML })).toBe(true);
    expect("ok" in pages.publish("nopage00000001", { version: 1, access: "org", expiresAt: null })).toBe(true);
    expect(frames).toEqual([]);
  });
});

describe("who hears a page's frames: the people who may read it, two people", () => {
  function adaPage(access: "private" | "org" | "link", publish = true) {
    const { pages } = store();
    const made = pages.propose({ ownerId: "pr_ada", botId: "bot1", threadId: "t1", title: "Sales", kind: "html", content: HTML });
    if (!("page" in made)) throw new Error("not made");
    if (publish) pages.publish(made.page.id, { version: 1, access, expiresAt: null, by: "pr_ada" });
    return { pages, id: made.page.id };
  }

  it("a private page: its person hears everything, another person nothing", () => {
    const { pages, id } = adaPage("private");
    for (const frame of [pageVersionChanged(id, 2, false), pageVersionChanged(id, 1, true), pageDataChanged(id, { sources: ["sales"], audience: "pr_ada" })]) {
      expect(pageChangedFrameAllowed(frame, ada, deps(pages))).toBe(true);
      expect(pageChangedFrameAllowed(frame, ben, deps(pages))).toBe(false);
    }
  });

  it("a page shared with another person: they hear its published versions, never a proposal nor the person's data", () => {
    const { pages, id } = adaPage("private");
    pages.setInvites(id, { people: ["pr_ben"], teams: [] }, "pr_ada");
    expect(pageChangedFrameAllowed(pageVersionChanged(id, 1, true), ben, deps(pages))).toBe(true);
    expect(pageChangedFrameAllowed(pageVersionChanged(id, 2, false), ben, deps(pages))).toBe(false);
    expect(pageChangedFrameAllowed(pageDataChanged(id, { sources: ["sales"], audience: "pr_ada" }), ben, deps(pages))).toBe(false);
    // an editor works on it: every version
    pages.setEditors(id, ["pr_ben"], "pr_ada");
    expect(pageChangedFrameAllowed(pageVersionChanged(id, 2, false), ben, deps(pages))).toBe(true);
  });

  it("the organization: everyone signed in hears a published version; a page shared by link alone names nobody", () => {
    const org = adaPage("org");
    expect(pageChangedFrameAllowed(pageVersionChanged(org.id, 1, true), ben, deps(org.pages))).toBe(true);
    const link = adaPage("link");
    expect(pageChangedFrameAllowed(pageVersionChanged(link.id, 1, true), ben, deps(link.pages))).toBe(false);
    expect(pageChangedFrameAllowed(pageVersionChanged(link.id, 1, true), ada, deps(link.pages))).toBe(true);
  });

  it("nobody else once revoked, expired or its person gone; never a stream with no reader, nor another page", () => {
    const { pages, id } = adaPage("org");
    expect(pageChangedFrameAllowed(pageVersionChanged(id, 1, true), ben, deps(pages, { ownerActive: () => false }))).toBe(false);
    expect(pageChangedFrameAllowed(pageVersionChanged(id, 1, true), undefined, deps(pages))).toBe(false);
    expect(pageChangedFrameAllowed(pageVersionChanged("nopage00000001", 1, true), ada, deps(pages))).toBe(false);
    pages.revoke(id, "pr_ada");
    expect(pageChangedFrameAllowed(pageVersionChanged(id, 1, true), ben, deps(pages))).toBe(false);
    // any other frame passes this filter untouched
    expect(pageChangedFrameAllowed({ kind: "bot.tasks" }, ben, deps(pages))).toBe(true);
  });

  it("a one-person server: its owner hears their pages", () => {
    const { pages } = store();
    const made = pages.propose({ botId: "bot1", threadId: "t1", title: "Sales", kind: "html", content: HTML });
    if (!("page" in made)) throw new Error("not made");
    const owner: PageViewer = { computerOwner: true };
    expect(pageChangedFrameAllowed(pageVersionChanged(made.page.id, 1, false), owner, deps(pages))).toBe(true);
    expect(pageChangedFrameAllowed(pageDataChanged(made.page.id, { sources: ["sales"] }), owner, deps(pages))).toBe(true);
    expect(pageChangedFrameAllowed(pageVersionChanged(made.page.id, 1, false), { computerOwner: false }, deps(pages))).toBe(false);
  });
});

describe("the page's data schedule raises page.changed for its person", () => {
  it("one data frame when an interval run read the declared sources again", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const page = { id: "salesPage0001", ownerId: "pr_ada", botId: "bot1", status: "published", currentVersion: 1, expiresAt: null, dataRefresh: { enabled: true, intervalSeconds: 30, at: 0, waiting: false, error: "" } };
    const host = {
      IDENTITY: { kind: "perspicax" },
      localPrincipalId: () => "",
      sessions: { forPrincipal: () => [{ id: "s1", principalId: "pr_ada" }] },
      principals: { byId: () => ({}) },
      publishedPages: { list: () => [page], get: () => page, capabilities: () => ({ data: ["sales"] }), setDataRefresh: () => page },
      pageSources: { get: () => ({ read: async () => ({ rows: [] }) }) },
      pageDataApprovals: { allowed: () => true },
      pageLive: { people: () => [], data: () => {}, connector: () => {}, isOpen: () => false },
      customRules: { orgRules: () => [] },
      pageReaderConnectors: {},
      broadcast: (frame: Record<string, unknown>) => sent.push(frame),
    } as unknown as RefreshHost;
    const refresher = createPageDataRefreshHost(() => host).pageDataRefresh();
    try {
      await refresher.tick();
    } finally {
      refresher.stop();
    }
    expect(sent.map(parsePageChanged)).toEqual([pageDataChanged("salesPage0001", { sources: ["sales"], connectors: [], audience: "pr_ada" })]);
  });
});

describe("the live stream (/api/events) carries a page's frames to its readers only", () => {
  it("two people on one server: the page's person gets the frame, the other person and an admin who may not read it get nothing", () => {
    const { pages } = store();
    const made = pages.propose({ ownerId: "pr_ada", botId: "bot1", threadId: "t1", title: "Sales", kind: "html", content: HTML });
    if (!("page" in made)) throw new Error("not made");
    const host = {
      IDENTITY: { kind: "perspicax" }, STREAM_ID: "s", PHONE_TOOLS_FRAME: "phone.tools", DEVICE_SETTINGS_FRAME: "device-settings",
      peopleDmFrameAllowed: () => true, temporaryAgentFrame: () => false, viewerNotificationMuted: () => false,
      localPrincipalId: () => "", botTasksFrameAllowed: () => true, scopeChannelApproval: () => ({ action: "keep" }),
      approvalViewerOf: () => null, privateThreads: () => false,
      memberFrame: (_client: unknown, _seq: number, _payload: unknown, clientFrame: string) => clientFrame,
      publishedPageRouteDeps: deps(pages),
    };
    const sseFrameFor = createSseFrameFor(() => host);
    const payload = { ...pageVersionChanged(made.page.id, 2, false), seq: 1 };
    const frame = `data: ${JSON.stringify(payload)}\n\n`;
    const stream = (viewerId: string, admin = false) => ({ viewerId, approvalUserId: viewerId, admin, viewer: { kind: "member" }, pageReader: { principalId: viewerId, computerOwner: false } });
    expect(sseFrameFor(stream("pr_ada"), 1, payload, frame, frame)).toBe(frame);
    expect(sseFrameFor(stream("pr_ben"), 1, payload, frame, frame)).toBeNull();
    expect(sseFrameFor(stream("pr_ben", true), 1, payload, frame, frame)).toBeNull();
    // a stream with no page reader (a service) hears nothing either
    expect(sseFrameFor({ ...stream("pr_ada"), pageReader: null }, 1, payload, frame, frame)).toBeNull();
  });
});
