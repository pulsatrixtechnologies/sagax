// @vitest-environment happy-dom
// Interface presets, lot D3c (M-20261217-036, #8341): the Claude layout's
// right pane, on the real ChatView, Composer, PageSurface and page card. A
// page opens beside the conversation, on its right; its head is a tab (the
// title, "…", close) with full screen and the bot panel at the pane's right
// end; its modes are in the tab's "…" menu (#8703); a floating bar holds pointer,
// Annotate, Edit and Ask the bot. The default layout keeps today's stage.
// The pane's panel button is the header's: hidden in Customize, it is drawn
// in neither (D-20261127-004).
// The harness is ChatView.page-real.dom.test.ts's.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AppState, Bot, InstanceInfo, Message } from "@/state/store";

// Thread mode on: these cases cover the Go to conversation chip, which the
// unified chat (the default) never draws (the owner 2026-11-06, unified-chat.guard.test.ts).
vi.mock("@/lib/thread-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/thread-preferences")>()),
  useShowThreads: () => true,
}));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Every observed element reports this width; `resize` changes it. */
const observed = vi.hoisted(() => ({ width: 1280, targets: new Map<Element, TestResizeObserver>() }));
class TestResizeObserver {
  constructor(readonly callback: ResizeObserverCallback) {}
  observe(target: Element) {
    observed.targets.set(target, this);
  }
  unobserve(target: Element) { observed.targets.delete(target); }
  disconnect() {
    for (const [target, observer] of observed.targets) if (observer === this) this.unobserve(target);
  }
}

const { ChatView } = await import("./ChatView");
const { BotEditorStore, initialState } = await import("@/state/store");
const { REDUCED_FADE_MS } = await import("./MenuMotion");
const { resetOpenPage } = await import("@/lib/open-page");
const { setLocale, t } = await import("@/lib/i18n");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
const { getUiLayout, setUiLayout, resetUiLayoutStoreForTests } = await import("@/lib/ui-layout/preference");
const { hideInZone } = await import("@/lib/ui-layout/draft");
setLocale("en");

const pageId = "pgRealFixture0001";
const title = "Synthetic quarterly report";
const at = new Date(2026, 9, 31, 9, 0).getTime();
const card = (id: string, version: number, parentId: string): Message => ({
  id, parentId, at: at + version, role: "bot", kind: "text", text: `${title} v${version}`,
  pagePublish: { pageId, version, title },
});
const transcript: Message[] = [
  { id: "ask", at, role: "user", kind: "text", text: "Draft the quarterly report as a page." },
  card("p1", 1, "ask"),
];
let versions = [1];

