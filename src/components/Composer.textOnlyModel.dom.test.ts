// @vitest-environment happy-dom
// #10557: a model listed as text only. A picture added to the message keeps its
// preview, the composer says before sending that this model cannot read
// pictures, and Send keeps the draft instead of dropping the picture.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Group, InstanceInfo } from "@/state/store";
import { currentDraftAttachments, restoreComposerDraft } from "@/lib/drafts";

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(),
  instances: [] as InstanceInfo[],
  bots: [] as Bot[],
  groups: [] as Group[],
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, api: vi.fn(async () => ({})), useStore: () => ({
    state: { ...original.initialState, bots: fixture.bots, groups: fixture.groups, instances: fixture.instances },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("./CallView", () => ({ CallButton: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

import { Composer } from "./Composer";
import { setLocale } from "@/lib/i18n";

const warning = "This model cannot read pictures. Remove the picture or choose a model that can.";
const bot = {
  id: "ada", threadId: "ada-thread", name: "Ada", title: "", description: "", color: "blue",
  notifications: false, unread: false, busy: false, messages: [], modelSelection: { instanceId: "words", model: "words-model" },
} as unknown as Bot;
const engine = (images: boolean): InstanceInfo => ({
  instanceId: "words", driverKind: "fake", displayName: "Fake",
  snapshot: { state: "available" }, models: { default: "words-model", options: [{ id: "words-model", label: "Words", images }] },
  capabilities: { agentsMcp: true, images: true },
} as unknown as InstanceInfo);
const draftId = "bot:ada:ada-thread";

let host: HTMLDivElement;
let root: Root;
const settle = async () => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync(() => {});
  }
};
const render = () => flushSync(() => root.render(createElement(Composer, { bot })));
const pasteImage = async () => {
  const transfer = new DataTransfer();
  transfer.items.add(new File([new Uint8Array([137, 80, 78, 71])], "sketch.png", { type: "image/png" }));
  host.querySelector("textarea")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  await settle();
};
const attachedImages = () => currentDraftAttachments(draftId).filter((attachment) => attachment.kind === "image");

beforeEach(() => {
  setLocale("en");
  fixture.dispatch.mockClear();
  fixture.bots = [bot];
  fixture.groups = [];
  fixture.instances = [engine(false)];
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ path: "/api/attachments/sketch.png", mime: "image/png", bytes: 4 }), { status: 200, headers: { "content-type": "application/json" } })));
  restoreComposerDraft(draftId, { text: "", attachments: [] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  restoreComposerDraft(draftId, { text: "", attachments: [] });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a picture for a text-only model", () => {
  it.each([false, true])("respects Auto's picture answer even when the catalog disagrees (%s)", async (reads) => {
    const auto = { ...bot, modelSelection: { ...bot.modelSelection, auto: true as const }, autoPictures: reads };
    fixture.bots = [auto];
    fixture.instances = [engine(!reads)];
    flushSync(() => root.render(createElement(Composer, { bot: auto })));
    await pasteImage();
    expect(attachedImages()).toHaveLength(1);
    expect(Boolean(host.querySelector("[data-composer-picture-unread]"))).toBe(!reads);
    if (reads) return;
    host.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await settle();
    expect(fixture.dispatch.mock.calls.some(([action]) => action.type === "send")).toBe(false);
    expect(attachedImages()).toHaveLength(1);
  });

  it("keeps its preview and is named unreadable before sending", async () => {
    render();
    expect(host.textContent).not.toContain(warning);
    await pasteImage();
    expect(attachedImages()).toHaveLength(1);
    expect(host.querySelector('img[alt="sketch.png"]')).not.toBeNull();
    expect(host.querySelector("[data-composer-picture-unread]")?.textContent).toBe(warning);
  });

  it("is not sent without the picture: the one line stays and no banner repeats it", async () => {
    render();
    await pasteImage();
    host.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await settle();
    expect(fixture.dispatch.mock.calls.map(([action]) => action).filter((action) => action.type === "send")).toEqual([]);
    // the line above the preview says it; a top banner would say it twice and outlive the picture
    expect(fixture.dispatch.mock.calls.map(([action]) => action).filter((action) => action.type === "error")).toEqual([]);
    expect(host.querySelectorAll("[data-composer-picture-unread]")).toHaveLength(1);
    expect(attachedImages()).toHaveLength(1);
  });

  it("names the bot in a room, where there is no model control", async () => {
    const group = {
      id: "room-1", threadId: "room-thread", name: "Room", memberIds: ["ada"], humanIds: [],
      defaultResponder: { kind: "member", botId: "ada" }, bulletin: "", unread: false, createdAt: 1,
      tasks: [{ threadId: "room-thread", title: "Room", createdAt: 1 }], messages: [],
    } as unknown as Group;
    fixture.groups = [group];
    const roomDraft = "group:room-1:room-thread";
    restoreComposerDraft(roomDraft, { text: "", attachments: [] });
    flushSync(() => root.render(createElement(Composer, { group, members: [bot] })));
    await pasteImage();
    expect(currentDraftAttachments(roomDraft)).toHaveLength(1);
    expect(host.querySelector("[data-composer-picture-unread]")?.textContent).toBe("Ada's model cannot read pictures. Remove the picture or mention another bot.");
    restoreComposerDraft(roomDraft, { text: "", attachments: [] });
  });

  it("says nothing for a model that reads pictures", async () => {
    fixture.instances = [engine(true)];
    render();
    await pasteImage();
    expect(attachedImages()).toHaveLength(1);
    expect(host.querySelector("[data-composer-picture-unread]")).toBeNull();
  });
});
