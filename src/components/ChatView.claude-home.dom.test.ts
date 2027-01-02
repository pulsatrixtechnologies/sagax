// @vitest-environment happy-dom
// Interface presets, lot D3d (M-20261217-036, #8342): the Claude layout's
// home. A new conversation greets the person by the time of day, with the
// bot's mascot and their first name, and asks no one whom the box writes to
// (#8702); the box sits under the greeting, on two rows, with the home's
// words. The default layout keeps today's empty conversation. One
// rule says when the home shows: the greeting and the box read it alike, on
// New in the single conversation (threads hidden) too, never in a side chat.
import { createElement, type ComponentProps } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState, Bot, InstanceInfo } from "@/state/store";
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
vi.mock("./ModelPicker", () => ({ ModelPicker: (_props: ComponentProps<typeof ModelPicker>) => createElement("span") }));

const { ChatView } = await import("./ChatView");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
const { defaultUiLayout, getUiLayout, setUiLayout } = await import("@/lib/ui-layout/preference");
const { hideInZone, moveInZone } = await import("@/lib/ui-layout/draft");
const { setLocale } = await import("@/lib/i18n");
setLocale("en");

const bot: Bot = {
  id: "nova", threadId: "fresh", name: "Nova", title: "Chief of staff", description: "I keep an eye on the team.", color: "green",
  notifications: true, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: "fresh", title: "New conversation", createdAt: 1 }],
} as Bot;

