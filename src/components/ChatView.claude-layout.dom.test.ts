// @vitest-environment happy-dom
// Interface presets, lot D3b (M-20261217-036, #8340): the Claude layout's
// conversation. "Bot / thread" at the top left on a hairline with "…" (the
// conversation menu, Private in it); the last reply's actions kept beneath
// it; the page card as a file; the box on one line with the layout's words;
// under it the one-line note on the left and the model on the right
// (D-20261217-024), the model rendered once. The default layout draws
// today's conversation. What the person hid in Customize stays hidden in
// this layout too, zone by zone (D-20261127-004).
import { createElement, type ComponentProps } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState, Bot, InstanceInfo, Message } from "@/state/store";
import type { ModelPicker } from "./ModelPicker";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), state: {} as Partial<AppState> }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test" } as InstanceInfo], ...fixture.state },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useCaptionChrome: () => ({}),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "x", message: "" } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: vi.fn() }));
vi.mock("./ModelPicker", () => ({ ModelPicker: (_props: ComponentProps<typeof ModelPicker>) => createElement("span", { "data-test-model-picker": "" }) }));

const { ChatView } = await import("./ChatView");
const { WatchScreenButton } = await import("./WatchScreenButton");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
const { setLocale } = await import("@/lib/i18n");
const { getUiLayout, setUiLayout, resetUiLayoutStoreForTests } = await import("@/lib/ui-layout/preference");
const { hideInZone, nudgeInZone } = await import("@/lib/ui-layout/draft");
setLocale("en");

const from = { botId: "atlas", name: "Atlas", color: "blue" as const };
const bot: Bot = {
  id: "atlas", threadId: "main", name: "Atlas", title: "Service desk", description: "", color: "blue",
  notifications: true, unread: false, busy: false, messages: [], owner: "local",
  modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: "main", title: "This week's tickets", createdAt: 1 }],
} as Bot;
const messages: Message[] = [
  { id: "u1", role: "user", kind: "text", at: 1_000, text: "Show me this week's open tickets." },
  { id: "b1", role: "bot", kind: "text", at: 2_000, text: "Here are the 4 open tickets.", from },
  { id: "u2", role: "user", kind: "text", at: 3_000, text: "Turn it into a page." },
  { id: "p1", role: "bot", kind: "text", at: 4_000, text: "Monthly report", from, pagePublish: { pageId: "demo-report-0001", version: 3, title: "Monthly report" } } as Message,
  { id: "b2", role: "bot", kind: "text", at: 5_000, text: "The report is ready.", from },
];

let host: HTMLDivElement;
let root: Root;
async function render(layout: "sagax" | "claude", shown: Bot = bot) {
  await act(async () => { interfaceLayoutChoice.set(layout); });
  const current = { ...shown, messages: shown.messages?.length ? shown.messages : messages };
  fixture.state = { bots: [current], selectedId: current.id, activeView: "chat" };
  await act(async () => { root.render(createElement(ChatView, { bot: current })); });
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
}
const q = (selector: string) => host.querySelector<HTMLElement>(selector);

beforeEach(() => {
  fixture.dispatch.mockClear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  interfaceLayoutChoice.set("sagax");
  resetUiLayoutStoreForTests();
  vi.unstubAllGlobals();
});

