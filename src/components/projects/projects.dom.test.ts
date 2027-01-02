// @vitest-environment happy-dom
// Projects (M-20261216-012), the interface lots, on the real store:
//   P6  the sidebar's Projects section (D-20261216-053 A) and the grey place
//       line (D-20261216-037), nothing at all while the switch is off;
//   P7  the Projects page (D-20261216-054 A) and New project
//       (D-20261216-055 A): the person's own bots only, impossible places hidden;
//   P8  a project's page (D-20261216-056 A): its own conversations only, and
//       starting one makes a thread in the project, never a stream topic;
//   P9  the Instructions and Files cards: saved by the project's routes,
//       the budget said and enforced;
//   P10 a project's conversation (D-20261216-057 A, D-20261216-058 B): its
//       header says "Nimbus ›", it opens on its own with one conversation,
//       and the thread menu says "Move to a project".
import { barButton, drag, key, press, touch } from "../ui-customize/customize-driver.fixture";
import type { ZoneId } from "@/lib/ui-layout/types";
import { act, createElement, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Action, Bot } from "@/state/store";
import type { UiCustomizeApi } from "../ui-customize/UiCustomizeMode";
import { projectPresentation } from "@/lib/project-presentation";
import { setLocale } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let listingStatus = 200;
let hostLabel = "Sagax";
vi.mock("../DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("../DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other", label: hostLabel, homeDir: "/Users/ada" }, localComputer: { available: false, reasonCode: "cua-driver-unavailable", message: "" } }, ready: true }),
}));

class FixtureEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor(readonly url: string) {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

const NIMBUS = { id: "p-nimbus", name: "Nimbus", emoji: "🌀", project: { description: "The client site", place: { where: "this_computer" as const, folder: "/Users/ada/projets/nimbus" }, instructions: { bytes: 28, updatedAt: 5 }, files: 1, updatedAt: 5 } };
const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", notifications: true, color: "green", unread: false,
  modelSelection: { instanceId: "fake", model: "test" }, messages: [],
  tasks: [{ threadId: `t-${id}`, title: "Général", createdAt: 1, updatedAt: 1 }],
  ...extra,
} as Bot);
const nimbusBot = () => bot("b-nimbus", "Atlas", {
  projects: [NIMBUS, { id: "f-plain", name: "Reading" }] as unknown as Bot["projects"],
  tasks: [
    { threadId: "t-b-nimbus", title: "Général", createdAt: 1, updatedAt: 1 },
    { threadId: "t-mockups", title: "Home page mockups", createdAt: 2, updatedAt: Date.now() - 2 * 3_600_000, projectId: "p-nimbus", inProject: true },
    { threadId: "t-plain", title: "A reading list", createdAt: 3, updatedAt: 3, projectId: "f-plain" },
  ] as Bot["tasks"],
});
const othersBot = () => bot("b-alex", "Iris", { ownerUserId: "alex", projects: [{ id: "p-other", name: "Atlas plans", project: { updatedAt: 1 } }] as unknown as Bot["projects"] });

const calls: Array<{ method: string; path: string; body: unknown }> = [];
let instructions = "# Nimbus\n- Answer in French.";
let deletable = false;
let remaining: Bot["projects"];
let holdSave: Promise<void> | null = null;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const answer = (method: string, path: string, body: unknown): Response => {
  if (path === "/api/threads/t-mockups/messages") return json({ messages: [{ kind: "text", text: "Draft ready", role: "bot" }] });
  if (path === "/api/bots/b-nimbus/projects/p-nimbus/content") {
    return json({ instructions: { text: instructions, bytes: new TextEncoder().encode(instructions).length, lines: 2, maxBytes: 12_000, maxLines: 100, over: false }, files: [{ name: "brief.pdf", path: "projects/p-nimbus/files/brief.pdf", bytes: 2048, modifiedAt: 1 }], fileMaxBytes: 1e8 });
  }
  if (path === "/api/bots/b-nimbus/projects/p-nimbus/instructions" && method === "PUT") {
    instructions = (body as { text: string }).text;
    return json({ instructions: { text: instructions, bytes: instructions.length, lines: 1, maxBytes: 12_000, maxLines: 100, over: false }, project: NIMBUS });
  }
  if (path === "/api/bots/b-nimbus/projects/p-nimbus/files" && method === "POST") return json({ project: NIMBUS }, 201);
  if (path === "/api/threads/t-guide/files") return json({ files: [{ id: "guide", name: "Guide.pdf", at: 7, available: true }] });
  if (path === "/api/threads/t-mockups/files") {
    if (listingStatus !== 200) return json({}, listingStatus);
    return json({ files: [{ id: "file-mockups", messageId: "m-mockups", source: "written", path: "mockups.png", name: "mockups.png", at: 4, size: 100, available: true }] });
  }
  if (path === "/api/threads/t-b-nimbus/files") {
    return json({ files: [{ id: "file-general", messageId: "m-general", source: "written", path: "notes.txt", name: "notes.txt", at: 3, size: 10, available: true }] });
  }
  if (path === "/api/artifacts") {
    return json({ artifacts: [
      { id: "a-mockups", botId: "b-nimbus", threadId: "t-mockups", title: "Mockup board", favorite: false, popped: false, createdAt: 2, updatedAt: 2, rev: 1, refresh: { state: "idle", failures: 0 } },
      { id: "a-general", botId: "b-nimbus", threadId: "t-b-nimbus", title: "General board", favorite: false, popped: false, createdAt: 1, updatedAt: 1, rev: 1, refresh: { state: "idle", failures: 0 } },
    ] });
  }
  if (path === "/api/pages") {
    return json({ pages: [
      { id: "pg-checklist", title: "Launch checklist", status: "published", access: "link", expiresAt: null, currentVersion: 1, botId: "b-nimbus", threadId: "t-mockups", createdAt: 5, updatedAt: 5, expired: false, versions: [], url: "http://localhost/p/launch-checklist" },
    ], catalog: true });
  }
  if (path === "/api/bots/b-nimbus/tasks" && method === "POST") return json({ task: { threadId: "t-new" } }, 201);
  if (path === "/api/bots/b-nimbus/projects" && method === "POST") return json({ project: { id: "p-new", name: (body as { name: string }).name } }, 201);
  if (path === "/api/bots/b-nimbus/projects/p-new" && method === "PATCH") return json({ project: { id: "p-new", name: "Atlas plans", project: { updatedAt: 9 } } });
  if (deletable && path === "/api/bots/b-nimbus/projects/p-nimbus" && method === "DELETE") return json({ bot: { ...nimbusBot(), projects: remaining ?? [{ ...NIMBUS, id: "p-left" }] } });
  return json({ error: "not in this fixture" }, 404);
};

const { StoreProvider, useStore } = await import("@/state/store");
const { openBotThread } = await import("@/state/store/model");
const { reduceViews } = await import("@/state/store/reduce-views");
const { SidebarProjects } = await import("./SidebarProjects");
const { UiCustomizeChrome, UiCustomizeContextMenu, UiCustomizeProvider } = await import("../ui-customize");
const { ConfirmProvider } = await import("../ConfirmProvider");
const { loadCollapsedSections, saveCollapsedSections, toggleCollapsedSection } = await import("@/lib/sidebar-preferences");
const { ProjectsView } = await import("./ProjectsPage");
const { CARD_GUARD_MS } = await import("@/lib/card-guard");
const { ProjectFolderPlaceLine } = await import("./ProjectPlaceLine");
const { ProjectConversationTitle } = await import("./ProjectConversationTitle");
const { ThreadMenuItems } = await import("../ThreadMenu");
const { personalizeEntry, personalizeVisible } = await import("@/lib/personalize-preferences");

const { useUiCustomize } = await import("../ui-customize/UiCustomizeMode");

const closeDrawer = vi.fn();
let send: ((action: Action) => void) | null = null;
let customize: UiCustomizeApi | null = null;
function Customize() { customize = useUiCustomize(); return null; }
function Shell({ bots, open, density }: { density: string; bots: Bot[]; open?: (dispatch: (action: Action) => void) => void }) {
  const { state, dispatch } = useStore();
  send = dispatch as (action: Action) => void;
  useEffect(() => {
    (dispatch as (action: Action) => void)({ type: "hydrate", bots, groups: [], sections: [], computerControl: {} } as never);
    if (open) open(send!);
  }, []);
  const nimbus = state.bots.find((candidate) => candidate.id === "b-nimbus");
  const [collapsed, setCollapsed] = useState(() => loadCollapsedSections());
  // the column's fold state, remembered as Sidebar.tsx does (useSidebarSectionDnD)
  const fold = {
    layoutInteractive: density !== "icons",
    sectionCollapsed: (id: string) => collapsed.includes(id),
    toggleSection: (id: string) => { const next = toggleCollapsedSection(collapsed, id); setCollapsed(next); saveCollapsedSections(next); },
  };
  return createElement("div", null,
    createElement(SidebarProjects, { density, fold, onNavigate: closeDrawer }),
    nimbus ? createElement(ProjectFolderPlaceLine, { folder: nimbus.projects?.[0], bot: nimbus }) : null,
    nimbus ? createElement(ProjectFolderPlaceLine, { folder: nimbus.projects?.[1], bot: nimbus }) : null,
    nimbus ? createElement(ProjectConversationTitle, { bot: nimbus, children: createElement("span", { "data-plain-title": "" }, nimbus.name) }) : null,
    state.activeView === "projects" ? createElement(ProjectsView) : null);
}