let host: HTMLDivElement;
let root: Root;
async function render(layout: "sagax" | "claude", hour = 9, name = "Alex Gagnon", shown: Bot = bot, extra: Partial<AppState> = {}, side?: { label: string }) {
  vi.setSystemTime(new Date(2026, 11, 17, hour, 0, 0));
  await act(async () => { interfaceLayoutChoice.set(layout); });
  fixture.state = { bots: [shown], selectedId: shown.id, activeView: "chat", config: { profile: { name } } as AppState["config"], ...extra };
  await act(async () => { root.render(createElement(ChatView, { bot: shown, ...(side ? { side: side as never } : {}) })); });
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
}
const q = (selector: string) => host.querySelector<HTMLElement>(selector);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the Claude layout's home", () => {
  it("greets the person by the time of day, with the bot's mascot and their first name", async () => {
    await render("claude", 9);
    const home = q("[data-greeting-home]")!;
    expect(home.querySelector("[data-greeting-line]")!.textContent).toBe("Morning, Alex");
    expect(home.querySelector("[data-greeting-line]")!.previousElementSibling).not.toBeNull();
    await render("claude", 15);
    expect(q("[data-greeting-line]")!.textContent).toBe("Afternoon, Alex");
    await render("claude", 21);
    expect(q("[data-greeting-line]")!.textContent).toBe("Evening, Alex");
    await render("claude", 2);
    expect(q("[data-greeting-line]")!.textContent).toBe("Evening, Alex");
  });

  it("wraps a long greeting on a narrow column instead of cutting it", async () => {
    await render("claude", 15, "Camille Tremblay");
    const line = q("[data-greeting-line]")!;
    expect(line.textContent).toBe("Afternoon, Camille");
    expect(line.className).not.toContain("truncate");
    expect(line.className).not.toContain("whitespace-nowrap");
    expect(line.className).toContain("break-words");
    expect(line.parentElement!.className).toContain("max-w-full");
  });

  it("says the greeting alone when the person has no name", async () => {
    await render("claude", 9, "");
    expect(q("[data-greeting-line]")!.textContent).toBe("Morning");
  });

  it("asks no one whom the box writes to on an empty chat (#8702)", async () => {
    await render("claude");
    expect(q("[data-greeting-to]")).toBeNull();
    expect(q("[data-compose-to]")).toBeNull();
  });

  it("puts the box under the greeting, on two rows, with the home's words", async () => {
    await render("claude");
    expect(q("[data-greeting-host]")).not.toBeNull();
    expect(q("[data-composer-box]")!.dataset.composerInline).toBeUndefined();
    expect(q("[data-composer-box] textarea")!.getAttribute("placeholder")).toBe("How can I help you today?");
  });

  it("shows the conversation itself, whatever the Conversation threads choice: a fresh topic of the one conversation never covers it here (#10941, M-20261219-003)", async () => {
    // threads hidden in Settings, and a fresh topic asked in another layout
    const talked = {
      ...bot, threadId: "now",
      messages: [{ id: "m1", role: "bot", kind: "text", text: "Live answer", at: 3 }],
      tasks: [{ threadId: "first", title: "Invoices", createdAt: 1 }, { threadId: "now", title: "Backups", createdAt: 3, updatedAt: 4 }],
    } as Bot;
    await render("claude", 9, "Alex Gagnon", talked, { freshTopic: { nova: { threadId: "now", auto: false } } } as Partial<AppState>);
    expect(host.textContent).toContain("Live answer");
    expect(q("[data-greeting-home]")).toBeNull();
    expect(q("[data-composer-box] textarea")!.getAttribute("placeholder")).toBe("Reply\u2026");
  });

  it("hides the greeting or the latest pages in Customize, the box staying in its place (#10941)", async () => {
    setUiLayout(hideInZone(getUiLayout(), "home", "greeting"));
    try {
      await render("claude");
      expect(q("[data-greeting-home]")).toBeNull();
      expect(q("[data-greeting-host]")).not.toBeNull();
      expect(q("[data-home-pages]")).not.toBeNull();
      act(() => setUiLayout(hideInZone(getUiLayout(), "home", "pages")));
      expect(q("[data-home-pages]")).toBeNull();
    } finally { act(() => setUiLayout(defaultUiLayout())); }
  });

  it("swaps the greeting and the latest pages around the box once the person moves one (#10941)", async () => {
    await render("claude");
    expect(q("[data-home-above] [data-greeting-home]")).not.toBeNull();
    expect(q("[data-home-under] [data-home-pages]")).not.toBeNull();
    try {
      act(() => setUiLayout(moveInZone(getUiLayout(), "home", "pages", 0)));
      expect(q("[data-home-above] [data-home-pages]")).not.toBeNull();
      expect(q("[data-home-under] [data-greeting-home]")).not.toBeNull();
      // alone, each keeps the place it has by default
      act(() => setUiLayout(hideInZone(getUiLayout(), "home", "greeting")));
      expect(q("[data-home-under] [data-home-pages]")).not.toBeNull();
    } finally { act(() => setUiLayout(defaultUiLayout())); }
  });

  it("fades the greeting in once, never again on a redraw or a move (#11804)", async () => {
    await render("claude");
    const home = q("[data-greeting-home]")!;
    expect(home.hasAttribute("data-greeting-enter")).toBe(true);
    // the mascot's own animations say nothing of the greeting's
    act(() => { q("[data-greeting-line]")!.dispatchEvent(new Event("animationend", { bubbles: true })); });
    expect(home.hasAttribute("data-greeting-enter")).toBe(true);
    act(() => { home.dispatchEvent(new Event("animationend", { bubbles: true })); });
    await render("claude", 15);
    expect(q("[data-greeting-home]")).toBe(home);
    expect(home.hasAttribute("data-greeting-enter")).toBe(false);
    try {
      act(() => setUiLayout(moveInZone(getUiLayout(), "home", "pages", 0)));
      expect(q("[data-home-under] [data-greeting-home]")!.hasAttribute("data-greeting-enter")).toBe(false);
    } finally { act(() => setUiLayout(defaultUiLayout())); }
  });

  it("draws no greeting in a side chat, where the box stays in its place", async () => {
    await render("claude", 9, "Alex Gagnon", bot, {}, { label: "Side" });
    expect(q("[data-greeting-host]")).toBeNull();
    expect(q("[data-greeting-home]")).toBeNull();
    expect(q("[data-composer-box] textarea")!.getAttribute("placeholder")).not.toBe("How can I help you today?");
  });

  it("keeps today's empty conversation in the default layout", async () => {
    await render("sagax");
    expect(q("[data-greeting-home]")).toBeNull();
    expect(q("[data-greeting-host]")).toBeNull();
    expect(host.textContent).toContain("I keep an eye on the team.");
    expect(q("[data-composer-box] textarea")!.getAttribute("placeholder")).toBe("Message Nova · Chief of staff");
  });
});