function profile(messages: Message[]): Bot {
  return {
    id: "scout", threadId: "scout-thread", name: "Scout", title: "", description: "", color: "green",
    notifications: true, unread: false, busy: false, messages, activeLeafId: messages.at(-1)?.id,
    modelSelection: { instanceId: "test", model: "m" },
    tasks: [{ threadId: "scout-thread", title: "Thread", createdAt: 1, busy: false, activity: "idle", unread: false, modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask" }],
  };
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
function summary() {
  return {
    id: pageId, title, status: "draft", access: "private", expiresAt: null, currentVersion: null,
    botId: "scout", threadId: "scout-thread", createdAt: at, updatedAt: at, expired: false, comments: 0,
    versions: versions.map((n) => ({ n, kind: "html", title, createdAt: at + n, state: "proposed", bytes: 900, botId: "scout" })),
  };
}
const summaryFetches: string[] = [];
async function route(input: RequestInfo | URL): Promise<Response> {
  const path = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
  if (path.startsWith("/api/pages/policy")) return json({ linkSharing: true, readerComments: true });
  const version = /^\/api\/pages\/[^/]+\/versions\/(\d+)$/.exec(path);
  if (version) return json({ version: { n: Number(version[1]), kind: "html", title, state: "proposed", previewPath: `/pages/preview/${pageId}/${version[1]}` } });
  if (/^\/api\/pages\/[^/?]+$/.test(path)) { summaryFetches.push(path); return json({ page: summary() }); }
  if (path.includes("/annotations") || path.includes("/comments")) return json({ annotations: [], comments: [] });
  return new Promise(() => {});
}

let state: AppState;
let dispatched: Action[];
let root: Root;
let container: HTMLDivElement;
let side: { label: string } | undefined;

async function draw() {
  const dispatch = (action: Action) => { dispatched.push(action); };
  const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const bot = state.bots.find((entry) => entry.id === "scout")!;
  const children = createElement(ChatView, { bot, ...(side ? { side: side as never } : {}) });
  await act(async () => { root.render(createElement(BotEditorStore, { value, children })); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
async function frames() {
  await act(async () => { await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))); });
}

async function openTheCard() {
  const button = container.querySelector<HTMLButtonElement>(`[data-page-card="${pageId}"] [data-page-open]`)
    ?? container.querySelector<HTMLButtonElement>(`[data-page-card="${pageId}"] button`);
  expect(button).not.toBeNull();
  button!.focus();
  await act(async () => { button!.click(); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await frames();
}

const host = () => container.querySelector<HTMLElement>("main, section")!;
const chatColumn = () => container.querySelector<HTMLElement>("[data-chat-column]")!;
const panel = () => container.querySelector<HTMLElement>("[data-page-panel]");

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const width = observed.width;
    const height = this.hasAttribute("data-composer-dock") ? 88 : 800;
    return { width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
});
afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
beforeEach(async () => {
  versions = [1];
  summaryFetches.length = 0;
  observed.width = 1280;
  side = undefined;
  dispatched = [];
  resetOpenPage();
  vi.stubGlobal("fetch", vi.fn(route));
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  state = {
    ...initialState,
    connected: true,
    selectedId: "scout",
    bots: [profile(transcript)],
    instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available" } } as InstanceInfo],
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await draw();
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  resetOpenPage();
});

const pane = () => container.querySelector<HTMLElement>(`[data-page-surface="${pageId}"]`)!;

afterEach(() => { interfaceLayoutChoice.set("sagax"); resetUiLayoutStoreForTests(); });

describe("the Claude layout's right pane", () => {
  it("opens the page beside the conversation, on its right, with the bot panel at the pane's top right", async () => {
    await act(async () => { interfaceLayoutChoice.set("claude"); });
    await draw();
    await openTheCard();
    expect(panel()?.getAttribute("data-page-surface-mode")).toBe("beside");
    expect(host().hasAttribute("data-page-beside")).toBe(true);
    // the conversation first, the page after it: the chat on the left, its edge on its right
    expect(chatColumn().className).toContain("border-r");
    expect(chatColumn().compareDocumentPosition(panel()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // the bot panel button moves to the pane (one button, the same toggle)
    expect(chatColumn().querySelector("[data-chat-bot-panel]")).toBeNull();
    await act(async () => { pane().querySelector<HTMLButtonElement>("[data-page-bot-panel]")!.click(); });
    // the same toggle as the conversation's own button (botPillActions): the panel closed, it reopens
    expect(dispatched.at(-1)).toEqual({ type: "restoreBotPanel" });
  });

  it("draws no panel button in the pane when Customize hides it in the header (D-20261127-004)", async () => {
    setUiLayout(hideInZone(getUiLayout(), "conversationHeader", "botPanel"));
    await act(async () => { interfaceLayoutChoice.set("claude"); });
    await draw();
    await openTheCard();
    expect(panel()?.getAttribute("data-page-surface-mode")).toBe("beside");
    expect(pane().querySelector("[data-page-header]")).not.toBeNull();
    expect(pane().querySelector("[data-page-bot-panel]")).toBeNull();
    expect(chatColumn().querySelector("[data-chat-bot-panel]")).toBeNull();
    // full screen keeps its place at the pane's end
    expect(pane().querySelector("[data-page-fullscreen]")).not.toBeNull();
  });

  it("draws the page's head as a tab, no modes bar under it (the modes stay in the tab's menu) and the floating tools", async () => {
    await act(async () => { interfaceLayoutChoice.set("claude"); });
    await draw();
    await openTheCard();
    const head = pane().querySelector<HTMLElement>("[data-page-header]")!;
    expect(head.dataset.pageHeaderLook).toBe("tab");
    const tab = head.querySelector<HTMLElement>("[data-page-tab]")!;
    expect(tab.textContent).toContain(title);
    expect(tab.querySelector("[data-page-close]")).not.toBeNull();
    expect(head.querySelector("[data-page-fullscreen]")).not.toBeNull();
    // #8703: the pane is a header of buttons, then the file; the modes live
    // in the tab's "…" menu, never in a second bar under the tab
    expect(pane().querySelector("[data-page-modes-bar]")).toBeNull();
    const more = head.querySelector<HTMLButtonElement>("[data-page-more]")!;
    await act(async () => { more.click(); });
    const menu = document.querySelector("[role='menu']");
    expect(menu?.textContent).toContain(t("pages.comments.title"));
    expect(menu?.textContent).toContain(t("pages.present"));
    const tools = pane().querySelector<HTMLElement>("[data-page-canvas-tools]")!;
    await act(async () => { tools.querySelector<HTMLButtonElement>("[data-page-canvas-tool='annotate']")!.click(); });
    expect(tools.querySelector("[data-page-canvas-tool='annotate']")!.getAttribute("aria-pressed")).toBe("true");
    await act(async () => { tools.querySelector<HTMLButtonElement>("[data-page-canvas-tool='pointer']")!.click(); });
    expect(tools.querySelector("[data-page-canvas-tool='pointer']")!.getAttribute("aria-pressed")).toBe("true");
    expect(tools.querySelector("[data-page-canvas-ask]")!.textContent).toBe(t("pages.canvas.ask", { name: "Scout" }));
  });

  it("opens the next page beside again after a close", async () => {
    await act(async () => { interfaceLayoutChoice.set("claude"); });
    await draw();
    await openTheCard();
    await act(async () => { pane().querySelector<HTMLButtonElement>("[data-page-close]")!.click(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, REDUCED_FADE_MS)); });
    await frames();
    await openTheCard();
    expect(panel()?.getAttribute("data-page-surface-mode")).toBe("beside");
  });

  it("keeps today's stage, head and menu in the default layout", async () => {
    await openTheCard();
    expect(panel()?.getAttribute("data-page-surface-mode")).toBe("stage");
    expect(pane().querySelector("[data-page-header]")!.getAttribute("data-page-header-look")).toBeNull();
    expect(pane().querySelector("[data-page-modes-bar]")).toBeNull();
    expect(pane().querySelector("[data-page-canvas-tools]")).toBeNull();
    expect(pane().querySelector("[data-page-bot-panel]")).toBeNull();
    expect(chatColumn().querySelector("[data-chat-bot-panel]")).not.toBeNull();
  });
});