let host: HTMLDivElement;
let root: Root;
const settle = async () => { for (let i = 0; i < 12; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const click = async (element: Element | null) => { expect(element).toBeTruthy(); await act(async () => { (element as HTMLElement).click(); }); await settle(); };
const type = async (element: Element | null, value: string) => {
  const field = element as HTMLInputElement | HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!;
  await act(async () => { setter.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
};
const render = async (bots: Bot[] = [nimbusBot(), othersBot()], open?: (dispatch: (action: Action) => void) => void, density = "comfortable") => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(StoreProvider, null, createElement(ConfirmProvider, null, createElement(UiCustomizeProvider, null, createElement(UiCustomizeChrome),
    createElement(Customize), createElement(Shell, { bots, open, density }), createElement(UiCustomizeContextMenu))))); });
  await settle();
};

beforeAll(() => {
  setLocale("en");
  vi.stubGlobal("EventSource", FixtureEventSource);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost/");
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body ?? null;
    calls.push({ method, path: url.pathname + url.search, body });
    if (method === "PUT") await holdSave;
    return answer(method, url.pathname, body);
  });
  if (!("scrollIntoView" in Element.prototype)) Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: () => {} });
});
beforeEach(() => { listingStatus = 200; localStorage.clear(); calls.length = 0; hostLabel = "Sagax"; instructions = "# Nimbus\n- Answer in French."; });
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  send = null;
});

describe("Projects off (the default): nothing changes", () => {
  it.each(["comfortable", "compact", "tight"])("draws no Projects section or place line when off in %s", async density => {
    await render(undefined, undefined, density);
    expect(host.querySelector("[data-sidebar-projects]")).toBeNull();
    expect(host.querySelector("[data-folder-place]")).toBeNull();
    expect(host.querySelector("[data-project-place-line]")).toBeNull();
    expect(host.querySelector("[data-plain-title]")).toBeTruthy();
    expect(host.querySelector("[data-project-crumb]")).toBeNull();
  });
});