describe("the Claude layout's conversation", () => {
  // beside ui-press, a transition utility would replace the shared list (styles.css)
  it.each(["claude", "sagax"] as const)("answers a press on Share and Watch in the %s layout's head only where it is Claude's (#11804)", async (layout) => {
    await render(layout);
    const share = q("[data-chat-share-pill]")!;
    expect(share.classList.contains("ui-press")).toBe(layout === "claude");
    expect(share.classList.contains("transition-colors")).toBe(layout !== "claude");
    const live = { id: "tool", role: "bot", kind: "activity", at: 1, tool: { name: "mcp__computer__click" } } as Message;
    await act(async () => { root.render(createElement(WatchScreenButton, { messages: [live], liveTools: new Set(["tool"]), place: "cloud" })); });
    expect(q("[data-testid='watch-screen']")!.classList.contains("ui-press")).toBe(layout === "claude");
  });

  it("names the bot and the thread at the top left, on a hairline, with Private at the top right and in the conversation's menu (#8702)", async () => {
    await render("claude");
    const header = q("[data-chat-header-bar]")!;
    expect(header.className).toContain("border-b");
    const crumb = header.querySelector<HTMLElement>("[data-chat-breadcrumb]")!;
    expect(crumb.textContent).toContain("Atlas");
    expect(crumb.textContent).toContain("/");
    expect(crumb.textContent).toContain("This week's tickets");
    // The crumb sits in the flow beside the controls, which already take
    // their own space: no reserve is subtracted from its cap, so a short
    // name is never cut with empty room left (#10229). The 70% cap stays.
    const centerStyle = header.querySelector("[data-chat-header-center]")!.getAttribute("style") ?? "";
    expect(centerStyle).not.toContain("--header-controls-reserve");
    expect(centerStyle).toContain("70%");
    // the share pill holds the header's right as well as the menu's row; the bot panel stays at its right
    expect(header.querySelector("[data-chat-share-pill]")).not.toBeNull();
    expect(header.querySelector("[data-chat-bot-panel]")).not.toBeNull();
    const more = crumb.querySelector<HTMLButtonElement>("[data-conversation-menu]")!;
    await act(async () => { more.click(); });
    // the menu portals to the body (#8499): the share row lives there, not in the crumb
    expect(document.querySelector("[data-conversation-share]")).not.toBeNull();
  });

  it("keeps the last reply's actions in sight beneath it, and only the last one's", async () => {
    await render("claude");
    const last = [...host.querySelectorAll<HTMLElement>('[data-retro-role="bot"] [data-message-bar]')].at(-1)!;
    expect(last.className).toContain("opacity-100");
    expect(last.className).toContain("basis-full");
    const first = host.querySelector<HTMLElement>('[data-retro-role="bot"] [data-message-bar]')!;
    expect(first).not.toBe(last);
    expect(first.className).not.toContain("basis-full");
  });

  it("writes replies on the page, in a 750 px column, where the default layout draws a bubble in 960 px (#10941)", async () => {
    const reply = () => [...host.querySelectorAll<HTMLElement>("[data-retro-role='bot'] [data-chat-bubble]")].at(-1)!;
    await render("claude");
    expect(reply().className).not.toContain("bg-bubble-bot");
    expect(q("[data-transcript-viewport] .max-w-\\[750px\\]")).not.toBeNull();
    expect(q("[data-composer-shell]")!.className).toContain("100%-750px");
    await render("sagax");
    expect(reply().className).toContain("bg-bubble-bot");
    expect(q("[data-transcript-viewport] .max-w-\\[750px\\]")).toBeNull();
    expect(q("[data-composer-shell]")!.className).toContain("100%-960px");
  });

  it("draws the page card as a file: its glyph, title and state, no preview", async () => {
    await render("claude");
    const card = q("[data-page-card]")!;
    expect(card).not.toBeNull();
    expect(card.querySelector("[data-page-thumb]")).toBeNull();
    expect(card.dataset.pageCardLook).toBe("file");
  });

  it("puts +, the field, the mic and send on one line, with the layout's words", async () => {
    await render("claude");
    // set on the box, so the row and the field keep their own classes (#8107);
    // a box too narrow for one line still wraps
    const box = q("[data-composer-box]")!;
    expect(box.dataset.composerInline).toBe("");
    expect(box.className).toContain("[&_[data-composer-row]>.order-first]:order-none");
    expect(q("[data-composer-row]")!.className).toContain("flex-wrap");
    expect(q("[data-composer-box] textarea")!.getAttribute("placeholder")).toBe("Reply…");
  });

  it("renders the model once, under the box on the right, beside who answers, whose tooltip is the note (D-20261217-024, #10941)", async () => {
    await render("claude");
    const pickers = host.querySelectorAll("[data-test-model-picker]");
    expect(pickers).toHaveLength(1);
    expect(q("[data-composer-box] [data-test-model-picker]")).toBeNull();
    const under = q("[data-composer-under-row]")!;
    const model = under.querySelector<HTMLElement>("[data-composer-under-model]")!;
    const who = under.querySelector<HTMLElement>("[data-composer-context]")!;
    expect(model.querySelector("[data-test-model-picker]")).not.toBeNull();
    expect(who.textContent).toBe("AtlasAuto");
    expect(who.title).toBe("Atlas is AI and can make mistakes.");
    // one line: the same row, the names give way (truncate), the model keeps its width
    expect(who.parentElement).toBe(model.parentElement);
    expect(who.parentElement!.className).not.toContain("flex-wrap");
    expect(who.className).toContain("min-w-0");
    expect(who.querySelector("[data-composer-context-bot] > :last-child")!.className).toContain("truncate");
    expect(model.className).toContain("shrink-0");
    // never folded into the + menu (the narrow box's Model row, #4093): the under row keeps it at every width
    expect(model.className).not.toContain("@max-");
  });

  it("leaves the model out under the box when Customize hides it in the message box, and nowhere else either (D-20261127-004)", async () => {
    setUiLayout(hideInZone(getUiLayout(), "composerBar", "model"));
    await render("claude");
    expect(q('[data-composer-under-model] [data-ui-movable="model"]')).toBeNull();
    expect(host.querySelectorAll("[data-test-model-picker]")).toHaveLength(0);
    // who answers keeps its line
    expect(q("[data-composer-context]")).not.toBeNull();
    // and the + menu draws no Model row in its place
    const plus = q("[data-composer-plus]")!;
    await act(async () => { plus.click(); });
    expect(document.querySelectorAll("[data-test-model-picker], [data-composer-model-value]")).toHaveLength(0);
  });

  it("orders and hides who answers and where, under the box, as a zone of Customize (#10941)", async () => {
    const shown = () => [...host.querySelectorAll<HTMLElement>("[data-composer-context] [data-ui-movable]")].map((node) => node.dataset.uiMovable);
    await render("claude");
    expect(shown()).toEqual(["bot", "place"]);
    act(() => setUiLayout(nudgeInZone(getUiLayout(), "composerContext", "place", -1)));
    expect(shown()).toEqual(["place", "bot"]);
    act(() => setUiLayout(hideInZone(getUiLayout(), "composerContext", "bot")));
    expect(shown()).toEqual(["place"]);
  });

  it("wears the message box's own ids on the model under the box, so the Customize mode can hide it there", async () => {
    await render("claude");
    const tagged = q('[data-composer-under-model] [data-ui-zone="composerBar"][data-ui-movable="model"]');
    expect(tagged?.querySelector("[data-test-model-picker]")).not.toBeNull();
  });

  it("draws no \u2026 on the title when Customize hides the conversation's menu, and keeps who sees the bot in reach (D-20261127-004)", async () => {
    setUiLayout(hideInZone(getUiLayout(), "conversationHeader", "exportMenu"));
    await render("claude");
    const header = q("[data-chat-header-bar]")!;
    expect(header.querySelector("[data-chat-breadcrumb]")).not.toBeNull();
    expect(header.querySelector("[data-conversation-menu]")).toBeNull();
    // the share pill comes back to its own place, as in the default layout
    expect(header.querySelector("[data-chat-share-pill]")).not.toBeNull();
  });

  it("ends a long bot name with an ellipsis before the header buttons, and a click on the name opens the panel", async () => {
    const long = "Marie-Antoinette Coordonnatrice des livraisons";
    await render("claude", { ...bot, name: long });
    const header = q("[data-chat-header-bar]")!;
    const name = header.querySelector<HTMLButtonElement>("[data-crumb-name]")!;
    expect(name.tagName).toBe("BUTTON");
    expect(name.classList.contains("ui-press")).toBe(true);
    expect(name.textContent).toBe(long);
    expect(name.className).toContain("truncate");
    expect(name.getAttribute("aria-expanded")).toBe("false");
    expect(name.getAttribute("aria-label")).toContain(long);
    // The thread title stays, and it yields before the name (#10513): it
    // shrinks first, down to its ellipsis, and only then does the name.
    const title = header.querySelector<HTMLElement>("[data-crumb-title]")!;
    expect(title.textContent).toBe("This week's tickets");
    expect(title.className).toContain("truncate");
    expect(title.className).toContain("shrink-[9999]");
    expect(title.className).toContain("min-w-[3ch]");
    expect(name.className).toContain("min-w-0");
    expect(name.className).not.toContain("shrink-");
    await act(async () => { name.click(); });
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "restoreBotPanel" });
  });

  it("leaves the bot name as text when this window cannot open a panel", async () => {
    vi.stubGlobal("ogb", { remoteClient: { active: true } });
    await render("claude");
    const name = q("[data-crumb-name]")!;
    expect(name.tagName).not.toBe("BUTTON");
    expect(name.textContent).toBe("Atlas");
    expect(q("[data-chat-bot-panel]")).toBeNull();
  });

  it("uses the compact box by default, its model in the bar, without Claude's note or model row", async () => {
    await render("sagax");
    const header = q("[data-chat-header-bar]")!;
    expect(header.className).not.toContain("border-b");
    expect(header.querySelector("[data-chat-breadcrumb]")).toBeNull();
    expect(header.querySelector("[data-chat-share-pill]")).not.toBeNull();
    expect(q("[data-composer-box] [data-test-model-picker]")).not.toBeNull();
    expect(q("[data-composer-note]")).toBeNull();
    expect(q("[data-composer-under-model]")).toBeNull();
    expect(q("[data-composer-box]")!.dataset.composerInline).toBe("");
    // #10143: the compact box keeps its model chip
    expect(q("[data-composer-model-chip] [data-test-model-picker]")).not.toBeNull();
    expect(q("[data-composer-box] textarea")!.getAttribute("placeholder")).toBe("Message Atlas · Service desk");
    expect(q("[data-page-card] [data-page-thumb]")).not.toBeNull();
    for (const node of host.querySelectorAll<HTMLElement>('[data-retro-role="bot"] [data-message-bar]')) expect(node.className).not.toContain("basis-full");
  });
});
