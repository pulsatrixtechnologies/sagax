// @vitest-environment happy-dom
// My apps, the full page the account menu opens: a back arrow and
// the title, then two sections of large cards. Not published yet holds the
// person's drafts and the samples (each marked "Sample"); Published holds what
// is online, or an empty state. A sample opens full size without a copy, Use
// as a start sends its copy and the new page lands beside the drafts; a page
// of the person keeps every control it had, under its card's "⋯" (Manage is
// a centred window, never a row under the grid). Connect
// apps > Pages only leads here (#6381, #6419). A press on a card of the
// person's own app opens it in place of the list, through the conversation's
// page surface and bar, and its X comes back to the list where it was left
// (M-20261207-004, M-20261207-006, D-20261207-004, D-20261207-005).
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { ApiError } = vi.hoisted(() => ({
  ApiError: class ApiError extends Error {
    status: number;
    body?: Record<string, unknown>;
    constructor(message: string, status: number, body?: Record<string, unknown>) {
      super(message);
      this.status = status;
      this.body = body;
    }
  },
}));

const calls: Array<{ path: string; init?: RequestInit }> = [];
const dispatch = vi.fn();
let storeDispatch = dispatch;
let myPages: unknown[] = [];
let samples: unknown[] = [];
let listBarrier: Promise<void> | undefined;
let repository: string | null;
let includeRecords: boolean;
let conflict: Record<string, unknown> | undefined;
let storeConfig: unknown = null;
let github: "connected" | "none" | undefined;
let pageError: string | null = null;
let keepWorks = false;
let deviceCode = false;
let connected = false;

vi.mock("@/state/store", () => ({
  api: vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (path === "/api/me/connections" && github) throw new ApiError("Not here", 404, { code: "not_organization" });
    if (path === "/api/me/connections") return { github: connected ? { state: "connected", login: "ada" } : deviceCode ? { state: "pending", deviceFlow: true, userCode: "ABCD-1234", verificationUri: "https://github.com/login/device", expiresAt: 1 } : { state: "none" } };
    if (path === "/api/me/github/device") { deviceCode = true; return {}; }
    if (path.startsWith("/api/pages/sync")) {
      if (init?.method === "PUT") {
        const next = JSON.parse(String(init.body)).repository;
        if (next !== null && !next.includes("/")) throw new ApiError("Bad", 400, { code: "bad_request" });
        repository = next;
      }
      if (path.endsWith("/retry") && connected) pageError = null;
      if (path.endsWith("/resolve") && keepWorks) {
        const kept = JSON.parse(String((conflict as { remote?: string }).remote ?? "null") || "null")?.title;
        myPages = (myPages as Array<{ id: string }>).map(entry => entry.id === conflict!.pageId && kept ? { ...entry, title: kept } : entry);
        conflict = undefined;
      } else if (path.endsWith("/resolve")) throw new ApiError("Changed", 409);
      return {
        repository, ...(github ? { github } : {}), pages: { livePage01: { synced: true, includeRecords } },
        states: Object.fromEntries((myPages as Array<{ id: string }>).map(({ id }) =>
          [id, { state: pageError ? "error" : conflict?.pageId === id ? "conflict" : "local", error: pageError }])),
        conflicts: conflict ? [conflict] : [],
      };
    }
    if (path === "/api/pages/policy") return { linkSharing: true, readerComments: true };
    if (path === "/api/pages/samples") return { samples };
    // the list asks for the one catalogue (D-20261209-036): former artifacts come in it
    if (path === "/api/pages?include=shared&catalog=1") { await listBarrier; return { catalog: true, pages: myPages }; }
    if (/^\/api\/bots\/bot1\/artifacts\/art_[\w-]+$/.test(path) && init?.method === "DELETE") return {};
    if (/^\/api\/bots\/bot1\/artifacts\/art_[\w-]+(\?versions=1)?$/.test(path)) return { artifact: { ...formerArtifact, html: "<p>Queue</p>" }, versions: [] };
    if (path === "/api/artifacts/watch") return { ok: true, watching: 1 };
    const one = /^\/api\/pages\/([\w-]+)$/.exec(path);
    if (one && !init?.method) return { page: (myPages as Array<{ id: string }>).find((entry) => entry.id === one[1]) };
    const version = /^\/api\/pages\/([\w-]+)\/versions\/(\d+)$/.exec(path);
    if (version) return { version: { previewPath: `/pages/preview/${version[1]}/${version[2]}` } };
    if (init?.method === "DELETE") return {};
    const patched = /^\/api\/pages\/([\w-]+)$/.exec(path);
    if (patched && init?.method === "PATCH") return { page: { ...(myPages as Array<{ id: string }>).find((entry) => entry.id === patched[1]), ...JSON.parse(String(init.body)) } };
    const copy = /^\/api\/pages\/samples\/([a-z0-9-]+)\/copy$/.exec(path);
    if (copy) return { page: { ...page(copy[1]!), status: "draft", currentVersion: null, versions: [{ n: 1, kind: "html", title: "Service desk (copy)", createdAt: 1, state: "proposed", bytes: 10, botId: "sample-service-desk", author: "person" }] } };
    throw new ApiError("unexpected", 500);
  }),
  useStore: () => ({ state: { groups: [], config: storeConfig, bots: [{ id: "bot1", name: "Atlas" }] }, dispatch: storeDispatch }),
  ApiError,
}));

// the rest of the module stays real: a former artifact opens in its own widget frame
vi.mock("./WidgetFrame", async (importOriginal) => ({ ...await importOriginal<typeof import("./WidgetFrame")>(), useWidgetTheme: () => ({ scheme: "light", css: "", tokens: {} }) }));
vi.mock("@/lib/open-page", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/open-page")>(), openPage: vi.fn() }));

vi.mock("@/lib/perspicax-org", () => ({ usePerspicaxOrg: () => null }));

import { openPage } from "@/lib/open-page";
import { UiCustomizeProvider, useUiCustomize } from "./ui-customize";
import { PublishedPagesSettings } from "./PublishedPages";
import { resetInstalledApps } from "@/lib/installed-apps";
import { pageTileLine, PublishedPagesPage } from "./PublishedPagesPage";
import { publishLiveFrame } from "@/lib/live-events";
import { pageVersionChanged } from "../../shared/page-changed";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `Page ${id}`, status: "published", access: "private", expiresAt: null, currentVersion: 1,
  botId: "bot1", threadId: "t1", createdAt: 1, updatedAt: 2, expired: false, versions: [], ...extra,
});

/** A widget saved before pages and artifacts became one thing, as the catalogue lists it. */
const formerArtifact = { id: "art_queue00001", botId: "bot1", threadId: "t1", title: "Queue overview", favorite: true, popped: false, createdAt: 1, updatedAt: 3, rev: 4, refresh: { state: "ok", failures: 0 } };
const formerPage = (extra: Record<string, unknown> = {}) => page(formerArtifact.id, {
  title: formerArtifact.title, status: "draft", currentVersion: null, updatedAt: 3, pinned: true,
  versions: [{ n: 2, kind: "html", title: "Queue", createdAt: 1, state: "proposed", bytes: 10, botId: "bot1" }, { n: 4, kind: "html", title: "Queue overview", createdAt: 3, state: "proposed", bytes: 12, botId: "bot1" }],
  artifact: { ...formerArtifact, ...extra },
});

let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  repository = "example/pages";
  includeRecords = false;
  github = undefined;
  pageError = null;
  keepWorks = false;
  deviceCode = false;
  connected = false;
  conflict = undefined;
  calls.length = 0;
  dispatch.mockClear();
  storeDispatch = vi.fn((...args: unknown[]) => dispatch(...args));
  vi.mocked(openPage).mockClear();
  myPages = [];
  storeConfig = null;
  listBarrier = undefined;
  samples = [
    { id: "sample-service-desk", title: "Service desk", summary: "A year of tickets.", kind: "html", bytes: 32000, previewPath: "/pages/preview/sample-service-desk/1", capabilities: null, state: {} },
    { id: "sample-later", title: "A later sample", summary: "Its own words, until the catalog has them.", kind: "html", bytes: 10, previewPath: "/somewhere/else", capabilities: { data: [], viewer: true, open: false, files: [] }, state: {} },
  ];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await act(async () => { await Promise.resolve(); });
};