describe("P6: the sidebar's Projects section and the grey place line", () => {
  beforeEach(() => localStorage.setItem("sagax.projects.v1", "on"));

  it.each(["comfortable", "compact", "tight", "icons"])("shows three projects and waiting state in %s", async (density) => {
    localStorage.setItem("sagax.interfaceLayout.v1", "sagax");
    const owner = nimbusBot();
    owner.tasks![1]!.activity = "waiting-on-you";
    for (const id of ["a", "b", "c"]) owner.projects!.push({ ...NIMBUS, id });
    await render([owner], undefined, density);
    const rows = () => host.querySelectorAll("[data-sidebar-project-row]");
    expect(rows()).toHaveLength(3);
    // a hollow ring: in the folded rail its shape is all that says "waiting"
    expect(rows()[0]!.querySelector('[title="Needs you"] [data-dot-hole]')).toBeTruthy();
    if (density === "icons") {
      expect(rows()[0]!.getAttribute("aria-label")).toContain("Nimbus");
      expect(host.querySelector("[data-sidebar-projects-new]")).toBeNull();
      await click(host.querySelector("[data-sidebar-projects-all]"));
      return;
    }
    const detail = (row: Element) => density === "tight" ? row.getAttribute("aria-label") : row.textContent;
    expect(detail(rows()[0]!)).toContain("1 conversation · This computer");
    expect(detail(rows()[1]!)).toContain("No conversation yet · This computer");
    const more = host.querySelector("[data-sidebar-projects-more]");
    expect(more?.textContent).toBe("1 more");
    await click(more);
    expect(rows()).toHaveLength(4);
    expect(more?.textContent).toBe("Show less");
    await click(more);
    expect(rows()).toHaveLength(3);
    await click(host.querySelector("[data-sidebar-projects] [aria-expanded=true]"));
    expect(rows()).toHaveLength(0);
    expect(host.querySelector("[data-sidebar-projects] [aria-expanded=false] .sr-only")?.textContent).toMatch(/1/);
  });

  it.each(["comfortable", "compact", "tight", "icons"])("keeps a hidden wait reachable and closes the drawer on navigation in %s", async density => {
    localStorage.setItem("sagax.interfaceLayout.v1", "sagax");
    const owner = nimbusBot();
    const longName = "Nimbus ".repeat(20).trim();
    owner.projects![0] = { ...NIMBUS, name: longName };
    owner.tasks![1]!.activity = "waiting-on-you";
    for (const id of ["a", "b", "c"]) {
      const recent = { ...NIMBUS, id, project: { updatedAt: Date.now() + id.charCodeAt(0) } };
      owner.projects!.push(recent);
    }
    await render([owner], undefined, density);
    closeDrawer.mockClear();
    const rows = () => [...host.querySelectorAll("[data-sidebar-project-row]")].map(row => row.getAttribute("data-sidebar-project-row"));
    expect(rows()).toEqual(["c", "b", "a"]);
    const indicator = host.querySelector('[data-sidebar-projects] [title="Needs you"]')!;
    expect(indicator.querySelector("[data-dot-hole]")).toBeTruthy();
    if (density === "icons") {
      const all = indicator.closest("button");
      expect(all?.getAttribute("aria-label")).toContain("Needs you");
      await click(all);
    } else {
      await click(indicator.closest("button"));
      expect(closeDrawer).not.toHaveBeenCalled();
      expect(rows()).toEqual(["c", "b", "a", "p-nimbus"]);
      expect(host.querySelectorAll('[data-sidebar-projects] [title="Needs you"]')).toHaveLength(1);
      const last = host.querySelector('[data-sidebar-project-row="p-nimbus"]');
      expect(last?.getAttribute("title")).toContain(longName);
      await click(last);
    }
    expect(closeDrawer).toHaveBeenCalledTimes(1);
  });

  it("reuses a folded preview until its conversation changes", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "sagax");
    localStorage.setItem("sagax.projectPresentation.v1", "conversation");
    const owner = nimbusBot();
    const reads = () => calls.filter(call => call.path.includes("/messages"));
    await render([owner]);
    const toggle = () => click(host.querySelector("[data-sidebar-projects] button[aria-expanded]"));
    await toggle();
    await toggle();
    expect(host.querySelector("[data-sidebar-project-row]")?.textContent).toContain("Draft ready");
    expect(reads()).toHaveLength(1);
    await toggle();
    const tasks = owner.tasks!.map(task => task.projectId === "p-nimbus" ? { ...task, updatedAt: Date.now() } : task);
    await act(async () => send!({ type: "hydrate", bots: [{ ...owner, tasks }], groups: [], sections: [], computerControl: {} } as never));
    await toggle();
    expect(reads()).toHaveLength(2);
  });

  it("updates the project preview live and returns to the layout default", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "sagax");
    await render();
    const line = () => host.querySelector("[data-sidebar-project-row] [data-project-place-line]")?.textContent;
    expect(line()).toBe("1 conversation · This computer");
    await act(async () => projectPresentation.set("conversation"));
    await settle();
    expect(line()).toBe("Draft ready");
    await act(async () => {
      localStorage.setItem(projectPresentation.key, "auto");
      window.dispatchEvent(new StorageEvent("storage", { key: projectPresentation.key }));
    });
    expect(line()).toBe("1 conversation · This computer");
  });

  it("limits concurrent previews and drops queued reads when the list shrinks", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "sagax");
    localStorage.setItem("sagax.projectPresentation.v1", "conversation");
    const owner = nimbusBot();
    for (const id of ["a", "b", "c", "d"]) {
      owner.projects!.push({ ...NIMBUS, id });
      owner.tasks!.push({ ...owner.tasks![1]!, projectId: id, threadId: id });
    }
    const original = globalThis.fetch;
    const releases: Array<() => void> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
      String(input).includes("/messages")
        ? new Promise<Response>(resolve => releases.push(() => resolve(json({ messages: [] }))))
        : original(input, init));
    try {
      await render([owner]);
      const toggle = host.querySelector("[data-sidebar-projects-more]");
      await click(toggle);
      expect(releases).toHaveLength(3);
      releases[0]!();
      await settle();
      expect(releases).toHaveLength(4);
      await click(toggle);
      releases.forEach(release => release());
      await settle();
      expect(releases).toHaveLength(4);
    } finally {
      releases.forEach(release => release());
      fetchSpy.mockRestore();
    }
  });

  it.each(["dots", "claude"])("keeps the original dense project rows in %s", async layout => {
    localStorage.setItem("sagax.interfaceLayout.v1", layout);
    localStorage.setItem("sagax.projectPresentation.v1", "conversation");
    await render(undefined, undefined, "tight");
    expect(host.querySelector("[data-sidebar-project-row] [data-project-place-line]")).toBeTruthy();
    expect(host.querySelector("[data-sidebar-project-row] [data-project-tile]")).toBeNull();
  });

  it("keeps the tight Grok line, its last message and full location in the tooltip", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "grok");
    await render([nimbusBot()], undefined, "tight");
    const row = host.querySelector("[data-sidebar-project-row]")!;
    expect(row.textContent).toContain("Nimbus · Atlas");
    expect(row.querySelector("[data-project-place-line]")).toBeNull();
    expect(row.classList.contains("h-7")).toBe(true);
    for (const attribute of ["title", "aria-label"]) {
      expect(row.getAttribute(attribute)).toContain("Draft ready");
      expect(row.getAttribute(attribute)).toContain("projets/nimbus");
    }
  });

  it("reads only the newest live project conversation", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "sagax");
    localStorage.setItem("sagax.projectPresentation.v1", "conversation");
    const owner = nimbusBot();
    owner.tasks!.push({ ...owner.tasks![1]!, threadId: "archived", updatedAt: Date.now(), archivedAt: 10 });
    await render([owner]);
    expect(host.querySelector("[data-sidebar-project-row]")?.textContent).toContain("Draft ready");
    expect(calls.filter(call => call.path.includes("/messages")).map(call => call.path.split("?")[0])).toEqual(["/api/threads/t-mockups/messages"]);
  });

  // #11369: this layout's bot rows are the portrait, the name and the date
  it.each([["comfortable", "36px", "h-[54px]"], ["compact", "28px", "h-10"]])("draws the Grok row as the bot rows beside it in %s", async (density, size, height) => {
    localStorage.setItem("sagax.interfaceLayout.v1", "grok");
    const owner = nimbusBot();
    owner.projects!.push({ ...NIMBUS, id: "p-empty", name: "Empty", project: { updatedAt: 1, place: { where: "auto" } } } as never);
    await render([owner], undefined, density);
    const [row, empty] = [...host.querySelectorAll<HTMLElement>("[data-sidebar-project-row]")];
    expect(row!.classList.contains(height)).toBe(true);
    expect(row!.querySelector<HTMLElement>("[data-project-tile]")!.style.width).toBe(size);
    expect(row!.querySelector("[data-sidebar-row-date]")?.textContent).toBeTruthy();
    expect(empty!.querySelector("[data-sidebar-row-date]")).toBeNull();
    // no second line at rest; the facts stay in the tooltip, and nothing is fetched for them
    expect(host.querySelector("[data-sidebar-projects] [data-project-place-line]")).toBeNull();
    expect(row!.title).toContain("1 conversation");
    expect(row!.title).toContain("projets/nimbus");
    expect(empty!.title).toContain("No conversation yet · Auto · the bot picks");
    expect(calls.filter(call => call.path.includes("/messages"))).toHaveLength(0);
  });

  it("says a Grok project waits on the person, on the second line", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "grok");
    const owner = nimbusBot();
    owner.tasks![1]!.activity = "waiting-on-you";
    await render([owner]);
    expect(host.querySelector("[data-sidebar-project-row] [data-project-place-line]")?.textContent).toBe("Waiting for you…");
  });

  it("remembers that the section is folded, as the other sections do", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "grok");
    await render();
    await click(host.querySelector("[data-sidebar-section-header]"));
    expect(host.querySelector("[data-sidebar-project-row]")).toBeNull();
    act(() => root.unmount());
    host.remove();
    await render();
    expect(host.querySelector("[data-sidebar-project-row]")).toBeNull();
    await click(host.querySelector("[data-sidebar-section-header]"));
    expect(host.querySelector("[data-sidebar-project-row]")).toBeTruthy();
  });

  it("lists the person's own projects with where they live, with header actions", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "sagax");
    await render();
    const section = host.querySelector("[data-sidebar-projects]")!;
    expect(section).toBeTruthy();
    const rows = [...section.querySelectorAll("[data-sidebar-project-row]")];
    // a plain folder is no project; another person's bot never lists its projects
    expect(rows.map((row) => row.getAttribute("data-sidebar-project-row"))).toEqual(["p-nimbus"]);
    expect(rows[0]!.textContent).toContain("Nimbus");
    expect(rows[0]!.querySelector("[data-project-place-line]")!.textContent).toBe("1 conversation · This computer");
    expect(rows[0]!.querySelector("[data-project-place-line]")!.getAttribute("title")).toContain("/Users/ada/projets/nimbus");
    expect(section.querySelector("[data-sidebar-projects-actions] [data-sidebar-projects-new]")!.getAttribute("aria-label")).toBe("New project");
    expect(section.querySelector("[data-sidebar-projects-actions] [data-sidebar-projects-all]")!.getAttribute("aria-label")).toBe("All projects");
    // no id on screen
    expect(section.textContent).not.toMatch(/p-nimbus|b-nimbus/);
  });

  it.each(["sagax", "grok", "dots"])("keeps the project destination and respects the %s roster", async (layout) => {
    localStorage.setItem("sagax.interfaceLayout.v1", layout);
    await render();
    const row = host.querySelector("[data-sidebar-project-row]")!;
    const tile = row.querySelector<HTMLElement>("[data-project-tile]");
    if (layout === "dots") {
      expect(tile).toBeNull();
      expect(row.textContent).not.toContain("Atlas");
    } else {
      expect(row.classList.contains("h-[54px]")).toBe(true);
      expect(tile?.textContent).toBe(NIMBUS.emoji);
      expect(tile?.style.width).toBe("36px");
      expect(tile?.querySelector("span")?.style.fontSize).toBe("23px");
      expect(row.textContent).toContain("Nimbus · Atlas");
    }
    await click(row);
    expect(row.getAttribute("aria-current")).toBe("page");
  });

  it("puts the grey line under a project folder of the thread tree, never under a plain folder", async () => {
    await render();
    expect([...host.querySelectorAll("[data-folder-place]")].map((line) => line.getAttribute("data-folder-place"))).toEqual(["p-nimbus"]);
  });

  it("an Auto project says the bot picks", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "dots");
    const auto = nimbusBot();
    auto.projects = [{ ...NIMBUS, project: { ...NIMBUS.project, place: { where: "auto" } } }] as unknown as Bot["projects"];
    await render([auto]);
    expect(host.querySelector("[data-sidebar-project-row] [data-project-place-line]")!.textContent).toBe("Auto · the bot picks");
  });
});

