// @vitest-environment happy-dom
// The Inbox as a full page (#11389, J-112 A, J-113): the list and the open
// request side by side, one after the other on a narrow page; reading a
// request reads its conversation, the bell keeps its count; the tray's Expand
// brings its tab, filters and request; empty, filtered and failed states.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InboxApproval, InboxPayload } from "../../../shared/approvals-inbox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  payload: {} as unknown as InboxPayload,
  fails: false,
  calls: [] as string[],
  dispatch: [] as Array<{ type: string }>,
  reads: [] as string[],
  view: "inbox",
}));

vi.mock("@/lib/org-approval-policy", () => ({ useOrgApprovalPolicy: () => ({ alwaysAllow: true, orgRules: 0 }), noteOrgAlwaysAllowOff: () => {} }));
vi.mock("@/lib/bot-read-post", () => ({ botReadPoster: { read: (bot: string, thread: string) => { fixture.reads.push(`${bot}/${thread}`); return true; }, noteLine: () => {} } }));
vi.mock("@/components/Avatar", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/Avatar")>()),
  BotAvatar: ({ bot }: { bot: { name: string } }) => createElement("span", { "data-avatar": bot.name }),
}));
vi.mock("../lazy-screens", async () => ({ InboxTray: (await import("./InboxTray")).InboxTray }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  const task = (threadId: string, unread: boolean) => ({ threadId, title: threadId, createdAt: 1, unread });
  const bots = [
    { id: "b1", name: "Nova", color: "green", threadId: "t-a", tasks: [task("t-a", true)] },
    { id: "b2", name: "Pixel", color: "orange", threadId: "t-q", tasks: [task("t-q", true)] },
  ];
  return {
    ...original,
    useStore: () => ({
      state: { ...original.initialState, activeView: fixture.view, bots, groups: [] },
      dispatch: (action: { type: string }) => { fixture.dispatch.push(action); },
    }),
    api: async (path: string) => {
      fixture.calls.push(path);
      if (fixture.fails) throw new Error("down");
      if (path.startsWith("/api/approvals/journal")) return { days: 7, entries: [{ key: "e1", at: new Date().toISOString(), botId: "b1", botName: "Nova", threadId: "t-a", tool: "Bash", summary: "npm run lint", outcome: "allowed", decider: "no-card" }] };
      if (path === "/api/approvals?count=1") return { count: fixture.payload.pending.length };
      if (path.startsWith("/api/approvals")) return { ...fixture.payload, ignored: [] };
      throw new Error(`unexpected ${path}`);
    },
  };
});

const { InboxPage } = await import("./InboxPage");
const { InboxTrayHost } = await import("./InboxTrayHost");
const { SidebarInboxBell } = await import("../SidebarInboxBell");
const { publishInboxNotices } = await import("@/lib/inbox-notices");
const { closeInboxTray, inboxTrayOpen, openInboxPage, openInboxTray } = await import("@/lib/inbox-tray");
const { loadLocale, setLocale } = await import("@/lib/i18n");
const { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } = await import("@/lib/ui-layout/preference");

function permission(id: string, botId: string, botName: string, ageMin: number): InboxApproval {
  const at = Date.now() - ageMin * 60_000;
  return {
    key: `t-${id}:req-${id}`, threadId: `t-${id}`, requestId: `req-${id}`, botId, botName, threadTitle: `Topic ${id}`, scope: "mine", kind: "permission",
    at, decidable: true, bulk: true, tool: "Bash",
    message: { id: `m-${id}`, role: "bot", kind: "options", at, card: { title: "Approval needed", subtitle: "ls", toolInput: JSON.stringify({ command: "ls" }), options: ["Allow", "Deny"], requestId: `req-${id}`, tool: "Bash" } },
  };
}
function question(id: string, botId: string, botName: string, ageMin: number): InboxApproval {
  const at = Date.now() - ageMin * 60_000;
  return {
    ...permission(id, botId, botName, ageMin), kind: "question", bulk: "question",
    message: { id: `m-${id}`, role: "bot", kind: "options", at, card: { title: "Question", subtitle: "", options: [], requestId: `req-${id}`, tool: "AskUserQuestion", requestType: "question", questionRequest: { version: 1, questions: [{ question: "Which one?", options: [{ label: "Staging" }, { label: "Production" }] }] } } },
  };
}

let host: HTMLDivElement;
let root: Root;
let width = 1160;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
async function mount() {
  await act(async () => { root.render(createElement("div", null, createElement(SidebarInboxBell), createElement(InboxTrayHost), fixture.view === "inbox" ? createElement(InboxPage) : null)); });
  await settle();
}
async function click(element: Element | null | undefined) {
  if (!element) throw new Error("no element");
  await act(async () => { (element as HTMLElement).click(); });
  await settle();
}
const press = async (key: string) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); await settle(); };
const q = (selector: string) => host.querySelector<HTMLElement>(selector);
const rows = () => [...host.querySelectorAll("[data-inbox-page-list] [data-approval-row]")].map((row) => row.closest("[data-key]")!.getAttribute("data-key"));
const detail = () => q("[data-inbox-page-detail-pane] [data-inbox-open]")?.getAttribute("data-key") ?? null;
const badge = () => q("[data-inbox-badge]")?.getAttribute("data-inbox-badge") ?? null;

