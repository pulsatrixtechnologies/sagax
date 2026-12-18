// @vitest-environment happy-dom
// The Memory records a reply used (#8324), drawn through the real chat list.
// Each chip sits under the reply it belongs to, says what it is and opens
// its record in the side panel, at the fact the reply used. The records are
// the bot's own person's: anyone else reads the names and opens nothing.
import { createElement, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { MyEngine } from "@/lib/perspicax-org";
import type { Bot, InstanceInfo, Message } from "@/state/store";
import type { ApprovalModeSelector } from "./ApprovalModeSelector";
import type { ModelPicker } from "./ModelPicker";

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(),
  engines: null as MyEngine[] | null,
  bots: [] as unknown[],
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, bots: fixture.bots, config: { viewer: { principalId: "pr_ada", role: "member" }, features: { showToolCalls: false } },
      instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test" } as InstanceInfo] },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  useMyEngines: () => fixture.engines,
}));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "x", message: "" } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/thread-preferences", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/thread-preferences")>(),
  useShowThreads: () => true, useThreadsMode: () => "header" as "one" | "header" | "sidebar",
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: vi.fn() }));
vi.mock("./SidebarPopoverMenu", async (importOriginal) => ({
  ...await importOriginal<typeof import("./SidebarPopoverMenu")>(),
  SidebarPopoverMenu: (props: { renderTrigger: (state: { open: boolean }) => unknown }) => props.renderTrigger({ open: false }),
}));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => null }));
vi.mock("./CitationUI", async (importOriginal) => ({
  ...await importOriginal<typeof import("./CitationUI")>(),
  CitationSelectionToolbar: () => createElement("span"),
}));
vi.mock("./ModelPicker", () => ({ ModelPicker: (_props: ComponentProps<typeof ModelPicker>) => createElement("span") }));
vi.mock("./ApprovalModeSelector", () => ({ ApprovalModeSelector: (_props: ComponentProps<typeof ApprovalModeSelector>) => createElement("span") }));

const { ChatView } = await import("./ChatView");

const messages: Message[] = [
  { id: "ask", role: "user", kind: "text", at: 1, text: "When is the Acme Furniture renewal?" },
  { id: "answer", role: "bot", kind: "text", at: 2, turnId: "turn-1", turnTerminal: true, turnSucceeded: true,
    text: "The renewal is on January 15.",
    memoryLean: [
      { id: "companies/acme-furniture", title: "Acme Furniture", facts: [{ mark: "b2c3", date: "2026-11-28", text: "Renewal on January 15" }] },
      { id: "people/ada-example", title: "Ada Example", facts: [{ mark: "d4e5", date: "2026-12-02", text: "Approves purchases" }] },
    ] },
  { id: "ask-2", role: "user", kind: "text", at: 3, text: "Something else: where is the dark theme?" },
  { id: "answer-2", role: "bot", kind: "text", at: 4, turnId: "turn-2", turnTerminal: true, turnSucceeded: true,
    text: "In Settings, under Appearance." },
];

const botOf = (ownerUserId: string): Bot => ({
  id: "bot", threadId: "selected", name: "Nimbus", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages, ownerUserId,
  modelSelection: { instanceId: "test", model: "profile-default" },
  tasks: [{ threadId: "selected", title: "Selected", createdAt: 1, busy: false, activity: "idle",
    modelSelection: { instanceId: "test", model: "thread-model" }, approvalMode: "ask" }],
});

let host: HTMLDivElement;
let root: Root;

function draw(ownerUserId: string) {
  const bot = botOf(ownerUserId);
  fixture.bots = [bot];
  flushSync(() => root.render(createElement(ChatView, { bot })));
}
const chips = () => [...host.querySelectorAll<HTMLElement>("[data-record-id]")];

beforeEach(() => {
  setLocale("en");
  fixture.dispatch.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the Memory records a reply used", () => {
  it("sit under the reply they belong to, never under a later reply", () => {
    draw("pr_ada");
    expect(chips().map((chip) => chip.textContent)).toEqual(["Acme Furniture", "Ada Example"]);
    for (const chip of chips()) expect(chip.closest("[data-mid]")?.getAttribute("data-mid")).toBe("answer");
    expect(host.querySelector('[data-mid="answer-2"] [data-record-id]')).toBeNull();
  });

  it("say what they are: a named group, a name and a tooltip on each chip", () => {
    draw("pr_ada");
    const group = chips()[0]!.closest('[role="group"]')!;
    expect(group.getAttribute("aria-label")).toBe("Memory used for this reply");
    for (const chip of chips()) {
      const name = chip.textContent!;
      expect(chip.tagName).toBe("BUTTON");
      expect(chip.getAttribute("aria-label")).toBe(`Open the memory record ${name}`);
      expect(chip.getAttribute("title")).toBe(`This reply used what your memory holds about ${name}. Click to open the record.`);
    }
  });

  it("open the record in the side panel, at the fact the reply used", () => {
    draw("pr_ada");
    flushSync(() => chips()[0]!.click());
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "openMemoryRecord", id: "companies/acme-furniture", mark: "b2c3" });
    flushSync(() => chips()[1]!.click());
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "openMemoryRecord", id: "people/ada-example", mark: "d4e5" });
  });

  it("are plain names for a person the records do not belong to: nothing looks like a button", () => {
    draw("pr_wren");
    expect(chips().map((chip) => chip.textContent)).toEqual(["Acme Furniture", "Ada Example"]);
    for (const chip of chips()) {
      expect(chip.tagName).not.toBe("BUTTON");
      expect(chip.querySelector("svg")).toBeNull();
      expect(chip.getAttribute("title")).toBe(`This reply used a memory record about ${chip.textContent}.`);
      flushSync(() => chip.click());
    }
    expect(fixture.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "openMemoryRecord" }));
  });
});