// #11369 (M-20261230-031)
describe("the menu of a project's row", () => {
  beforeEach(() => localStorage.setItem("sagax.projects.v1", "on"));
  const row = () => host.querySelector<HTMLElement>("[data-sidebar-project-row]")!;
  const menus = () => [...document.querySelectorAll<HTMLElement>('[role="menu"]')];
  const labels = () => menus().flatMap(menu => [...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent));
  const ROWS = ["Edit project", "Change where it lives", "Delete project", "Customize"];
  const fire = async (node: Element, event: Event) => { await act(async () => { node.dispatchEvent(event); }); await settle(); return event; };
  const rightClick = () => fire(row(), new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 20, clientY: 20 }));
  const item = (label: string) => [...document.querySelectorAll('[role="menuitem"]')].find(entry => entry.textContent === label) ?? null;

  it.each(["grok", "sagax", "dots", "claude"])("opens on a right click in %s, alone, with Customize last", async layout => {
    localStorage.setItem("sagax.interfaceLayout.v1", layout);
    await render();
    expect((await rightClick()).defaultPrevented).toBe(true);
    expect(menus()).toHaveLength(1);
    expect(menus()[0]!.getAttribute("aria-label")).toBe("Actions for Nimbus");
    expect(labels()).toEqual(ROWS);
  });

  it.each([{ key: "ContextMenu" }, { key: "F10", shiftKey: true }])("opens from the keyboard ($key), moves with the arrows and gives the focus back", async init => {
    localStorage.setItem("sagax.interfaceLayout.v1", "grok");
    await render();
    row().focus();
    await fire(row(), new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
    expect(labels()).toEqual(ROWS);
    expect(document.activeElement?.textContent).toBe("Edit project");
    await fire(document.activeElement!, new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(document.activeElement?.textContent).toBe("Change where it lives");
    await fire(document.activeElement!, new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(menus()).toHaveLength(0);
    expect(document.activeElement).toBe(row());
  });

  it.each(["grok", "sagax", "dots"].flatMap(layout => [[layout, false], [layout, true]] as const))("Tab from any row of the menu closes it and gives the row its focus back (%s, Shift: %s)", async (layout, shiftKey) => {
    localStorage.setItem("sagax.interfaceLayout.v1", layout);
    await render();
    for (const [index, label] of ROWS.entries()) {
      row().focus();
      await fire(row(), new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }));
      for (let step = 0; step < index; step++) await fire(document.activeElement!, new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      expect(document.activeElement?.textContent).toBe(label);
      // Prevented: the browser must not move on from the row.
      expect((await fire(document.activeElement!, new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true }))).defaultPrevented).toBe(true);
      expect(menus()).toHaveLength(0);
      expect(document.activeElement).toBe(row());
    }
  });

  it("opens under a finger held down, and the lift neither closes it nor opens the project", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "grok");
    await render();
    const touch = (type: string) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 20, clientY: 20 });
      Object.defineProperty(event, "pointerType", { value: "touch" });
      return event;
    };
    const under = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => row() });
    try {
      await fire(row(), touch("pointerdown"));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 520)); });
      expect(menus()).toHaveLength(1);
      expect(labels()).toEqual(ROWS);
      await fire(row(), touch("pointerup"));
      for (const type of ["mousedown", "mouseup", "click"]) await fire(row(), new MouseEvent(type, { bubbles: true, cancelable: true }));
      expect(menus()).toHaveLength(1);
      expect(row().getAttribute("aria-current")).toBeNull();
    } finally {
      if (under) Object.defineProperty(document, "elementFromPoint", under);
      else delete (document as { elementFromPoint?: unknown }).elementFromPoint;
    }
  });

  it.each([["a pointer press", 1, false], ["the keyboard", 0, true]])("after %s opens the project, the row's focus is as a bot row's", async (_how, detail, kept) => {
    localStorage.setItem("sagax.interfaceLayout.v1", "grok");
    await render();
    row().focus();
    await fire(row(), new MouseEvent("click", { bubbles: true, cancelable: true, detail }));
    expect(row().getAttribute("aria-current")).toBe("page");
    expect(document.activeElement === row()).toBe(kept);
  });

  it("opens from the row's three dots", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "grok");
    await render();
    await click(host.querySelector("[data-sidebar-project-menu]"));
    expect(labels()).toEqual(ROWS);
  });

  it.each(["Edit project", "Change where it lives"])("%s lets an unbroken project name wrap in the subtitle", async label => {
    const name = "NorthernLightsObservationScheduleForTheWinterSolstice";
    const owner = nimbusBot();
    owner.projects = [{ ...NIMBUS, name }];
    await render([owner]);
    await rightClick();
    await click(item(label));
    const subtitle = document.querySelector("[data-project-dialog] p");
    expect(subtitle?.textContent).toBe(name);
    expect(subtitle?.querySelector(".wrap-anywhere")?.textContent).toBe(name);
  });

  it("Edit and Change place open the project page's own windows", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "grok");
    await render();
    await rightClick();
    await click(item("Edit project"));
    expect(menus()).toHaveLength(0);
    expect(document.querySelector('[data-project-dialog="edit"]')).toBeTruthy();
    await fire(document.body, new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await rightClick();
    await click(item("Change where it lives"));
    expect(document.querySelector('[data-project-dialog="place"]')).toBeTruthy();
  });

  it("wraps an unbroken name in the project deletion question", async () => {
    const owner = nimbusBot();
    const name = "NorthernLightsObservationScheduleForTheWinterSolstice";
    owner.projects = [{ ...NIMBUS, name }];
    await render([owner]);
    await rightClick();
    await click(item("Delete project"));
    const title = document.querySelector("#confirm-dialog-title")!;
    expect(title.textContent).toContain(name);
    expect(title.classList.contains("wrap-anywhere")).toBe(true);
  });

  it("Delete asks first with the existing words, and a refusal sends nothing", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "grok");
    await render();
    const button = (label: string) => [...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button, dialog button')].find(entry => entry.textContent === label) ?? null;
    const deletes = () => calls.filter(call => call.method === "DELETE").map(call => call.path);
    await rightClick();
    await click(item("Delete project"));
    expect(document.body.textContent).toContain("Delete Nimbus?");
    expect(document.body.textContent).toContain("Its instructions and files (1) are deleted.");
    await click(button("Cancel"));
    expect(deletes()).toEqual([]);
    await rightClick();
    await click(item("Delete project"));
    await click(button("Delete"));
    expect(deletes()).toEqual(["/api/bots/b-nimbus/projects/p-nimbus"]);
  });
});

describe("P7: the Projects page and New project", () => {
  beforeEach(() => localStorage.setItem("sagax.projects.v1", "on"));

  it("All projects opens a grid of cards with the bot, the place and the activity", async () => {
    await render();
    await click(host.querySelector("[data-sidebar-projects-all]"));
    const card = host.querySelector('[data-project-card="p-nimbus"]')!;
    expect(card).toBeTruthy();
    expect(card.textContent).toContain("The client site");
    expect(card.textContent).toContain("Atlas");
    expect(card.querySelector("[data-project-place-line]")!.textContent).toBe("This computer · ~/projets/nimbus");
    expect(card.querySelector("[data-project-card-activity]")!.textContent).toMatch(/^1 conversation · /);
    expect(host.querySelectorAll("[data-project-card]")).toHaveLength(1);
  });

  it("the store opens the page, or one project's page", () => {
    const state = { activeView: "chat", projectsFocus: null } as never;
    expect(reduceViews(state, { type: "showProjects" }, (s) => s)).toMatchObject({ activeView: "projects", projectsFocus: null });
    expect(reduceViews(state, { type: "showProjects", botId: "b-nimbus", projectId: "p-nimbus" }, (s) => s)).toMatchObject({ activeView: "projects", projectsFocus: { botId: "b-nimbus", projectId: "p-nimbus" } });
  });

  it("New project offers the person's own bots only, makes the folder, then its project on Auto", async () => {
    await render();
    await click(host.querySelector("[data-sidebar-projects-new]"));
    const dialog = document.querySelector('[data-project-dialog="new"]')!;
    expect(dialog).toBeTruthy();
    expect([...dialog.querySelectorAll("[data-project-bot-field] option")].map((option) => option.textContent)).toEqual(["Atlas"]);
    expect(dialog.querySelector('[data-project-place-option="auto"] input')).toHaveProperty("checked", true);
    expect(dialog.querySelector("[data-project-folder-field]")).toBeNull();
    await type(dialog.querySelector("[data-project-name-field]"), "Atlas plans");
    await click(dialog.querySelector("[data-project-dialog-submit]"));
    expect(calls.find((call) => call.method === "POST" && call.path === "/api/bots/b-nimbus/projects")?.body).toEqual({ name: "Atlas plans" });
    expect(calls.find((call) => call.method === "PATCH" && call.path === "/api/bots/b-nimbus/projects/p-new")?.body).toEqual({ project: { description: null, place: { where: "auto" } } });
  });

  it("hides This computer in a browser, never greys it", async () => {
    hostLabel = "Browser";
    await render();
    await click(host.querySelector("[data-sidebar-projects-new]"));
    const options = [...document.querySelectorAll("[data-project-place-option]")].map((option) => option.getAttribute("data-project-place-option"));
    expect(options).toContain("auto");
    expect(options).not.toContain("this");
    hostLabel = "Sagax";
  });
});

