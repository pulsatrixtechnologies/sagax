// @vitest-environment happy-dom
// The message bar's Stop moves and hides like the bar's other buttons
// (M-20261203-037). Hidden, it never takes away the way to stop a running
// turn: Escape in the empty message box still stops it. Moved left of the
// field, it stops the turn from there; while the person arranges the bar it
// shows even with no turn running, so it can be moved or hidden.
import { createElement, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import type { ModelPicker } from "./ModelPicker";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn() }));
vi.mock("../../shared/teach-task", () => ({ TEACH_TASK_OFFERED: false }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, api: vi.fn(async () => ({})), useStore: () => ({ state: { ...original.initialState, instances: [] }, dispatch: fixture.dispatch }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "x", message: "" } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: vi.fn() }));
vi.mock("./ModelPicker", () => ({ ModelPicker: (_props: ComponentProps<typeof ModelPicker>) => createElement("span", { "data-model-picker-mock": "" }) }));

const { Composer } = await import("./Composer");
const { ConfirmProvider } = await import("./ConfirmProvider");
const { UiCustomizeProvider, useUiCustomize } = await import("./ui-customize/UiCustomizeMode");
const { setLocale } = await import("@/lib/i18n");
const { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } = await import("@/lib/ui-layout/preference");
const { hideInZone } = await import("@/lib/ui-layout/draft");
const { stepComposerItem } = await import("@/lib/ui-layout/bot-panel-order");

const task = { threadId: "selected", title: "Selected", createdAt: 1, busy: false, activity: "idle", modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask" };
const bot = (busy: boolean): Bot => ({
  id: "bot", threadId: "selected", name: "Hollis", title: "", description: "", color: "teal" as Bot["color"],
  notifications: true, unread: false, busy, messages: [], modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ ...task, busy, activity: busy ? "working" : "idle" }],
} as Bot);

let begin: (() => void) | null = null;
function Begin() {
  const ui = useUiCustomize();
  begin = () => ui.begin();
  return null;
}

let host: HTMLDivElement;
let root: Root;
const render = (busy: boolean) => flushSync(() => root.render(createElement(ConfirmProvider, null,
  createElement(UiCustomizeProvider, null, createElement(Composer, { bot: bot(busy) }), createElement(Begin)))));
const $ = (selector: string) => host.querySelector<HTMLElement>(selector);
const escape = () => flushSync(() => $("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));

beforeEach(() => {
  setLocale("en");
  resetUiLayoutStoreForTests();
  fixture.dispatch.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ provider: "xai", available: false }), { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  resetUiLayoutStoreForTests();
  vi.unstubAllGlobals();
});

describe("the message bar's Stop in the person's layout (M-20261203-037)", () => {
  it("is gone when hidden, and Escape in the empty message box still stops the turn", () => {
    setUiLayout(hideInZone(defaultUiLayout(), "composerBar", "stop"));
    render(true);
    expect($("[data-composer-stop]")).toBeNull();
    expect($('[aria-label="Stop this turn"]')).toBeNull();
    escape();
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "interrupt", botId: "bot", threadId: "selected" });
  });

  it("stops the turn from the left of the field when the person moved it there", () => {
    setUiLayout(stepComposerItem(defaultUiLayout(), "stop", -1));
    render(true);
    const stop = $("[data-composer-stop]")!;
    expect(stop).not.toBeNull();
    expect(stop.closest("[data-composer-actions]")).toBeNull();
    flushSync(() => stop.click());
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "interrupt", botId: "bot", threadId: "selected" });
  });

  it("moves only Stop across the field in either direction with the arrow keys", async () => {
    render(true);
    flushSync(() => begin!());
    const stop = () => $('[data-composer-movable="stop"]')!;
    const move = async (key: "ArrowLeft" | "ArrowRight") => {
      flushSync(() => stop().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(document.activeElement).toBe(stop());
    };
    const bands = () => [...host.querySelectorAll(".composer-band")].map((band) =>
      [...band.querySelectorAll("[data-composer-movable]")].map((button) => button.getAttribute("data-composer-movable")));
    const initial = bands();
    await move("ArrowLeft");
    expect(bands()).toEqual([[...initial[0]!, "stop"], initial[1]!.slice(1)]);
    await move("ArrowRight");
    expect(bands()).toEqual(initial);
  });

  it("sits first right of the field by default, and shows while the bar is arranged even with no turn running", () => {
    render(true);
    expect($("[data-composer-actions] [data-composer-stop]")).not.toBeNull();
    render(false);
    expect($("[data-composer-stop]")).toBeNull();
    flushSync(() => begin!());
    const stop = $('[data-ui-zone="composerBar"][data-ui-movable="stop"]');
    expect(stop?.querySelector("[data-composer-stop]")).not.toBeNull();
    expect(stop?.getAttribute("aria-label")).toBe("Move the Stop button");
    // shown only to be arranged: a press stops nothing
    flushSync(() => stop!.querySelector<HTMLElement>("[data-composer-stop]")!.click());
    expect(fixture.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "interrupt" }));
  });
});