beforeEach(() => {
  setLocale("en");
  Object.assign(fixture, { calls: [], dispatch: [], reads: [], fails: false, view: "inbox" });
  fixture.payload = { pending: [permission("a", "b1", "Nova", 5), question("q", "b2", "Pixel", 60)], history: [], scopes: { org: false, team: false } };
  width = 1160;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  history.replaceState(null, "", "/");
  openInboxPage(() => {});
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => { closeInboxTray(); root.unmount(); });
  host.remove();
  publishInboxNotices([]);
  vi.restoreAllMocks();
});

describe("the Inbox page", () => {
  it("says so and offers Customize when both panes are hidden (#11438)", async () => {
    const layout = defaultUiLayout();
    setUiLayout({ ...layout, zones: { ...layout.zones, inboxPanes: { ...layout.zones.inboxPanes, hidden: ["list", "detail"] } } });
    try {
      await mount();
      expect(rows()).toEqual([]);
      expect(q('[data-ui-all-hidden="inboxPanes"] button')).not.toBeNull();
    } finally { resetUiLayoutStoreForTests(); }
  });

  it("lists every request oldest first and opens the first beside the list; a row opens its own", async () => {
    await mount();
    expect(rows()).toEqual(["t-q:req-q", "t-a:req-a"]);
    expect(detail()).toBe("t-q:req-q");
    expect(q("[data-page-subtitle]")?.textContent).toBe("Needs your reply · All bots");
    await click(q('[data-key="t-a:req-a"] button'));
    expect(detail()).toBe("t-a:req-a");
    expect(q('[data-key="t-a:req-a"] button')?.getAttribute("aria-current")).toBe("true");
    // the History's and the Journal's own fill: an inset one is the page's ground in several skins
    expect(q('[data-key="t-a:req-a"] button')?.classList.contains("bg-ink/[0.07]")).toBe(true);
    expect(q('[data-key="t-q:req-q"] button')?.classList.contains("bg-ink/[0.07]")).toBe(false);
    expect(rows()).toHaveLength(2);
    expect(location.hash).toBe("#inbox/page?open=t-a%3Areq-a");
  });

  it("reads the conversation of the request on screen and no other, and keeps the bell's count", async () => {
    await mount();
    expect(fixture.reads).toEqual(["b2/t-q"]);
    expect(badge()).toBe("2");
    await click(q('[data-key="t-a:req-a"] button'));
    expect(fixture.reads).toEqual(["b2/t-q", "b1/t-a"]);
    expect(badge()).toBe("2");
  });

  it("is two steps on a narrow page: nothing is read or answered before a row is opened", async () => {
    width = 390;
    await mount();
    expect(detail()).toBeNull();
    expect(fixture.reads).toEqual([]);
    q("[data-inbox-page]")!.focus();
    await press("s");
    expect(fixture.dispatch).toEqual([]);
    await click(q('[data-key="t-q:req-q"] button'));
    expect(detail()).toBe("t-q:req-q");
    expect(q("[data-inbox-page-list]")).toBeNull();
    expect(fixture.reads).toEqual(["b2/t-q"]);
    // answered: the list again, never the next request in the same place
    await click(q("[data-inbox-open] [data-ask-choice]"));
    expect(q("[data-inbox-page-list] [data-outcome=answer]")).not.toBeNull();
    expect(detail()).toBeNull();
  });

  it("answers J, Enter and a choice's letter from the keyboard", async () => {
    await mount();
    q("[data-inbox-page]")!.focus();
    await press("j");
    expect(detail()).toBe("t-a:req-a");
    await press("k");
    expect(detail()).toBe("t-q:req-q");
    await press("b");
    expect(q("[data-outcome=answer]")?.textContent).toContain("Production");
    expect(badge()).toBe("1");
  });

  it("narrows by bot and by kind, says so, and says when nothing matches", async () => {
    await mount();
    const pick = async (name: string, value: string) => {
      const select = q(`[data-inbox-page-filter=${name}]`) as HTMLSelectElement;
      await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
      await settle();
    };
    await pick("bot", "b1");
    expect(rows()).toEqual(["t-a:req-a"]);
    expect(q("[data-page-subtitle]")?.textContent).toBe("Needs your reply · Nova");
    await pick("kind", "question");
    expect(q("[data-approvals-empty=filtered]")).not.toBeNull();
    expect(badge()).toBe("2");
  });

  it("has its own empty and failed states, and tries again", async () => {
    fixture.fails = true;
    await mount();
    expect(q("[data-inbox-page-state=error]")).not.toBeNull();
    fixture.fails = false;
    fixture.payload = { ...fixture.payload, pending: [] };
    await click(q("[data-inbox-page-retry]"));
    expect(q("[data-inbox-page-state=empty]")?.textContent).toContain("All caught up");
  });

  it("takes what the tray is asked for while it is on screen", async () => {
    await mount();
    await act(async () => { openInboxTray({ filters: { tab: "history" } }); });
    await settle();
    expect(inboxTrayOpen()).toBeNull();
    expect(document.querySelector("[data-inbox-tray]")).toBeNull();
    expect(q("[data-inbox-page]")?.getAttribute("data-inbox-page")).toBe("history");
  });

  it("opens an answered request beside the History", async () => {
    fixture.payload = { ...fixture.payload, history: [{ at: new Date().toISOString(), decision: "user-approved", who: "Ada", botName: "Nova", tool: "Bash", summary: "pnpm test", threadId: "t-a", requestId: "r1" }] };
    openInboxPage(() => {}, { filters: { tab: "history" } });
    await mount();
    expect(q("[data-inbox-page-detail=history]")?.textContent).toContain("pnpm test");
    await click(q("[data-inbox-history-chat]"));
    expect(fixture.dispatch.map((action) => action.type)).toContain("select");
  });

  it("goes from the History to the Journal without carrying a row over", async () => {
    const at = new Date().toISOString();
    fixture.payload = { ...fixture.payload, history: [{ at, decision: "user-approved", who: "Ada", botName: "Nova", tool: "Bash", summary: "pnpm test", threadId: "t-a", requestId: "r1" }] };
    openInboxPage(() => {}, { filters: { tab: "history" } });
    await mount();
    await click(q('[data-page-tab="journal"]'));
    expect(q("[data-inbox-page-detail=journal]")?.textContent).toContain("npm run lint");
  });
});