describe("P8 and P9: a project's page", () => {
  beforeEach(() => localStorage.setItem("sagax.projects.v1", "on"));
  const open = (dispatch: (action: Action) => void) => dispatch({ type: "showProjects", botId: "b-nimbus", projectId: "p-nimbus" });

  it("lists its own conversations and starts a new one in the project, never as a topic of the stream", async () => {
    await render(undefined, open);
    const page = host.querySelector('[data-project-page="p-nimbus"]')!;
    expect(page).toBeTruthy();
    expect([...page.querySelectorAll("[data-project-conversation]")].map((row) => row.getAttribute("data-project-conversation"))).toEqual(["t-mockups"]);
    await type(page.querySelector("[data-project-start] input"), "Draft the home page copy");
    await act(async () => { (page.querySelector("[data-project-start]") as HTMLFormElement).requestSubmit(); });
    await settle();
    expect(calls.find((call) => call.method === "POST" && call.path === "/api/bots/b-nimbus/tasks")?.body).toEqual({ projectId: "p-nimbus", title: "Draft the home page copy", stream: false });
    // the first message goes to the project's new thread, then that thread opens
    expect(calls.find((call) => call.method === "POST" && call.path === "/api/bots/b-nimbus/messages")?.body).toMatchObject({ text: "Draft the home page copy", threadId: "t-new" });
  });

  it("edits the instructions in place, with their size against the budget, and refuses past it", async () => {
    await render(undefined, open);
    const card = host.querySelector('[data-project-card-section="instructions"]')!;
    expect(card.querySelector("[data-project-instructions-preview]")!.textContent).toContain("Answer in French");
    expect(card.querySelector("[data-project-instructions-size]")!.textContent).toBe("28 B / 12 KB");
    await click(card.querySelector("[data-project-instructions-edit]"));
    await type(card.querySelector("[data-project-instructions-editor]"), "x".repeat(12_001));
    expect(card.querySelector("[data-project-instructions-over]")).toBeTruthy();
    expect(card.querySelector("[data-project-instructions-save]")).toHaveProperty("disabled", true);
    await type(card.querySelector("[data-project-instructions-editor]"), "Answer in Quebec French.");
    await click(card.querySelector("[data-project-instructions-save]"));
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ text: "Answer in Quebec French." });
  });

  it("lists the files, adds one by the project's route and keeps a drop zone", async () => {
    await render(undefined, open);
    const card = host.querySelector('[data-project-card-section="files"]')!;
    expect([...card.querySelectorAll("[data-project-file]")].map((row) => row.getAttribute("data-project-file"))).toEqual(["brief.pdf"]);
    expect(card.querySelector("[data-project-files-drop]")).toBeTruthy();
    const input = card.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["notes"], "notes.md")] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(calls.some((call) => call.method === "POST" && call.path === "/api/bots/b-nimbus/projects/p-nimbus/files?name=notes.md")).toBe(true);
  });

  const creations = () => click(host.querySelector('[data-project-tab="creations"]'));
  const second = () => bot("nova", "Nova", {
    projects: [NIMBUS],
    tasks: [{ threadId: "t-guide", projectId: NIMBUS.id, title: "Visitors", createdAt: 2 }],
  });

  it("searches and filters across bots and returns to the source conversation", async () => {
    await render([nimbusBot(), second()], open);
    await creations();
    expect(host.querySelector("[data-project-deliverable]")?.textContent).toContain("Guide.pdf");
    const search = host.querySelector('input[type="search"]');
    await type(search, "viSItors");
    expect(host.querySelector("[data-project-deliverable]")?.textContent).toContain("Guide.pdf");
    await type(search, "nOvA");
    expect(host.querySelectorAll("[data-project-deliverable]")).toHaveLength(1);
    await click(host.querySelector('[data-project-filter="artifact"]'));
    expect(host.querySelector("[data-project-deliverable]")).toBeNull();
    await type(search, "board");
    expect(host.querySelector("[data-project-deliverable]")?.textContent).toContain("Mockup board");
    await type(search, "Guide");
    await click(host.querySelector('[data-project-filter="file"]'));
    await click(host.querySelector('[data-project-source="t-guide"]'));
    expect(host.querySelector("[data-project-page]")).toBeNull();
  });

  it("honors saved control order and visibility, ignoring controls from a newer client", async () => {
    const { defaultUiLayout, setUiLayout } = await import("@/lib/ui-layout/preference");
    const layout = defaultUiLayout();
    layout.zones.projectTabs = { order: ["creations"], hidden: ["conversations"] };
    layout.zones.creationTools = { order: ["filters", "results"], hidden: ["search"] };
    layout.zones.creationFilters = { order: ["page", "future", "all", "file"], hidden: ["artifact"] };
    layout.zones.creationRow = { order: ["source", "open"], hidden: [] };
    setUiLayout(layout);
    try {
      await render(undefined, open);
      expect(host.querySelector("[data-page-search]")).toBeNull();
      expect([...host.querySelectorAll("[data-project-filter]")].map(node => node.getAttribute("data-project-filter")))
        .toEqual(["page", "all", "file"]);
      expect(host.querySelector("[data-project-deliverable] button")?.hasAttribute("data-project-source")).toBe(true);
      await click(host.querySelector('[data-project-filter="page"]'));
      expect(host.querySelectorAll("[data-project-deliverable]")).toHaveLength(1);
    } finally {
      act(() => setUiLayout(defaultUiLayout()));
    }
  });

  it("omits even catalog results for an inaccessible conversation", async () => {
    listingStatus = 403;
    await render([nimbusBot(), second()], open);
    await creations();
    expect(host.querySelectorAll("[data-project-deliverable]")).toHaveLength(1);
    expect(host.querySelector("[data-project-deliverable]")?.textContent).toContain("Guide.pdf");
  });

  it("retries a failed listing without reporting an empty project", async () => {
    listingStatus = 500;
    await render(undefined, open);
    await creations();
    listingStatus = 200;
    await click(host.querySelector("[data-project-retry]"));
    expect(host.querySelectorAll("[data-project-deliverable]")).toHaveLength(3);
  });

  it("lists the project's creations newest first and nothing from outside", async () => {
    await render(undefined, open);
    await creations();
    const card = host.querySelector("[data-project-deliverables]")!;
    expect(card).toBeTruthy();
    expect([...card.querySelectorAll("[data-project-deliverable]")].map((row) => row.getAttribute("data-project-deliverable")))
      .toEqual(["Launch checklist", "mockups.png", "Mockup board"]);
    expect(card.querySelector('a[href="/api/threads/t-mockups/files/file-mockups"]')).toBeTruthy();
    expect(card.querySelector('a[href="http://localhost/p/launch-checklist"]')).toBeTruthy();
    // the general conversation is not in the project: its file and artifact stay out
    expect(card.textContent).not.toContain("notes.txt");
    expect(card.textContent).not.toContain("General board");
  });

  it("a conversation moved out of the project drops its creations", async () => {
    const moved = nimbusBot();
    moved.tasks = moved.tasks!.map((task) => task.threadId === "t-mockups" ? { ...task, projectId: undefined } : task);
    await render([moved], open);
    await creations();
    expect(host.querySelector("[data-project-empty]")).toBeTruthy();
    expect(host.querySelector('[data-project-page="p-nimbus"]')).toBeTruthy();
    expect(host.querySelector('[data-project-card-section="deliverables"]')).toBeNull();
  });
});