const mount = async () => {
  act(() => root!.render(createElement(PublishedPagesPage)));
  await flush();
};
const section = (name: "unpublished" | "published") => host.querySelector(`[data-pages-section="${name}"]`)!;
const click = async (target: Element | null) => {
  act(() => (target as HTMLButtonElement).click());
  await flush();
};
/** Opens a card's "⋯" and returns its menu. */
const more = async (card: Element) => {
  await click(card.querySelector("[data-page-tile-more]"));
  return card.querySelector("[role=menu]")!;
};
const live = () => page("livePage01");
const draft = () => page("draftPage1", { status: "draft", currentVersion: null, updatedAt: Date.UTC(2026, 10, 20, 15), versions: [{ n: 3, kind: "html", title: "Draft", createdAt: 1, state: "proposed", bytes: 10, botId: "bot1" }] });

describe("the published pages page", () => {
  it.each([
    ["😀", "😁", ["😀", "😁"]],
    ["old word", "new ward", ["old", "word", "new", "ward"]],
    ["old\n".repeat(5000), "new\n".repeat(5000), ["old\n".repeat(5000), "new\n".repeat(5000)]],
    ["one " + "same ".repeat(250) + "two", "1 " + "same ".repeat(250) + "2", ["one", "two", "1", "2"]],
  ] as const)("keeps whole changes readable %#", async (local, remote, marks) => {
    myPages = [live()];
    conflict = { pageId: live().id, path: "page.md", local, remote };
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    expect(host.querySelectorAll("mark").length).toBe(marks.length);
    expect([...host.querySelectorAll("mark")].map(mark => mark.textContent)).toEqual(marks);
  });

  it.each(["page.md", "records.json", "meta.json"])("omits impossible choices for %s", async path => {
    myPages = [live()];
    const meta = path === "meta.json";
    conflict = { pageId: live().id, path, local: meta ? "{}" : null, remote: meta ? null : "edit" };
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    const detail = host.querySelector("[data-sync-detail]")!;
    expect(detail.textContent).not.toContain(meta ? "Keep deletion" : "Keep GitHub");
    expect(detail.textContent).toContain(meta ? "Recreate the file" : "Delete from GitHub");
  });

  it("explains repository and data changes before saving", async () => {
    myPages = [live()];
    conflict = { pageId: live().id, path: "meta.json", local: "{}", remote: '{"kind":"html"}' };
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    expect.soft(host.querySelector("[data-sync-detail]")?.textContent).toContain("title immediately");
    expect.soft(host.querySelector("[data-page-sync] ul")?.parentElement?.textContent).toContain("People with access");
    await click([...host.querySelectorAll("[data-page-sync] button")].find(el => el.textContent === "Edit")!);
    expect.soft(host.querySelector("input[name=repository]")?.getAttribute("placeholder")).toMatch(/.+\/.+/);
    expect.soft(host.querySelector("form")?.textContent).toContain("old repository");
  });

  it("withholds both obsolete choices immediately after excluding records", async () => {
    myPages = [live()];
    conflict = { pageId: live().id, path: "records.json", local: '{"items":{"a":1}}', remote: "{}" };
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    const detail = host.querySelector("[data-sync-detail]")!;
    expect(detail.textContent).not.toContain("Keep GitHub");
    expect(detail.textContent).not.toContain("Keep Sagax");
    expect(detail.textContent).toContain("Refresh versions");
  });

  it.each([null, "example/pages"])("offers GitHub connection before the first pass with %s", async repo => {
    myPages = [live()];
    repository = repo;
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    expect(host.querySelector("[data-my-github]")).toBeTruthy();
  });

  it.each(["none", "connected"] as const)("shows the whole screen on a one-person server (GitHub %s)", async state => {
    myPages = [live()];
    github = state;
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    const view = host.querySelector("[data-page-sync]")!;
    // The way in is connect_github, from a chat: the connection card of an
    // organization server would answer 404 here.
    expect(!!view.querySelector("[data-sync-ask-bot]")).toBe(state === "none");
    expect(view.textContent!.includes("Connect GitHub")).toBe(state === "none");
    expect(view.querySelector("[data-my-github]")).toBeNull();
    expect(calls.some(call => call.path === "/api/me/connections")).toBe(false);
    expect(view.querySelectorAll('[role="switch"]').length).toBeGreaterThan(0);
    expect(view.textContent).toContain("Sync all");
    expect(view.textContent).toContain("example/pages");
  });

  it("offers a retry after a disconnection on a one-person server", async () => {
    myPages = [live()];
    github = "none";
    pageError = "github_disconnected";
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    expect(host.querySelectorAll("[data-sync-ask-bot]")).toHaveLength(1);
    const detail = host.querySelector("[data-sync-detail]")!;
    expect(detail.querySelector("[data-my-github]")).toBeNull();
    expect([...detail.querySelectorAll("button")].some(button => button.textContent === "Retry" || button.textContent === "Try again")).toBe(true);
  });

  it("keeps the repository form, its error and the focus together", async () => {
    myPages = [live()];
    repository = "example/pages";
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    const edit = () => [...host.querySelectorAll<HTMLElement>("[data-page-sync] button")].find(el => el.textContent === "Edit")!;
    await click(edit());
    const input = host.querySelector<HTMLInputElement>("input[name=repository]")!;
    expect(document.activeElement).toBe(input);
    input.value = "wrong";
    await act(async () => { input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    expect(input.getAttribute("aria-describedby")).toContain("repo-problem");
    expect(input.form!.querySelector("[role=alert]")?.textContent).toContain("owner/repository");
    expect(host.querySelectorAll("[role=alert]")).toHaveLength(1);
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(host.querySelector("[data-page-sync]")).toBeTruthy();
    expect(document.activeElement).toBe(edit());
  });

  it("warns about records.json only while it is included", async () => {
    myPages = [live()];
    includeRecords = true;
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    expect(host.textContent).toContain("records.json");
  });

  it("puts the focus on the comparison opened from a card", async () => {
    myPages = [live()];
    await mount();
    const menu = await more(host.querySelector('[data-page-app="livePage01"]')!);
    await click([...menu.querySelectorAll("button")].find(node => node.textContent === "Compare versions")!);
    expect(document.activeElement?.textContent).toBe(live().title);
    expect(document.activeElement?.closest("[data-sync-detail]")).toBeTruthy();
  });

  it("keeps every part a full card within reach in Customize", async () => {
    myPages = [live()];
    let customize: ReturnType<typeof useUiCustomize>;
    const Probe = () => { customize = useUiCustomize(); return null; };
    act(() => root!.render(createElement(UiCustomizeProvider, null, createElement(Probe), createElement(PublishedPagesPage))));
    await flush();
    await click(host.querySelector("[data-sync-entry]"));
    act(() => customize.begin());
    for (const id of ["syncRepo", "syncList", "syncDetail", "syncOptions", "syncPage", "syncRecords"]) {
      const part = host.querySelector(`[data-ui-movable="${id}"]`)!;
      expect(part.className, id).toContain("rounded-2xl!");
      expect(part.className, id).not.toContain("inline-flex");
      expect(part.querySelector("[inert] [data-ui-movable-hide]"), id).toBeNull();
      expect(part.closest("[inert]"), id).toBeNull();
    }
    // a step moves the part that has the focus, not the one around it
    const parts = () => customize.draft.zones.library.order.filter(id => ["syncRepo", "syncList", "syncDetail", "syncOptions"].includes(id));
    act(() => { host.querySelector('[data-ui-movable="syncOptions"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); });
    expect(parts()).toEqual(["syncRepo", "syncList", "syncOptions", "syncDetail"]);
    // a card dropped on the comparison goes to its column; an inner card stays in it
    const drag = (from: string, to: string) => {
      const dataTransfer = new DataTransfer();
      for (const [type, id] of [["dragstart", from], ["dragover", to], ["drop", to], ["dragend", from]]) {
        act(() => { host.querySelector(`[data-ui-movable="${id}"]`)!.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer })); });
      }
      return [...host.querySelectorAll("[data-ui-movable^=sync]")].map(node => node.getAttribute("data-ui-movable")).filter(id => parts().includes(id!));
    };
    expect(drag("syncRepo", "syncDetail")).toEqual(["syncList", "syncOptions", "syncDetail", "syncRepo"]);
    expect(drag("syncDetail", "syncOptions")).toEqual(["syncList", "syncDetail", "syncOptions", "syncRepo"]);
    expect(drag("syncRepo", "syncOptions")).toEqual(["syncRepo", "syncList", "syncDetail", "syncOptions"]);
    await click(host.querySelector('[data-ui-movable-hide="syncDetail"]'));
    expect(host.querySelector("[data-sync-detail]")).toBeNull();
    act(() => customize.cancel());
  });

  it("opens on its title, never on the whole view", async () => {
    myPages = [live()];
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    expect(document.activeElement?.tagName).toBe("H1");
  });

  it("puts the focus on Edit after the first Save", async () => {
    myPages = [live()];
    repository = null;
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    const input = host.querySelector<HTMLInputElement>("input[name=repository]")!;
    input.focus();
    input.value = "example/pages";
    await act(async () => { input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    expect(document.activeElement?.textContent).toBe("Edit");
  });

  it.each(["Escape", "back"])("gives the focus back to the card's menu button (%s)", async way => {
    myPages = [live()];
    await mount();
    const menu = await more(host.querySelector('[data-page-app="livePage01"]')!);
    await click([...menu.querySelectorAll("button")].find(node => node.textContent === "Compare versions")!);
    if (way === "back") await click(host.querySelector("[data-sync-bar] button"));
    else await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await act(async () => { await new Promise(done => requestAnimationFrame(done)); });
    expect(document.activeElement).toBe(host.querySelector('[data-page-app="livePage01"] [data-page-tile-more]'));
  });

  it("keeps the focus on the card after Connect GitHub", async () => {
    myPages = [live()];
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    const connect = host.querySelector<HTMLElement>("[data-github-connect]")!;
    connect.focus();
    // a browser drops the focus of a disabled button
    act(() => { connect.click(); });
    connect.blur();
    await flush();
    expect(document.activeElement?.textContent).toBe("Copy code");
  });

  it("syncs again as soon as the account is reconnected from the error", async () => {
    myPages = [live()];
    pageError = "github_disconnected";
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    const detail = () => host.querySelector("[data-sync-detail]")!.textContent;
    await click(host.querySelector("[data-sync-detail] [data-github-connect]"));
    expect(detail()).toContain("Reconnect your account");
    connected = true;
    // the card asks again every two seconds while the code waits
    await act(async () => { await new Promise(done => setTimeout(done, 2100)); });
    await flush();
    expect(detail()).not.toContain("Reconnect your account");
    expect(calls.filter(call => call.path === "/api/pages/sync/retry")).toHaveLength(1);
  });

  it("opens both versions on the first change of a long file", async () => {
    myPages = [live()];
    const lines = "A line that did not change\n".repeat(200);
    conflict = { pageId: live().id, path: "page.md", local: lines + "End", remote: lines + "End, with more" };
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { top: this.matches("[data-sync-change]") ? 900 : 100 } as DOMRect;
    });
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    expect([...host.querySelectorAll("[data-sync-detail] pre")].map(box => box.scrollTop)).toEqual([752, 752]);
    rect.mockRestore();
  });

  it("shows a meta.json conflict in words, without its date", async () => {
    myPages = [live()];
    conflict = { pageId: live().id, path: "meta.json", local: '{"title":"List for Monday","kind":"markdown","updatedAt":1}', remote: '{"title":"List for Friday","kind":"presentation","updatedAt":2}' };
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    const fields = [...host.querySelectorAll("[data-sync-detail] dl")];
    expect(fields.map(list => [...list.querySelectorAll("dt, dd")].map(node => node.textContent))).toEqual([
      ["Title", "List for Monday", "Format", "Text (Markdown)"], ["Title", "List for Friday", "Format", "Presentation"],
    ]);
    expect(fields.map(list => [...list.querySelectorAll("mark")].map(mark => mark.textContent))).toEqual([["Monday", "Text (Markdown)"], ["Friday", "Presentation"]]);
  });

  it("says in a word that an entry is empty", async () => {
    myPages = [live()];
    conflict = { pageId: live().id, path: "meta.json", local: '{"title":"List","kind":"markdown"}', remote: '{"kind":"markdown"}' };
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    expect([...host.querySelectorAll("[data-sync-detail] dl")].map(list => list.querySelector("dd")!.textContent)).toEqual(["List", "Empty"]);
  });

  it.each([
    ["text that is not JSON", "broken {", ["broken {"]],
    ["an unknown format and one more entry", '{"title":"List","kind":"poster","author":"Ada"}', ["poster", "Ada"]],
  ])("stays readable with %s", async (_, remote, words) => {
    myPages = [live()];
    conflict = { pageId: live().id, path: "meta.json", local: '{"title":"List","kind":"markdown"}', remote };
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    const detail = host.querySelector("[data-sync-detail]")!;
    for (const word of words) expect(detail.textContent).toContain(word);
    expect(detail.querySelectorAll("mark").length).toBeGreaterThan(1);
  });

  it("shows the title kept from GitHub at once, and leads to the proposal", async () => {
    myPages = [live()];
    keepWorks = true;
    conflict = { pageId: live().id, path: "meta.json", local: '{"title":"Page livePage01","kind":"markdown"}', remote: '{"title":"Named on GitHub","kind":"html"}' };
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    await click([...host.querySelectorAll("[data-sync-detail] button")].find(node => node.textContent === "Keep GitHub")!);
    expect(host.querySelector("[data-sync-detail] h2")?.textContent).toBe("Named on GitHub");
    await click(host.querySelector("[data-sync-proposal]"));
    expect(host.querySelector('[data-my-apps-open-app="livePage01"]')).toBeTruthy();
  });

  it("gives the focus back after a switch", async () => {
    myPages = [live()];
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    const control = host.querySelector<HTMLElement>('[data-page-sync] [role="switch"]')!;
    control.focus();
    await click(control);
    expect(document.activeElement).toBe(control);
  });

  it.each([
    ["missing_document", '{"kind":"html"}', "document is missing", true],
    [undefined, '{"kind":"html"}', "its document wait in a proposal", false],
    [undefined, '{"kind":"presentation"}', "The format change waits", false],
    [undefined, '{"kind":"markdown"}', "applies its title immediately.", false],
  ] as const)("says what keeping GitHub does to the format (%s, %s)", async (blocked, remote, words, only) => {
    myPages = [live()];
    conflict = { pageId: live().id, path: "meta.json", local: '{"kind":"markdown"}', remote, blocked };
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    const text = host.querySelector("[data-sync-detail]")!.textContent!;
    expect(text).toContain(words);
    expect(text.includes("Keep GitHub")).toBe(!only);
    if (remote.includes("markdown")) expect(text).not.toContain("proposal");
  });

  it("compares both versions from a page menu and shows a stale choice instead of success", async () => {
    myPages = [draft(), live()];
    conflict = { pageId: live().id, folder: "guide", path: "page.md", revision: "v1", local: "Start at 15", remote: "Start at 16" };
    await mount();
    const menu = await more(host.querySelector('[data-page-app="livePage01"]')!);
    const switches = menu.querySelectorAll('[role="switch"]');
    expect(switches).toHaveLength(2);
    expect(switches[1].getAttribute("aria-checked")).toBe("false");
    await click(switches[1]);
    expect(calls).toContainEqual(expect.objectContaining({ path: "/api/pages/sync/livePage01",
      init: expect.objectContaining({ method: "PATCH", body: JSON.stringify({ includeRecords: true }) }) }));
    await click([...menu.querySelectorAll("button")].find(node => node.textContent === "Compare versions")!);
    const detail = host.querySelector("[data-sync-detail]")!;
    expect(detail.querySelector("h2")?.textContent).toBe(live().title);
    expect([...detail.querySelectorAll("pre")].map(pre => pre.textContent)).toEqual(["Start at 15", "Start at 16"]);
    expect([...detail.querySelectorAll("mark")].map(mark => mark.textContent)).toEqual(["15", "16"]);
    await click([...detail.querySelectorAll("button")].find(node => node.textContent === "Keep GitHub")!);
    const resolution = calls.find(call => call.path.endsWith("/resolve"))!;
    expect(resolution.path).toBe("/api/pages/sync/livePage01/resolve");
    expect(JSON.parse(String(resolution.init?.body))).toEqual({ revision: "v1", path: "page.md", side: "remote" });
    expect(host.querySelector("[role=alert]")?.textContent).toContain("The page changed");
    expect(host.querySelector("[data-sync-detail]")?.textContent).not.toContain("Synced");
    await click(host.querySelector("[role=alert] button"));
    expect(calls.filter(c => c.path.endsWith("/sync/retry") && c.init?.method === "POST")).toHaveLength(1);
  });

  it("explains what keeping a deleted file or empty records does before choosing", async () => {
    myPages = [live()];
    includeRecords = true;
    conflict = { pageId: live().id, folder: "guide", path: "records.json", revision: "v2", local: '{"rows":{"one":1}}', remote: null };
    await mount();
    await click(host.querySelector("[data-sync-entry]"));
    const detail = host.querySelector("[data-sync-detail]")!;
    expect(detail.textContent).toContain("Recreate the file on GitHub");
    expect(detail.textContent).toContain("Keep deletion");
    expect(detail.textContent).toContain("clears this page’s shared data");
    conflict = { ...conflict, remote: '{"rows":{}}' };
    act(() => publishLiveFrame(pageVersionChanged(live().id, 4, true)));
    await flush();
    expect(detail.textContent).toContain("Keep GitHub");
    expect(detail.textContent).toContain("clears this page’s shared data");
    conflict = { ...conflict, path: "page.md", remote: null };
    act(() => publishLiveFrame(pageVersionChanged(live().id, 5, true)));
    await flush();
    expect(detail.textContent).toContain("empty, unpublished version");
  });

  it("is a full page: a back arrow that returns to the conversation, the title, then its two sections", async () => {
    await mount();
    const header = host.querySelector("[data-published-pages-header]")!;
    expect(header.querySelector("h1")!.textContent).toBe("My apps");
    const back = header.querySelector("[data-page-back]") as HTMLButtonElement;
    expect(back.getAttribute("aria-label")).toBe("Back");
    expect([...host.querySelectorAll("[data-pages-section]")].map((entry) => [entry.getAttribute("data-pages-section"), entry.querySelector("h2")!.textContent]))
      .toEqual([["unpublished", "Not published yet"], ["published", "Published"]]);
    await click(back);
    expect(dispatch).toHaveBeenCalledWith({ type: "showChat" });
  });

  it("goes back on Escape", async () => {
    await mount();
    act(() => { host.querySelector("main")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(dispatch).toHaveBeenCalledWith({ type: "showChat" });
  });

  it("draws the drafts and the samples as cards of one grid, and what is online in Published", async () => {
    myPages = [live(), draft()];
    await mount();
    const first = section("unpublished");
    // the person's own work first, then the samples, in the same grid
    expect([...first.querySelectorAll("[data-page-tiles] > li")].map((card) => card.getAttribute("data-page-app") ?? card.getAttribute("data-page-sample")))
      .toEqual(["draftPage1", "sample-service-desk", "sample-later"]);
    expect(section("published").querySelector('[data-page-app="livePage01"]')).not.toBeNull();
    expect(first.querySelector('[data-page-app="livePage01"]')).toBeNull();
    // a card: a still preview of the page's shown version, its name, one line (its bot and its day), a "⋯"
    const card = first.querySelector('[data-page-app="draftPage1"]')!;
    const thumb = card.querySelector<HTMLImageElement>("img")!;
    expect(thumb.getAttribute("src")).toBe("/pages/preview/draftPage1/3/thumbnail?theme=light&appearance=application");
    expect(thumb.getAttribute("loading")).toBe("lazy");
    expect(thumb.getAttribute("decoding")).toBe("async");
    expect(thumb.alt).toBe("");
    expect(card.querySelector("iframe")).toBeNull();
    expect(calls.some((call) => call.path.includes("/versions/"))).toBe(false);
    act(() => { thumb.dispatchEvent(new Event("load")); });
    expect(card.querySelector("[data-page-thumb-unavailable]")).toBeNull();
    expect(card.querySelector("[data-page-tile-title]")!.textContent).toBe("Page draftPage1");
    expect(card.querySelector("[data-page-tile-line]")!.textContent).toBe(`Atlas · ${new Date(Date.UTC(2026, 10, 20, 15)).toLocaleDateString("en", { dateStyle: "medium" })}`);
    expect(card.querySelector("[data-page-tile-more]")!.getAttribute("aria-haspopup")).toBe("menu");
    // nothing is listed twice
    expect(host.querySelectorAll('[data-page-app="draftPage1"]')).toHaveLength(1);
  });

  it("shows received pages separately with a fixed preview, byline and only Open", async () => {
    const sharedAt = Date.UTC(2026, 10, 20, 15);
    const url = "https://sagax.example.com/pages/view/demo";
    myPages = [live(), draft(), page("sharedPage1", {
      title: "Workshop schedule", currentVersion: 3, sharedBy: "Ada", sharedAt, url,
    }), page("expiredPage1", { sharedBy: "Ada", expired: true })];
    await mount();
    const shared = host.querySelector('[data-pages-section="shared"]')!;
    const card = shared.querySelector('[data-page-app="sharedPage1"]')!;
    expect(shared.querySelector("h2")!.textContent).toBe("Shared");
    expect(card.querySelector("[data-page-tile-title]")!.textContent).toBe("Workshop schedule");
    expect(card.querySelector("[data-page-tile-line]")!.textContent).toContain("Shared by Ada");
    expect(card.querySelector("time")!.dateTime).toBe(new Date(sharedAt).toISOString());
    expect(card.querySelector("img")!.getAttribute("src")).toBe("/pages/preview/sharedPage1/3/thumbnail?theme=light&appearance=application");
    expect(host.querySelectorAll('[data-page-app="sharedPage1"]')).toHaveLength(1);
    expect(host.querySelector('[data-page-app="expiredPage1"]')).toBeNull();

    const open = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      await click(card.querySelector("[data-page-tile-open]"));
      const menu = await more(card);
      const actions = [...menu.querySelectorAll("[data-page-tile-action]")];
      expect(actions.map((button) => button.getAttribute("data-page-tile-action"))).toEqual(["open"]);
      await click(actions[0]!);
      expect(open.mock.calls).toEqual(Array.from({ length: 2 }, () => [url, "_blank", "noopener,noreferrer"]));
    } finally {
      open.mockRestore();
    }

    await act(async () => { root!.render(null); });
    myPages = [live()];
    let finish!: () => void;
    listBarrier = new Promise<void>((resolve) => { finish = resolve; });
    await act(async () => { root!.render(createElement(PublishedPagesPage)); });
    expect(section("published").querySelector('[data-page-app="livePage01"]')).not.toBeNull();
    expect(host.querySelector('[data-pages-section="shared"]')).toBeNull();
    await act(async () => { finish(); });
    expect(host.querySelector('[data-pages-section="shared"]')).toBeNull();
  });

  it("says who shared a page and what became of its link on the card's line", () => {
    const at = Date.UTC(2026, 10, 20, 15);
    const day = new Date(at).toLocaleDateString("en", { dateStyle: "medium" });
    expect(pageTileLine({ status: "draft", expired: false, updatedAt: at }, null)).toBe(day);
    expect(pageTileLine({ status: "published", expired: true, updatedAt: at, sharedBy: "Dana" }, "Atlas")).toBe(`Dana · Expired · ${day}`);
    expect(pageTileLine({ status: "revoked", expired: false, updatedAt: at }, "Atlas")).toBe(`Atlas · Revoked · ${day}`);
  });

  it("says so in Published while nothing is online", async () => {
    myPages = [draft()];
    await mount();
    expect(section("published").querySelector("[data-page-tiles]")).toBeNull();
    expect(section("published").textContent).toMatch(/Nothing is online yet/);
    expect(section("published").querySelector("svg")).not.toBeNull();
  });

  it("says so in Not published yet when no sample ships and nothing is drafted, and shows the drafts alone when there are some", async () => {
    samples = [];
    await mount();
    expect(section("unpublished").querySelector("[data-page-tiles]")).toBeNull();
    expect(section("unpublished").querySelector("[data-page-sample]")).toBeNull();
    expect(section("unpublished").textContent).toMatch(/Nothing here yet/);
    act(() => root?.unmount());
    root = createRoot(host);
    myPages = [draft()];
    await mount();
    expect([...section("unpublished").querySelectorAll("[data-page-tiles] > li")].map((card) => card.getAttribute("data-page-app"))).toEqual(["draftPage1"]);
    expect(section("unpublished").textContent).not.toMatch(/Nothing here yet/);
  });

  it("says what a sample declares in its open window, under the data note", async () => {
    samples = [{ id: "sample-later", title: "A later sample", summary: "Its own words.", kind: "html", bytes: 10, previewPath: "/pages/preview/sample-later/1", capabilities: { data: [], viewer: true, open: false, files: [] }, state: {} }];
    await mount();
    await click(host.querySelector('[data-page-sample="sample-later"] [data-page-tile-open]'));
    const caps = document.querySelector('[data-page-sample-window="sample-later"] [data-page-sample-note] [data-page-sample-caps]')!;
    expect(caps.textContent!.trim().length).toBeGreaterThan(0);
  });

  it("shows the session's tiles on return and refreshes the version in the background", async () => {
    myPages = [draft()];
    await mount();
    await act(async () => { root!.render(null); });
    myPages = [page("draftPage1", { title: "Updated project", currentVersion: 4 })];
    let release!: () => void;
    listBarrier = new Promise((resolve) => { release = resolve; });
    await act(async () => { root!.render(createElement(PublishedPagesPage)); });
    const image = () => host.querySelector('[data-page-app="draftPage1"] img')?.getAttribute("src");
    expect(image()).toBe("/pages/preview/draftPage1/3/thumbnail?theme=light&appearance=application");
    expect(host.querySelector('[data-page-sample="sample-service-desk"] img')).not.toBeNull();
    await act(async () => { release(); });
    expect(image()).toBe("/pages/preview/draftPage1/4/thumbnail?theme=light&appearance=application");
    expect(calls.filter((call) => call.path === "/api/pages?include=shared&catalog=1")).toHaveLength(2);
    expect(calls.filter((call) => call.path === "/api/pages/samples")).toHaveLength(2);
    expect(host.querySelector("[data-my-apps-list] iframe")).toBeNull();
  });

  it("marks each sample Sample, with a still image of its own preview, with Open and Use as a start under its \"⋯\"", async () => {
    await mount();
    const card = host.querySelector('[data-page-sample="sample-service-desk"]')!;
    expect(card.querySelector("[data-page-tile-title]")!.textContent).toBe("Service desk");
    expect(card.querySelector("[data-page-tile-line] [data-page-sample-mark]")!.textContent).toBe("Sample");
    // a sample has no day: its line is the mark alone, no separator left over
    expect(card.querySelector("[data-page-tile-line]")!.textContent).toBe("Sample");
    const thumb = card.querySelector<HTMLImageElement>("img")!;
    expect(thumb.getAttribute("src")).toBe("/pages/preview/sample-service-desk/1/thumbnail?theme=light");
    act(() => { thumb.dispatchEvent(new Event("error")); });
    expect(card.querySelector("img, iframe")).toBeNull();
    expect(card.querySelector("[data-page-thumb-unavailable]")).not.toBeNull();
    expect(card.querySelector<HTMLButtonElement>("[data-page-tile-open]")!.disabled).toBe(false);
    const menu = await more(card);
    expect([...menu.querySelectorAll("[role=menuitem]")].map((item) => item.textContent)).toEqual(["Open", "Use as a start"]);
    // nothing is copied or published by looking at the page
    expect(calls.every((call) => call.init?.method !== "POST")).toBe(true);
    // an address that is not a preview address is never framed; a sample the
    // catalog does not know reads in its own words
    const later = host.querySelector('[data-page-sample="sample-later"]')!;
    expect(later.querySelector("iframe")).toBeNull();
    expect(later.querySelector("[data-page-thumb-unavailable]")).not.toBeNull();
    expect(later.textContent).toContain("A later sample");
    expect((later.querySelector("[data-page-tile-open]") as HTMLButtonElement).disabled).toBe(true);
    expect(((await more(later)).querySelector("[data-page-sample-open]") as HTMLButtonElement).disabled).toBe(true);
  });

  it("opens a sample full size without a copy, with what it is and its data note, and Escape closes it without leaving the page", async () => {
    await mount();
    await click(host.querySelector('[data-page-sample="sample-service-desk"] [data-page-tile-open]'));
    const opened = document.querySelector('[data-page-sample-window="sample-service-desk"]')!;
    // M-20261208-107: the app stage covers the gallery without a modal.
    expect(opened.getAttribute("role")).toBe("region");
    expect(opened.classList.contains("window-no-drag")).toBe(true);
    const toolbar = opened.querySelector(":scope > .window-drag");
    expect(toolbar?.querySelectorAll("button")).toHaveLength(2);
    expect(toolbar?.querySelector("[data-page-sample-start]")).not.toBeNull();
    expect(toolbar?.querySelector("iframe")).toBeNull();
    expect(host.querySelector("[data-my-apps-list]")!.hasAttribute("inert")).toBe(true);
    const frame = opened.querySelector("iframe[data-page-viewer-frame]") as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe("/pages/preview/sample-service-desk/1?bare=1&theme=light");
    expect(opened.textContent).toContain("A year of tickets");
    expect(opened.querySelector("[data-page-sample-note]")!.textContent).toMatch(/Sample data/);
    expect(opened.querySelector("[data-page-sample-start]")!.textContent).toBe("Use as a start");
    expect(calls.every((call) => call.init?.method !== "POST")).toBe(true);
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })); });
    await flush();
    expect(document.querySelector("[data-page-sample-window]")).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("Use as a start sends the sample's copy, which lands beside the drafts, from the card or from the open sample", async () => {
    await mount();
    const card = host.querySelector('[data-page-sample="sample-service-desk"]')!;
    await click((await more(card)).querySelector("[data-page-sample-copy]"));
    const copy = calls.find((call) => call.init?.method === "POST");
    expect(copy!.path).toBe("/api/pages/samples/sample-service-desk/copy");
    expect(section("unpublished").querySelector('[data-page-app="sample-service-desk"]')).not.toBeNull();
    expect(section("unpublished").querySelector("[data-page-sample-done]")!.textContent).toMatch(/Your copy is in Not published yet/);

    await click(card.querySelector("[data-page-tile-open]"));
    await click(document.querySelector("[data-page-sample-start]"));
    expect(calls.filter((call) => call.init?.method === "POST")).toHaveLength(2);
    // the open sample closes on the copy: the person is back on their pages
    expect(document.querySelector("[data-page-sample-window]")).toBeNull();
  });

  it("keeps every control of a person's page under its \"⋯\": Open, Share, Manage, Delete", async () => {
    myPages = [live(), draft()];
    await mount();
    const card = host.querySelector('[data-page-app="draftPage1"]')!;
    const menu = await more(card);
    expect([...menu.querySelectorAll("[role=menuitem]")].map((item) => item.textContent)).toEqual(["Open", "Share…", "Manage", "Compare versions", "Delete"]);
    // Open, like a press on the card, opens the app in place of the list
    await click(menu.querySelector('[data-page-tile-action="open"]'));
    expect(host.querySelector('[data-my-apps-open-app="draftPage1"] [data-page-surface="draftPage1"]')).not.toBeNull();
    await click(host.querySelector("[data-page-close]"));
    expect(host.querySelector("[data-my-apps-open-app]")).toBeNull();
    expect(openPage).not.toHaveBeenCalled();

    // Manage opens the page's window, centred over the app: its name and its
    // state, who sees it, the bot's switch, its versions, Delete. No row
    // under a grid any more.
    const moreButton = card.querySelector("[data-page-tile-more]") as HTMLButtonElement;
    await click((await more(card)).querySelector('[data-page-tile-action="manage"]'));
    const dialog = document.querySelector('[role=dialog][data-page-manage="draftPage1"]') as HTMLElement;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)!.textContent).toBe("Page draftPage1");
    expect(dialog.querySelector("[data-page-manage-status]")!.textContent).toBe("Not published");
    expect(dialog.querySelector("[role=switch]")!.getAttribute("aria-checked")).toBe("false");
    expect(dialog.textContent).toMatch(/The bot keeps this app up to date/);
    expect(dialog.textContent).toMatch(/Versions \(1\)/);
    expect(dialog.querySelector("[data-page-manage-pin]")!.textContent).toBe("Pin");
    expect(dialog.querySelector("[data-page-manage-delete]")!.textContent).toBe("Delete");
    expect(dialog.querySelector("[data-page-share]")).not.toBeNull();
    // no repeats: one Share button, and the state said once, in the header badge
    expect([...dialog.querySelectorAll("button")].filter((button) => (button.textContent ?? "").startsWith("Share"))).toHaveLength(1);
    expect(dialog.textContent!.split("Not published").length - 1).toBe(1);
    expect(dialog.querySelector("[data-dialog-close]")).not.toBeNull();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(host.querySelector("[data-page-manage], [data-published-page]")).toBeNull();
    expect(document.querySelectorAll("[data-page-manage]")).toHaveLength(1);
    // the switch writes the page
    await click(dialog.querySelector("[role=switch]"));
    expect(calls.find((call) => call.init?.method === "PATCH")).toEqual({ path: "/api/pages/draftPage1", init: { method: "PATCH", body: JSON.stringify({ keepUpdated: true }) } });
    expect(document.querySelector("[data-page-manage] [role=switch]")!.getAttribute("aria-checked")).toBe("true");
    // Share, from the window, is the one Share popover over it; Escape closes it alone
    await click(document.querySelector("[data-page-manage] [data-page-share]"));
    expect(document.querySelector('[data-page-share-layer="draftPage1"] [data-page-share-popover="draftPage1"]')).not.toBeNull();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await flush();
    expect(document.querySelector("[data-page-share-layer]")).toBeNull();
    expect(document.querySelector("[data-page-manage]")).not.toBeNull();
    // Escape closes the window without leaving the page, and the focus is back on the card's "⋯"
    act(() => { document.querySelector("[data-page-manage]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await flush();
    expect(document.querySelector("[data-page-manage]")).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(moreButton);
    // a press on the dimmed layer closes it too; a press in the window does not
    await click((await more(card)).querySelector('[data-page-tile-action="manage"]'));
    act(() => { document.querySelector("[data-page-manage]")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    await flush();
    expect(document.querySelector("[data-page-manage]")).not.toBeNull();
    act(() => { document.querySelector("[data-dialog-layer]")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    await flush();
    expect(document.querySelector("[data-page-manage]")).toBeNull();
    // Open, the window's main action, still opens the page in a window of
    // its own (the Manage window is unchanged, D-20261207-004) and closes
    await click((await more(card)).querySelector('[data-page-tile-action="manage"]'));
    await click(document.querySelector("[data-page-manage] [data-page-open]"));
    expect(openPage).toHaveBeenCalledWith({ pageId: "draftPage1", botId: "bot1", threadId: "t1", title: "Page draftPage1" }, "window");
    expect(openPage).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-page-manage]")).toBeNull();

    // Share, from the card, is the Share popover alone
    await click((await more(card)).querySelector('[data-page-tile-action="share"]'));
    expect(document.querySelector('[data-page-share-layer="draftPage1"]')).not.toBeNull();
    expect(document.querySelector("[data-page-manage]")).toBeNull();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await flush();
    expect(document.querySelector("[data-page-share-layer]")).toBeNull();

    // Delete asks first, in the window, and the card leaves with the page
    await click((await more(card)).querySelector('[data-page-tile-action="delete"]'));
    const asked = document.querySelector('[data-page-manage="draftPage1"] [data-page-manage-confirm]')!;
    expect(asked.textContent).toMatch(/Delete this app and all its versions\?/);
    expect(calls.every((call) => call.init?.method !== "DELETE")).toBe(true);
    await click(asked.querySelector("[data-page-manage-delete-confirm]"));
    expect(calls.find((call) => call.init?.method === "DELETE")!.path).toBe("/api/pages/draftPage1");
    expect(host.querySelector('[data-page-app="draftPage1"]')).toBeNull();
    expect(document.querySelector("[data-page-manage]")).toBeNull();
  });

  it("opens an app in place of the list, with the conversation's page bar, and its X comes back to the list where it was left", async () => {
    myPages = [draft(), live()];
    await mount();
    const body = host.querySelector<HTMLElement>("[data-published-pages-body]")!;
    body.scrollTop = 180;
    const opener = host.querySelector<HTMLButtonElement>('[data-page-app="livePage01"] [data-page-tile-open]')!;
    await click(opener);
    // the main area, not a window: the same surface the conversation draws
    const opened = host.querySelector<HTMLElement>('[data-my-apps-open-app="livePage01"]')!;
    expect(opened.querySelector('[data-page-surface="livePage01"]')).not.toBeNull();
    expect(openPage).not.toHaveBeenCalled();
    expect(document.querySelector("[role=dialog]")).toBeNull();
    // the list stays mounted under it, out of reach
    expect(host.querySelector("[data-my-apps-list]")!.hasAttribute("inert")).toBe(true);
    expect(body.isConnected).toBe(true);
    // the conversation's bar: title, Options and Close.
    // Download is a row of ⋯, not an icon (M-20261207-079). What needs the
    // conversation it was opened from is not drawn (hidden, not greyed).
    expect(opened.querySelector("[data-page-title]")!.textContent).toBe("Page livePage01");
    for (const control of ["[data-page-close]", "[data-page-more]"]) {
      expect(opened.querySelector(control), control).not.toBeNull();
    }
    expect(opened.querySelector("[data-page-download]")).toBeNull();
    expect(opened.querySelector("[data-page-chat-toggle], [data-composer-dock], [data-page-stage-chat]")).toBeNull();
    // the X says where it goes
    expect(opened.querySelector("[data-page-close]")!.getAttribute("aria-label")).toBe("Back to My apps");
    // ⋯ holds the conversation's entries, Open in a window included
    await click(opened.querySelector("[data-page-more] button, button[data-page-more]"));
    const items = [...document.querySelectorAll("[role=menu] [role=menuitem], [role=menu] [role=menuitemcheckbox]")].map((item) => item.textContent);
    // D-20261211-020: the pin moved into Options. With only a current version number,
    // Share works, but source, editing and download need the version record.
    expect(items).toContain("Open in a window");
    expect(document.querySelector("[data-page-share]")).not.toBeNull();
    expect(document.querySelector("[data-page-pin-bar]")).not.toBeNull();
    expect(document.querySelector("[data-page-download-item], [data-page-edit], [data-page-chat-toggle]")).toBeNull();
    await click(document.querySelector("[data-page-open-window]"));
    expect(openPage).toHaveBeenCalledWith({ pageId: "livePage01", botId: "bot1", threadId: "t1", title: "Page livePage01" }, "window");
    expect(host.querySelector('[data-my-apps-open-app="livePage01"]')).not.toBeNull();

    // X: back to the list, at the same place, the focus on the card; never to the chat
    await click(opened.querySelector("[data-page-close]"));
    await act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))); });
    expect(host.querySelector("[data-my-apps-open-app]")).toBeNull();
    expect(host.querySelector("[data-my-apps-list]")!.hasAttribute("inert")).toBe(false);
    expect(host.querySelector("[data-published-pages-body]")).toBe(body);
    expect(body.scrollTop).toBe(180);
    expect(document.activeElement).toBe(opener);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("Escape over an open app comes back to the list, as over a conversation; Cmd+[ does nothing there", async () => {
    myPages = [live()];
    await mount();
    await click(host.querySelector('[data-page-app="livePage01"] [data-page-tile-open]'));
    expect(host.querySelector("[data-my-apps-open-app]")).not.toBeNull();
    // Cmd/Ctrl+[ over the page does what it does over a conversation's page: nothing
    act(() => { host.querySelector("[data-page-close]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "[", code: "BracketLeft", metaKey: true, ctrlKey: true, bubbles: true, cancelable: true })); });
    await flush();
    expect(host.querySelector("[data-my-apps-open-app]")).not.toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
    // Escape closes the app only
    act(() => { host.querySelector("[data-page-close]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await flush();
    expect(host.querySelector("[data-my-apps-open-app]")).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
    // then Escape leaves the page, as before
    act(() => { host.querySelector("main")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(dispatch).toHaveBeenCalledWith({ type: "showChat" });
  });

  it("an app open from My apps draws the bot's next version when it arrives, as its own window did, with the conversation's bar", async () => {
    {
      const version = (n: number) => ({ n, kind: "html", title: "Report", createdAt: n, state: "published", bytes: 10, botId: "bot1" });
      myPages = [page("livePage01", { versions: [version(1)] })];
      await mount();
      await click(host.querySelector('[data-page-app="livePage01"] [data-page-tile-open]'));
      const frame = () => host.querySelector('[data-my-apps-open-app="livePage01"] [data-page-viewer-frame]')!.getAttribute("src");
      expect(frame()).toContain("/pages/preview/livePage01/1");
      // a version is on screen: Download is one row of ⋯, the pin is another (D-20261211-020)
      await click(host.querySelector("[data-page-more] button, button[data-page-more]"));
      const items = [...document.querySelectorAll("[role=menu] [role=menuitem], [role=menu] [role=menuitemcheckbox]")].map((item) => item.textContent);
      expect(items.filter((text) => text === "Download")).toEqual(["Download"]);
      expect(document.querySelectorAll("[data-page-pin-bar]")).toHaveLength(1);
      expect(host.querySelector("[data-page-download]")).toBeNull();

      // the bot writes version 2 while the app is open: drawn in place as the
      // app's live stream says so (D-20261210-026), no timer
      myPages = [page("livePage01", { currentVersion: 2, versions: [version(1), version(2)] })];
      await act(async () => { publishLiveFrame(pageVersionChanged("livePage01", 2, true)); });
      await flush();
      expect(frame()).toContain("/pages/preview/livePage01/2");
      // no last-refresh line: the bar is the conversation's (D-20261207-005)
      expect(host.querySelector("[data-page-refreshed]")).toBeNull();
    }
  });

  it("opens a draft the same way, and a sample on the same stage as an app, over the list", async () => {
    myPages = [draft()];
    await mount();
    await click(host.querySelector('[data-page-app="draftPage1"] [data-page-tile-open]'));
    expect(host.querySelector('[data-my-apps-open-app="draftPage1"] [data-page-surface="draftPage1"]')).not.toBeNull();
    await click(host.querySelector("[data-page-close]"));
    // the sample shares the app's open state, so closing the app first must
    // not consume the focus return the sample's X owes its own card (#6944)
    expect(host.querySelector('[data-page-sample="sample-service-desk"] [data-page-tile-open]')).not.toBeNull();
    await click(host.querySelector('[data-page-sample="sample-service-desk"] [data-page-tile-open]'));
    expect(document.querySelector('[data-page-sample-window="sample-service-desk"]')).not.toBeNull();
    expect(host.querySelector("[data-my-apps-open-app]")).toBeNull();
    // and the sample's X gives the focus back to the sample's card
    await click(document.querySelector('[data-page-sample-window="sample-service-desk"] button'));
    await act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))); });
    expect(document.querySelector('[data-page-sample-window]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-page-sample="sample-service-desk"] [data-page-tile-open]'));
  });

  it("installs an app on this computer from its \"⋯\" and its Manage window where the desktop app can, and says so on its card (#6601)", async () => {
    const installed: Array<{ appId: string; title: string }> = [];
    const asked: string[] = [];
    window.ogb = { installedApps: {
      list: async () => [...installed],
      install: async (app: { appId: string; title: string }) => { asked.push(`install ${app.appId} ${app.title}`); installed.push(app); return app; },
      uninstall: async ({ appId }: { appId: string }) => { asked.push(`uninstall ${appId}`); installed.splice(installed.findIndex((app) => app.appId === appId), 1); return true; },
    } } as unknown as Window["ogb"];
    try {
      myPages = [live(), draft()];
      await mount();
      const card = host.querySelector('[data-page-app="draftPage1"]')!;
      const line = () => card.querySelector("[data-page-tile-line]")!.textContent;
      expect(line()).not.toMatch(/Installed on this computer/);
      const menu = await more(card);
      expect([...menu.querySelectorAll("[role=menuitem]")].map((item) => item.textContent)).toEqual(["Open", "Share…", "Manage", "Install on this computer", "Compare versions", "Delete"]);
      await click(menu.querySelector('[data-page-tile-action="install"]'));
      expect(asked).toEqual(["install draftPage1 Page draftPage1"]);
      expect(line()).toMatch(/Installed on this computer/);
      // the Manage window says it too, and Uninstall removes only that entry
      await click((await more(card)).querySelector('[data-page-tile-action="manage"]'));
      const row = document.querySelector("[data-page-manage] [data-page-manage-install]")!;
      expect(row.textContent).toMatch(/In Applications and Launchpad/);
      await click(row.querySelector('[data-page-manage-install-toggle="uninstall"]'));
      expect(asked).toEqual(["install draftPage1 Page draftPage1", "uninstall draftPage1"]);
      expect(calls.some((call) => call.init?.method === "DELETE" || call.init?.method === "PATCH")).toBe(false);
      expect(document.querySelector('[data-page-manage] [data-page-manage-install-toggle="install"]')!.textContent).toBe("Install on this computer");
      expect(line()).not.toMatch(/Installed on this computer/);
    } finally {
      window.ogb = undefined;
      resetInstalledApps();
    }
  });

  // Windows puts the launcher in the Start menu, macOS in Applications and
  // Launchpad, Linux in the person's applications menu: the Manage window
  // names the right place on each (#6604, #6605).
  it.each([
    ["win32", /Adds this app to the Start menu/, /In the Start menu/, /Applications|Launchpad/],
    ["darwin", /Adds this app to Applications and Launchpad/, /In Applications and Launchpad/, /Start menu/],
    ["linux", /Adds this app to your applications menu/, /In your applications menu/, /Start menu|Launchpad/],
  ] as const)("names where the app goes on %s in its Manage window", async (platform, installHint, installedHint, elsewhere) => {
    const installed: Array<{ appId: string; title: string }> = [];
    window.ogb = { platform, installedApps: {
      list: async () => [...installed],
      install: async (app: { appId: string; title: string }) => { installed.push(app); return app; },
      uninstall: async () => true,
    } } as unknown as Window["ogb"];
    try {
      myPages = [draft()];
      await mount();
      await click((await more(host.querySelector('[data-page-app="draftPage1"]')!)).querySelector('[data-page-tile-action="manage"]'));
      const row = () => document.querySelector("[data-page-manage] [data-page-manage-install]")!.textContent;
      expect(row()).toMatch(installHint);
      expect(row()).not.toMatch(elsewhere);
      await click(document.querySelector('[data-page-manage] [data-page-manage-install-toggle="install"]'));
      expect(row()).toMatch(installedHint);
      expect(row()).not.toMatch(elsewhere);
    } finally {
      window.ogb = undefined;
      resetInstalledApps();
    }
  });

  it("does not show Install on this computer where the desktop app cannot install an app", async () => {
    myPages = [draft()];
    await mount();
    const card = host.querySelector('[data-page-app="draftPage1"]')!;
    const menu = await more(card);
    expect(menu.querySelector('[data-page-tile-action="install"], [data-page-tile-action="uninstall"]')).toBeNull();
    await click(menu.querySelector('[data-page-tile-action="manage"]'));
    expect(document.querySelector("[data-page-manage] [data-page-manage-install]")).toBeNull();
  });

  it("offers no sharing, audience or bot switch for a page kept to its conversation", async () => {
    myPages = [page("draftPage1", { status: "draft", currentVersion: null, conversationOnly: true })];
    await mount();
    const menu = await more(host.querySelector('[data-page-app="draftPage1"]')!);
    expect([...menu.querySelectorAll("[role=menuitem]")].map((item) => item.textContent)).toEqual(["Open", "Manage", "Delete"]);
    await click(menu.querySelector('[data-page-tile-action="manage"]'));
    const dialog = document.querySelector('[role=dialog][data-page-manage="draftPage1"]') as HTMLElement;
    expect(dialog.querySelector("[data-page-share], [role=switch]")).toBeNull();
    expect(dialog.querySelector("[data-page-manage-versions]")).not.toBeNull();
    expect(dialog.querySelector("[data-page-manage-delete]")).not.toBeNull();
  });
});

describe("a former artifact in My apps (D-20261209-036)", () => {
  const cards = () => host.querySelectorAll(`[data-page-app="${formerArtifact.id}"]`);

  it("is listed once among the person's apps, not published, with a still of its own frame", async () => {
    myPages = [live(), draft(), formerPage()];
    await mount();
    expect(cards()).toHaveLength(1);
    const card = section("unpublished").querySelector(`[data-page-app="${formerArtifact.id}"]`)!;
    expect(section("published").querySelector(`[data-page-app="${formerArtifact.id}"]`)).toBeNull();
    expect(card.querySelector("[data-page-tile-title]")!.textContent).toBe("Queue overview");
    expect(card.querySelector("[data-page-tile-line]")!.textContent).toContain("Atlas");
    // the still is the artifact's own, behind the artifact's own checks
    expect(card.querySelector<HTMLImageElement>("img")!.getAttribute("src")).toBe("/api/bots/bot1/artifacts/art_queue00001/thumbnail?v=4&theme=light");
    // one list was read: the catalogue
    expect(calls.filter((call) => call.path.startsWith("/api/pages?"))).toHaveLength(1);
    expect(calls.some((call) => call.path === "/api/artifacts")).toBe(false);
    // what it had before: Open and Delete
    expect([...(await more(card)).querySelectorAll("[role=menuitem]")].map((item) => item.textContent)).toEqual(["Open", "Delete"]);
  });

  // D-20261211-001: it opens in the page reader like any page: the page's own
  // preview frame, Share, its versions in « ⋯ », its refresh state. Its former
  // surface (the artifact's own frame, its favorite drawn as the bar's pin, its
  // version list read from the artifact route) left with that surface: the
  // reader's pin is the bar pin of any page, its Library pin stays the row's.
  it("opens in place of the list in the page reader, like any page, with Share, its versions and its state", async () => {
    myPages = [formerPage()];
    await mount();
    await click(host.querySelector(`[data-page-app="${formerArtifact.id}"] [data-page-tile-open]`));
    const opened = host.querySelector<HTMLElement>(`[data-my-apps-open-app="${formerArtifact.id}"]`)!;
    expect(opened.querySelector("[data-page-surface]")).not.toBeNull();
    expect(opened.querySelector("iframe[data-page-viewer-frame]")!.getAttribute("src")).toContain(`/pages/preview/${formerArtifact.id}/4`);
    expect(opened.querySelector("[data-artifact-frame]")).toBeNull();
    await click(opened.querySelector("[data-page-more]"));
    expect(document.querySelector("[data-page-share]")).not.toBeNull();
    expect(opened.querySelector("[data-page-more]")).not.toBeNull();
    expect(opened.querySelector("[data-page-source-state]")).not.toBeNull();
    expect(host.querySelector("[data-my-apps-list]")!.hasAttribute("inert")).toBe(true);
    expect(openPage).not.toHaveBeenCalled();
    await click(opened.querySelector("[data-page-close]"));
    expect(host.querySelector("[data-my-apps-open-app]")).toBeNull();
    expect(cards()).toHaveLength(1);
  });

  it("is deleted through the artifact's own route, after the question, and leaves the list", async () => {
    myPages = [formerPage(), draft()];
    await mount();
    await click((await more(host.querySelector(`[data-page-app="${formerArtifact.id}"]`)!)).querySelector('[data-page-tile-action="delete"]'));
    const dialog = document.querySelector<HTMLElement>("[role=dialog], [role=alertdialog]")!;
    expect(dialog.textContent).toContain("Delete this app?");
    expect(dialog.textContent).not.toMatch(/artifact/i);
    expect(calls.some((call) => call.init?.method === "DELETE")).toBe(false);
    await click([...dialog.querySelectorAll("button")].find((button) => button.textContent === "Delete")!);
    expect(calls.filter((call) => call.init?.method === "DELETE").map((call) => call.path)).toEqual([`/api/bots/bot1/artifacts/${formerArtifact.id}`]);
    expect(cards()).toHaveLength(0);
    expect(host.querySelector('[data-page-app="draftPage1"]')).not.toBeNull();
  });

  it("stays out of My apps when another person asked the bot for it", async () => {
    storeConfig = { viewer: { principalId: "pr_ada" } };
    myPages = [formerPage({ ownerPrincipalId: "pr_bo" }), draft()];
    await mount();
    expect(cards()).toHaveLength(0);
    expect(host.querySelector('[data-page-app="draftPage1"]')).not.toBeNull();
    act(() => root?.unmount());
    root = createRoot(host);
    storeConfig = { viewer: { principalId: "PR_Bo" } };
    await mount();
    expect(cards()).toHaveLength(1);
  });
});

describe("Connections > Pages", () => {
  it("lists no page and no sample any more: one line and the way to the page", async () => {
    myPages = [live()];
    act(() => root!.render(createElement(PublishedPagesSettings, { personal: true })));
    await flush();
    expect(host.querySelector("[data-page-sample], [data-page-app], [data-published-page]")).toBeNull();
    expect(calls).toEqual([]);
    await click(host.querySelector("[data-pages-open-page]"));
    expect(dispatch).toHaveBeenCalledWith({ type: "showPublishedPages" });
  });
});