describe("the page's filters", () => {
  const items = () => [...document.querySelectorAll("[data-item-menu=inbox-filters] button")];
  it("picks the bot and the kind in the head only; the menu holds the rest", async () => {
    await mount();
    expect(host.querySelectorAll(".lucide-list-filter, .lucide-sliders-horizontal")).toHaveLength(1);
    await click(q("[data-inbox-page] [data-inbox-filters]"));
    expect(items().some((item) => item.matches("[data-chip=risky]"))).toBe(true);
    expect(items().filter((item) => item.matches("[data-chip=bot], [data-bot], [data-chip=permission], [data-chip=question]"))).toEqual([]);
  });

  it.each(["pending", "journal"] as const)("gives the keyboard to the Filters menu as it opens, and takes it back on Escape: %s", async (tab) => {
    openInboxPage(() => {}, { filters: { tab } });
    await mount();
    const button = q("[data-inbox-page] [data-inbox-filters]")!;
    button.focus();
    await click(button);
    expect(document.activeElement).toBe(items()[0]);
    await press("ArrowDown");
    expect(document.activeElement).toBe(items()[1]);
    await press("End");
    expect(document.activeElement).toBe(items().at(-1));
    await press("Escape");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button);
  });

  it("names the Journal's results as results, and leaves the period to its menu", async () => {
    openInboxPage(() => {}, { filters: { tab: "journal" } });
    await mount();
    const select = q("[data-inbox-page-filter=kind]") as HTMLSelectElement;
    expect(select.getAttribute("aria-label")).toBe("Result");
    expect(select.options[0]!.textContent).toBe("All results");
    await click(q("[data-inbox-page] [data-inbox-filters]"));
    expect(items().length).toBeGreaterThan(0);
    expect(items().every((item) => item.matches("[data-journal-days]"))).toBe(true);
    await click(q('[data-page-tab="history"]'));
    expect((q("[data-inbox-page-filter=kind]") as HTMLSelectElement).options[0]!.textContent).toBe("All types");
  });
});

describe("the tray's way to the page", () => {
  it.each([["en", /(⌘|Ctrl)\+click: full page/], ["fr", /(⌘|Ctrl)\+clic : pleine page/]] as const)("is said on the bell, in its tooltip: %s", async (lang, words) => {
    if (lang === "fr") await loadLocale("fr");
    await mount();
    expect(q("[data-sidebar-inbox-bell]")!.title).toMatch(words);
    expect(q("[data-sidebar-inbox-bell]")!.getAttribute("aria-label")).not.toMatch(words);
  });

  it("expands with its tab, its filters and its open request, and reads what it shows", async () => {
    fixture.view = "chat";
    await mount();
    await act(async () => { openInboxTray({ key: "t-a:req-a" }); });
    await settle();
    expect(fixture.reads).toEqual(["b1/t-a"]);
    await click(document.querySelector("[data-inbox-expand]"));
    expect(fixture.dispatch.map((action) => action.type)).toEqual(["showInbox"]);
    expect(inboxTrayOpen()).toBeNull();
    fixture.view = "inbox";
    await mount();
    expect(detail()).toBe("t-a:req-a");
  });
});