describe("the project pages drawn as conversations (#11368)", () => {
  beforeEach(() => { localStorage.setItem("sagax.projects.v1", "on"); localStorage.setItem("sagax.interfaceLayout.v1", "grok"); });
  const open = (dispatch: (action: Action) => void) => dispatch({ type: "showProjects", botId: "b-nimbus", projectId: "p-nimbus" });
  const page = () => host.querySelector('[data-project-look="conversation"]')!;
  const freshBot = () => {
    const fresh = nimbusBot();
    fresh.projects = [{ id: "p-nimbus", name: "Nimbus", project: { place: { where: "auto" }, updatedAt: 1 } }] as unknown as Bot["projects"];
    fresh.tasks = fresh.tasks!.slice(0, 1);
    return fresh;
  };

  it.each(["sagax", "claude", "dots"])("leaves the pages of %s as they are", async (layout) => {
    localStorage.setItem("sagax.interfaceLayout.v1", layout);
    await render(undefined, open);
    expect(page()).toBeNull();
    expect(host.querySelector("[data-page-header]")).toBeTruthy();
    expect(host.querySelector('[data-project-card-section="place"]')).toBeTruthy();
  });

  it("says the name, the bot, the place and the files once each", async () => {
    await render(undefined, open);
    const text = page().textContent!;
    for (const fact of ["The client site", "Atlas", "~/projets/nimbus", "1 file"]) expect(text.split(fact), fact).toHaveLength(2);
    expect(page().querySelectorAll("h1")).toHaveLength(1);
    expect(host.querySelector("[data-page-header]")).toBeNull();
    await click(page().querySelector("[data-project-change-place]"));
    expect(document.querySelector('[data-project-dialog="place"]')).toBeTruthy();
  });

  it("navigates the project menu and returns focus to its trigger on Escape", async () => {
    await render(undefined, open);
    const trigger = page().querySelector<HTMLButtonElement>("[data-project-more]")!;
    const press = async (key: string) => {
      await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
    };
    trigger.focus();
    await click(trigger);
    expect(document.activeElement).toBe(document.querySelector("[data-project-edit]"));
    await press("ArrowDown");
    expect(document.activeElement).toBe(document.querySelector("[data-project-delete]"));
    await press("ArrowUp");
    expect(document.activeElement).toBe(document.querySelector("[data-project-edit]"));
    await press("Escape");
    expect(document.querySelector("[data-project-edit]")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("starts a conversation from the message box", async () => {
    await render(undefined, open);
    await type(page().querySelector("[data-project-start] input"), "Draft the copy");
    await click(page().querySelector("[data-composer-send]"));
    expect(calls.filter((call) => call.method === "POST" && call.path === "/api/bots/b-nimbus/tasks")).toHaveLength(1);
  });

  it("keeps the instructions being written when the panel closes", async () => {
    await render(undefined, open);
    expect(host.querySelector("[data-project-details]")).toBeNull();
    await click(page().querySelector("[data-project-open-instructions]"));
    await click(host.querySelector("[data-project-instructions-edit]"));
    await type(host.querySelector("[data-project-instructions-editor]"), "Half a thought");
    await click(host.querySelector("[data-detail-panel-close]"));
    expect(host.querySelector("[data-project-details]")).toBeNull();
    await click(page().querySelector("[data-project-details-toggle]"));
    expect(host.querySelector<HTMLTextAreaElement>("[data-project-instructions-editor]")!.value).toBe("Half a thought");
    expect(host.querySelector('[data-project-file="brief.pdf"]')).toBeTruthy();
    // leaving the page keeps it too
    await act(async () => { send!({ type: "showProjects" }); });
    expect(page().hasAttribute("data-projects-page")).toBe(true);
    await act(async () => { open(send!); });
    await click(page().querySelector("[data-project-details-toggle]"));
    expect(host.querySelector<HTMLTextAreaElement>("[data-project-instructions-editor]")!.value).toBe("Half a thought");
    await dropDraft();
  });

  const dropDraft = async () => {
    await click(host.querySelector("[data-project-instructions-cancel]"));
    expect(host.querySelector("[data-project-instructions-editor]")).toBeNull();
  };
  const escape = async () => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); };

  it("focuses the editor only when asked to write, and gives the focus back to what opened the panel", async () => {
    await render(undefined, open);
    const editor = () => host.querySelector<HTMLTextAreaElement>("[data-project-instructions-editor]");
    await click(page().querySelector("[data-project-open-instructions]"));
    await click(host.querySelector("[data-project-instructions-edit]"));
    expect(document.activeElement).toBe(editor());
    await type(editor(), "Half a thought");
    await escape();
    for (const [opener, section] of [["open-files", "files"], ["details-toggle", null], ["open-instructions", "instructions"]] as const) {
      const button = page().querySelector<HTMLElement>(`[data-project-${opener}]`)!;
      button.focus();
      await click(button);
      expect(editor()!.value, opener).toBe("Half a thought");
      expect(document.activeElement, opener).toBe(host.querySelector(section ? `[data-project-card-section="${section}"]` : "[data-project-details]"));
      // from inside the held editor too
      editor()!.focus();
      await escape();
      expect(host.querySelector("[data-project-details]"), opener).toBeNull();
      expect(document.activeElement, opener).toBe(button);
    }
    await click(page().querySelector("[data-project-details-toggle]"));
    await dropDraft();
  });

  it("reveals the asked section again once its content is there", async () => {
    const rect = Element.prototype.getBoundingClientRect;
    const at = (top: number, bottom: number) => ({ top, bottom }) as DOMRect;
    // the files end 100px under the panel once they are listed, 10px before
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.matches("[data-detail-panel-body]")) return at(0, 300);
      if (!this.matches('[data-project-card-section="files"]')) return rect.call(this);
      const scrolled = this.closest("[data-detail-panel-body]")!.scrollTop;
      return at(150 - scrolled, (this.querySelector("[data-project-file]") ? 400 : 310) - scrolled);
    };
    try {
      await render(undefined, open);
      await click(page().querySelector("[data-project-open-files]"));
      const body = host.querySelector("[data-project-details] [data-detail-panel-body]")!;
      expect(body.scrollTop).toBe(100);
    } finally {
      Element.prototype.getBoundingClientRect = rect;
    }
  });

  it("welcomes a new project with its actions and no empty list", async () => {
    instructions = "";
    await render([freshBot()], open);
    expect(page().querySelector("[data-project-tab]")).toBeNull();
    expect(page().querySelector("[data-project-actions]")!.textContent).toBe("Add instructionsAdd filesEdit project");
    await click(page().querySelector("[data-project-open-instructions]"));
    expect(host.querySelector("[data-project-instructions-editor]")).toBeTruthy();
  });

  it("follows the person's order and what they hid", async () => {
    const { defaultUiLayout, setUiLayout } = await import("@/lib/ui-layout/preference");
    const layout = defaultUiLayout();
    layout.zones.projectFacts = { order: ["files", "place"], hidden: ["instructions", "edit"] };
    layout.zones.projectHead = { order: ["back", "details", "more"], hidden: ["bot"] };
    layout.zones.projectPage = { order: ["start", "identity", "facts", "content"], hidden: [] };
    setUiLayout(layout);
    try {
      await render(undefined, open);
      const ids = [...page().querySelectorAll('[data-ui-zone="projectFacts"]')].map((node) => node.getAttribute("data-ui-movable"));
      expect(ids).toEqual(["files", "place"]);
      expect(page().querySelector("[data-project-bot]")).toBeNull();
      // moved up, the message box leaves the dock for the column
      expect(page().querySelector("[data-project-column] [data-project-start]")).toBeTruthy();
    } finally {
      act(() => setUiLayout(defaultUiLayout()));
    }
  });

  it("counts the projects beside the title and dates a project with no conversation", async () => {
    const bare = nimbusBot();
    bare.projects = [{ id: "p-nimbus", name: "Nimbus", project: { place: { where: "auto" }, updatedAt: Date.now() - 3 * 86_400_000 } }, { id: "p-old", name: "Old", project: { updatedAt: 0 } }] as unknown as Bot["projects"];
    bare.tasks = bare.tasks!.slice(0, 1);
    await render([bare], (dispatch) => dispatch({ type: "showProjects" }));
    expect(page().querySelector("h1")!.textContent).toBe("Projects 2");
    const activity = (id: string) => page().querySelector(`[data-project-card="${id}"] [data-project-card-activity]`)!.textContent;
    expect(activity("p-nimbus")).toBe(`No conversation yet · ${relativeTime(Date.now() - 3 * 86_400_000)}`);
    expect(activity("p-old")).toBe("No conversation yet");
  });

  const handles = (zone: ZoneId) => [...page().querySelectorAll<HTMLElement>(`[data-ui-zone="${zone}"]`)].map((node) => node.dataset.uiMovable!)
    .filter((id) => { touch(id, { zone }); return barButton("grip"); });
  const personalize = async () => { await act(async () => { customize!.begin(null); }); };

  it("gives a handle only to what can change place: Back, the bot and the list's title hide", async () => {
    await render(undefined, open);
    await personalize();
    expect(handles("projectHead")).toEqual(["details", "more"]);
    for (const id of ["back", "bot"]) {
      touch(id, { zone: "projectHead" });
      expect(barButton("grip"), id).toBeNull();
      expect(barButton("eye"), id).toBeTruthy();
    }
    await act(async () => { customize!.cancel(); send!({ type: "showProjects" }); });
    await personalize();
    expect(handles("projectList")).toEqual(["search", "sort", "new"]);
    press("title", "eye", { zone: "projectList" });
    expect(page().querySelector("h1")).toBeNull();
  });

  it("steps and drops an element only among those of its place", async () => {
    await render([freshBot()], open);
    await personalize();
    const order = (zone: "projectHead" | "projectFacts" | "projectList") => customize!.draft.zones[zone].order.join();
    key("details", "ArrowLeft", { zone: "projectHead" });
    expect(order("projectHead")).toBe("back,bot,details,more");
    key("details", "ArrowRight", { zone: "projectHead" });
    expect(order("projectHead")).toBe("back,bot,more,details");
    key("instructions", "ArrowLeft", { zone: "projectFacts" });
    expect(order("projectFacts")).toBe("place,instructions,files,edit");
    drag("place", "files", { zone: "projectFacts" });
    expect(order("projectFacts")).toBe("place,instructions,files,edit");
    await act(async () => { customize!.cancel(); send!({ type: "showProjects" }); });
    await personalize();
    key("search", "ArrowLeft", { zone: "projectList" });
    expect(order("projectList")).toBe("title,search,sort,new");
  });

  it.each(["instructions", "files"] as const)("opens %s from its chip even when the panel hides that section", async (section) => {
    const { defaultUiLayout, setUiLayout } = await import("@/lib/ui-layout/preference");
    const layout = defaultUiLayout();
    layout.zones.projectDetails = { order: ["instructions", "files"].filter((id) => id !== section), hidden: [section] };
    setUiLayout(layout);
    try {
      await render(undefined, open);
      const card = () => host.querySelector(`[data-project-details] [data-project-card-section="${section}"]`);
      await click(page().querySelector(`[data-project-open-${section}]`));
      expect(card()).toBeTruthy();
      // the panel opened by its own button keeps what the person hid
      await click(host.querySelector("[data-detail-panel-close]"));
      await click(page().querySelector("[data-project-details-toggle]"));
      expect(host.querySelector("[data-project-details]")).toBeTruthy();
      expect(card()).toBeNull();
    } finally {
      act(() => setUiLayout(defaultUiLayout()));
    }
  });

  it("draws its tabs with the layout's own text tab", async () => {
    await render(undefined, open);
    const { PILL_TAB } = await import("../PillTabs");
    for (const tab of page().querySelectorAll("[data-project-tab]")) for (const name of PILL_TAB.split(" ")) expect(tab.classList.contains(name), name).toBe(true);
  });

  it("cuts only the bot's name in a row, never its count and time", async () => {
    await render(undefined, (dispatch) => dispatch({ type: "showProjects" }));
    const [name, activity] = host.querySelector("[data-project-card-line]")!.children;
    expect(name!.textContent).toBe("Atlas");
    expect(name!.classList.contains("truncate")).toBe(true);
    expect(activity!.textContent).toMatch(/^ · 1 conversation · 2 \S+ ago$/);
    expect(activity!.classList.contains("shrink-0")).toBe(true);
  });

  it("lists projects as rows, searches behind a round control and clears on Escape", async () => {
    await render(undefined, (dispatch) => dispatch({ type: "showProjects" }));
    const list = host.querySelector("[data-projects-page]")!;
    expect(list.querySelectorAll("[data-project-card]")).toHaveLength(1);
    expect(list.querySelector("[data-projects-search]")).toBeNull();
    await click(list.querySelector("[data-projects-search-open]"));
    const field = list.querySelector("[data-projects-search]")!;
    await type(field, "nothing");
    expect(list.querySelector("[data-project-card]")).toBeNull();
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(list.querySelectorAll("[data-project-card]")).toHaveLength(1);
    expect(document.activeElement).toBe(list.querySelector("[data-projects-search-open]"));
    const sort = list.querySelector("[data-projects-sort]");
    await click(sort);
    expect(list.querySelector("[data-projects-sort]")!.getAttribute("aria-label")).toBe("Sort: Name");
    await click(list.querySelector('[data-project-card="p-nimbus"]'));
    expect(host.querySelector('[data-project-page="p-nimbus"]')).toBeTruthy();
  });
});

describe("the keyboard's place and the words being written on a project's page (#11444, #11451)", () => {
  beforeEach(() => { localStorage.setItem("sagax.projects.v1", "on"); });
  afterEach(async () => { holdSave = null; const cancel = host.querySelector("[data-project-instructions-cancel]"); if (cancel) await click(cancel); });
  const open = (dispatch: (action: Action) => void) => dispatch({ type: "showProjects", botId: "b-nimbus", projectId: "p-nimbus" });
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
  const editor = () => find<HTMLTextAreaElement>("[data-project-instructions-editor]");
  const edit = () => find("[data-project-instructions-edit]");
  const press = async (key: string) => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); await settle(); };
  /** A pressed control has the focus, as in a browser. */
  const push = async (selector: string) => { find(selector)!.focus(); await click(find(selector)); };
  const leave = async () => { await act(async () => { send!({ type: "showProjects" }); }); await settle(); };
  const back = async () => { await act(async () => { open(send!); }); await settle(); };
  /** The instructions change on another device: the bot comes back with a newer summary. */
  const changeElsewhere = async (text: string) => {
    instructions = text;
    const owner = nimbusBot();
    owner.projects = [{ ...NIMBUS, project: { ...NIMBUS.project, updatedAt: Date.now() + Math.random() } }] as unknown as Bot["projects"];
    await act(async () => { send!({ type: "hydrate", bots: [owner], groups: [], sections: [], computerControl: {} } as never); });
    await settle();
  };
  const noticeRead = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, CARD_GUARD_MS + 100)); }); };
  const LAYOUTS = ["sagax", "grok"] as const;
  const show = async (layout: (typeof LAYOUTS)[number], bots?: Bot[]) => {
    localStorage.setItem("sagax.interfaceLayout.v1", layout);
    await render(bots, open);
    if (layout === "grok") await push("[data-project-details-toggle]");
  };

  it.each(LAYOUTS.flatMap((layout) => (["save", "cancel"] as const).map((how) => [layout, how] as const)))("in %s, %s in the instructions gives the focus to Edit", async (layout, how) => {
    await show(layout);
    await push("[data-project-instructions-edit]");
    await type(editor(), "Half a thought");
    await push(`[data-project-instructions-${how}]`);
    expect(editor()).toBeNull();
    expect(document.activeElement).toBe(edit());
    if (layout === "sagax") return;
    await press("Escape");
    expect(find("[data-project-details]")).toBeNull();
    expect(document.activeElement).toBe(find("[data-project-details-toggle]"));
  });

  it("a save that fails keeps the words and the focus in the panel", async () => {
    await show("grok");
    await push("[data-project-instructions-edit]");
    await type(editor(), "Half a thought");
    holdSave = Promise.reject(new Error("offline"));
    holdSave.catch(() => {});
    await push("[data-project-instructions-save]");
    expect(editor()!.value).toBe("Half a thought");
    expect(document.activeElement).toBe(find("[data-project-instructions-save]"));
  });

  it.each(LAYOUTS)("in %s, closing Edit project or refusing Delete gives the focus back to the menu's button", async (layout) => {
    localStorage.setItem("sagax.interfaceLayout.v1", layout);
    await render(undefined, open);
    for (const close of ["Escape", "Cancel"]) {
      await push("[data-project-more]");
      await push("[data-project-edit]");
      expect(document.activeElement).toBe(find("[data-project-name-field]"));
      if (close === "Escape") await press(close);
      else await click([...document.querySelectorAll('[data-project-dialog="edit"] button')].find((button) => button.textContent === close) ?? null);
      expect(find('[data-project-dialog="edit"]')).toBeNull();
      expect(document.activeElement, close).toBe(find("[data-project-more]"));
    }
    await push("[data-project-more]");
    await push("[data-project-delete]");
    await press("Escape");
    expect(find('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(find("[data-project-more]"));
  });

  it("closing Edit project gives the focus back to the page's own button", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "grok");
    const bare = nimbusBot();
    bare.projects = [{ id: "p-nimbus", name: "Nimbus", project: { updatedAt: 1 } }] as unknown as Bot["projects"];
    await render([bare], open);
    await push("[data-project-add-description]");
    await press("Escape");
    expect(document.activeElement).toBe(find("[data-project-add-description]"));
  });

  it.each(LAYOUTS)("in %s, a deleted project leaves the focus on the list", async (layout) => {
    localStorage.setItem("sagax.interfaceLayout.v1", layout);
    deletable = true;
    try {
      await render(undefined, open);
      await push("[data-project-more]");
      await push("[data-project-delete]");
      await push("[data-confirm-action]");
      expect(find("[data-projects-page]")).toBeTruthy();
      expect(document.activeElement).toBe(find('[data-projects-page] [data-project-card="p-left"]'));
    } finally {
      deletable = false;
    }
  });

  it.each(["mouse", "keyboard", "last", "last in rail"])("restores sidebar focus after deleting an inactive project (%s)", async how => {
    const owner = nimbusBot();
    const keep = { ...NIMBUS, id: "p-keep", name: "Keep" };
    const last = how.startsWith("last");
    const rail = how === "last in rail";
    remaining = last ? [] : [keep];
    owner.projects = [NIMBUS, ...remaining];
    deletable = true;
    try {
      await render([owner], last ? undefined : dispatch => dispatch({ type: "showProjects", botId: owner.id, projectId: keep.id }), rail ? "icons" : "comfortable");
      const row = find('[data-sidebar-project-row="p-nimbus"]')!;
      const page = find("[data-project-page]");
      if (!last) expect(page).toBeTruthy();
      if (rail || how === "keyboard") {
        row.focus();
        await act(async () => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true })); });
        await settle();
      } else await push("[data-sidebar-project-menu]");
      await push("[data-project-delete]");
      await push("[data-confirm-action]");
      expect(row.isConnected).toBe(false);
      expect(find("[data-project-page]")).toBe(page);
      expect(document.activeElement?.matches(last ? "[data-sidebar-projects-new]" : '[data-sidebar-project-row="p-keep"]')).toBe(true);
      if (rail) {
        await push("[data-sidebar-projects-new]");
        expect(find('[data-project-dialog="new"]')).toBeTruthy();
      }
    } finally {
      remaining = undefined;
      deletable = false;
    }
  });

  // #11462: the row's menu, opened with Shift+F10 while its project is the open page
  it.each(LAYOUTS)("in %s, the open project deleted from its row leaves the focus on the list and closes the drawer", async (layout) => {
    localStorage.setItem("sagax.interfaceLayout.v1", layout);
    deletable = true;
    try {
      await render(undefined, open);
      find('[data-sidebar-project-row="p-nimbus"]')!.focus();
      await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true })); });
      await settle();
      closeDrawer.mockClear();
      await push("[data-project-delete]");
      await push("[data-confirm-action]");
      expect(find("[data-projects-page]")).toBeTruthy();
      expect(document.activeElement).toBe(find('[data-projects-page] [data-project-card="p-left"]'));
      expect(closeDrawer).toHaveBeenCalledTimes(1);
    } finally {
      deletable = false;
    }
  });

  it.each(LAYOUTS)("in %s, an editor nobody typed in never brings an old text back", async (layout) => {
    await show(layout);
    await push("[data-project-instructions-edit]");
    // while it is open, it follows what is saved
    await changeElsewhere("Newer text");
    expect(editor()!.value).toBe("Newer text");
    expect(find("[data-project-instructions-conflict]")).toBeNull();
    await leave();
    await changeElsewhere("Newest text");
    await back();
    if (layout === "grok") await push("[data-project-details-toggle]");
    expect(editor()).toBeNull();
    expect(find("[data-project-instructions-preview]")!.textContent).toBe("Newest text");
  });

  it("Add instructions opens the editor again after Cancel", async () => {
    localStorage.setItem("sagax.interfaceLayout.v1", "grok");
    instructions = "";
    const bare = nimbusBot();
    bare.projects = [{ id: "p-nimbus", name: "Nimbus", project: { updatedAt: 1 } }] as unknown as Bot["projects"];
    await render([bare], open);
    for (let round = 0; round < 2; round++) {
      await push("[data-project-open-instructions]");
      expect(document.activeElement).toBe(editor());
      expect(editor()).toBeTruthy();
      await push("[data-project-instructions-cancel]");
      expect(editor()).toBeNull();
    }
  });

  it("a save that ends late leaves the words typed since then", async () => {
    await show("grok");
    await push("[data-project-instructions-edit]");
    await type(editor(), "First words");
    let release = () => {};
    holdSave = new Promise((resolve) => { release = resolve; });
    await push("[data-project-instructions-save]");
    await press("Escape");
    await push("[data-project-details-toggle]");
    await type(editor(), "First words, then more");
    release();
    await settle();
    expect(instructions).toBe("First words");
    // its own save is no change from somewhere else
    await changeElsewhere("First words");
    expect(find("[data-project-instructions-conflict]")).toBeNull();
    await push("[data-detail-panel-close]");
    await push("[data-project-details-toggle]");
    expect(editor()!.value).toBe("First words, then more");
  });

  it.each(LAYOUTS.flatMap((layout) => (["mine", "saved"] as const).map((choice) => [layout, choice] as const)))("in %s, words that meet a newer saved text wait for the person's choice (%s)", async (layout, choice) => {
    await show(layout);
    await push("[data-project-instructions-edit]");
    await type(editor(), "My words");
    await leave();
    await changeElsewhere("Their words");
    await back();
    if (layout === "grok") await push("[data-project-details-toggle]");
    expect(editor()!.value).toBe("My words");
    expect(find("[data-project-instructions-conflict]")!.textContent).toContain("Their words");
    await noticeRead();
    await push(choice === "mine" ? "[data-project-instructions-save]" : "[data-project-instructions-cancel]");
    expect(editor()).toBeNull();
    expect(instructions).toBe(choice === "mine" ? "My words" : "Their words");
    expect(find("[data-project-instructions-preview]")!.textContent).toBe(instructions);
  });

  // #11462: Save becomes "Save mine anyway" on the same button when a newer text arrives
  it.each(["a press begun before the notice", "a press just as the notice appears", "a key held since before the notice"])("%s does not replace the newer text", async (how) => {
    await show("grok");
    await push("[data-project-instructions-edit]");
    await type(editor(), "My words");
    const save = find("[data-project-instructions-save]")!;
    if (how === "a press begun before the notice") save.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    if (how === "a key held since before the notice") save.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    await changeElsewhere("Their words");
    expect(find("[data-project-instructions-conflict]")).toBeTruthy();
    if (how !== "a press just as the notice appears") await noticeRead();
    if (how === "a key held since before the notice") save.dispatchEvent(new KeyboardEvent("keydown", { key: " ", repeat: true, bubbles: true }));
    await push("[data-project-instructions-save]");
    expect(instructions).toBe("Their words");
    expect(editor()!.value).toBe("My words");
    await noticeRead();
    save.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    await push("[data-project-instructions-save]");
    expect(instructions).toBe("My words");
    expect(editor()).toBeNull();
  });

  // a browser clicks a button at each keydown of Enter, repeats included, unless the page refuses it
  const enter = async (repeat = false) => {
    const save = find("[data-project-instructions-save]")!;
    save.focus();
    if (save.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true }))) await click(save);
  };
  const conflict = async () => {
    await show("grok");
    await push("[data-project-instructions-edit]");
    await type(editor(), "My words");
  };
  const kept = () => {
    expect(instructions).toBe("Their words");
    expect(editor()!.value).toBe("My words");
  };

  it.each(["the notice is there before the first click", "the first click finds the change"])("Enter held on Save never replaces the newer text (%s)", async (when) => {
    await conflict();
    if (when === "the first click finds the change") instructions = "Their words";
    else await changeElsewhere("Their words");
    await enter();
    expect(find("[data-project-instructions-conflict]")).toBeTruthy();
    await noticeRead();
    for (let i = 0; i < 3; i++) await enter(true);
    kept();
  });

  it("Enter pressed again and again counts only once the notice could be read", async () => {
    await conflict();
    await changeElsewhere("Their words");
    for (let i = 0; i < 3; i++) await enter();
    kept();
    await noticeRead();
    await enter();
    expect(instructions).toBe("My words");
  });

  it("a click 450 ms after the notice is still too early", async () => {
    await conflict();
    await changeElsewhere("Their words");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
    await push("[data-project-instructions-save]");
    kept();
  });

  it.each(["pointerup", "pointercancel", "blur"])("a press that ended without a click (%s) does not swallow a later one", async (how) => {
    await conflict();
    const save = find("[data-project-instructions-save]")!;
    if (how === "blur") {
      save.focus();
      save.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
      editor()!.focus();
    } else {
      save.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      // let go beside the button
      document.body.dispatchEvent(new MouseEvent(how, { bubbles: true, clientX: 900, clientY: 900 }));
    }
    await changeElsewhere("Their words");
    await noticeRead();
    // a screen reader clicks with no press before it
    await push("[data-project-instructions-save]");
    expect(instructions).toBe("My words");
  });

  it.each(["outside and back", "a finger lifted on the button"])("a press still on its way to a click is remembered (%s)", async (how) => {
    await conflict();
    const save = find("[data-project-instructions-save]")!;
    save.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    if (how === "outside and back") save.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, buttons: 1, relatedTarget: document.body }));
    await changeElsewhere("Their words");
    await noticeRead();
    save.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    if (how !== "outside and back") save.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
    await push("[data-project-instructions-save]");
    kept();
  });

  it("Save asks first when the text changed somewhere else and nothing said so yet", async () => {
    await show("grok");
    await push("[data-project-instructions-edit]");
    await type(editor(), "My words");
    instructions = "Their words";
    await push("[data-project-instructions-save]");
    expect(instructions).toBe("Their words");
    expect(editor()!.value).toBe("My words");
    expect(find("[data-project-instructions-conflict]")!.textContent).toContain("Their words");
    expect(document.activeElement).toBe(find("[data-project-instructions-save]"));
  });
});

describe("P10: a project's conversation", () => {
  it("its header says Nimbus ›, and a click goes back to the project's page", async () => {
    localStorage.setItem("sagax.projects.v1", "on");
    const inProject = nimbusBot();
    inProject.threadId = "t-mockups";
    await render([inProject]);
    const crumb = host.querySelector('[data-project-crumb="p-nimbus"]')!;
    expect(crumb).toBeTruthy();
    expect(host.querySelector("[data-project-conversation-title]")!.textContent).toBe("🌀NimbusHome page mockups");
    expect(crumb.getAttribute("title")).toContain("This computer");
    await click(crumb);
    expect(host.querySelector('[data-project-page="p-nimbus"]')).toBeTruthy();
  });

  it("opens on its own with one conversation while Projects is on; the stream stays put when off", () => {
    const actions: Action[] = [];
    const target = nimbusBot();
    openBotThread((action) => actions.push(action), target, "t-mockups", false);
    // off: the bot's one conversation opens, never the project's thread
    expect(actions.some((action) => action.type === "switchTask" && action.threadId === "t-mockups")).toBe(false);
    localStorage.setItem("sagax.projects.v1", "on");
    actions.length = 0;
    openBotThread((action) => actions.push(action), target, "t-mockups", false);
    expect(actions).toEqual([{ type: "select", id: "b-nimbus" }, { type: "switchTask", botId: "b-nimbus", threadId: "t-mockups" }]);
  });

  it("the thread menu says Move to a project while Projects is on", async () => {
    const menu = (page: "main" | "move") => createElement(ThreadMenuItems, {
      task: { threadId: "t-plain", title: "A reading list", projectId: "f-plain" }, actions: { onRename() {}, onDelete() {}, onMove() {} } as never,
      folders: [{ id: "f-plain", name: "Reading" }], page, onPage() {}, onClose() {}, regenerating: false, onRegenerate() {}, closing: false, onCloseThread() {},
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => { root.render(menu("main")); });
    expect(host.textContent).toContain("Move to folder");
    localStorage.setItem("sagax.projects.v1", "on");
    await act(async () => { root.render(menu("move")); });
    expect(host.textContent).toContain("Move to a project");
    expect(host.querySelector("[data-thread-menu-project-help]")).toBeTruthy();
  });

  it("the switch's row shows in Settings now that every lot is wired", () => {
    const entry = personalizeEntry("projects");
    expect(entry.wired).toBe(true);
    expect(personalizeVisible(entry, { followUpsOn: false, remoteActive: false })).toBe(true);
  });
});
