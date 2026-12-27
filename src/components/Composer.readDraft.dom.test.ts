// @vitest-environment happy-dom
// #9709: the draft can be heard before it is sent. The + menu offers it, the
// message player appears over the box, and neither the text nor the
// conversation changes.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { commitDraftText, currentDraftText } from "@/lib/drafts";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { speaker } from "@/lib/tts";

const dispatch = vi.fn();
let canRead = true;
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, bots: [bot], instances: [{ instanceId: "fake", driverKind: "claude", displayName: "Fake", capabilities: { queueing: true, agentsMcp: true } }] },
    dispatch,
  }) };
});
vi.mock("@/lib/voice-mode/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/voice-mode/api")>(),
  useVoiceModeStatus: () => ({ readAloud: canRead }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("./CallView", () => ({ CallButton: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

import { Composer } from "./Composer";

const bot: Bot = {
  id: "nova", threadId: "t-nova", name: "Nova", title: "Chief of staff", description: "",
  color: "green", notifications: false, unread: false, messages: [],
  modelSelection: { instanceId: "fake", model: "fake" },
};
const DRAFT = "bot:nova:t-nova";
const WORDS = "See you at noon.";

let root: Root;
let container: HTMLDivElement;
let prepareFails = false;
const click = (element: Element | null) => flushSync(() => (element as HTMLElement).click());
const openPlus = () => click(container.querySelector("[data-composer-plus]"));
const row = () => container.querySelector<HTMLElement>('[data-composer-plus-item="read-draft"]');
const player = () => container.querySelector<HTMLElement>("[data-read-aloud-player]");
const render = () => flushSync(() => root.render(createElement(Composer, { bot })));

beforeEach(() => {
  setLocale("en");
  canRead = true;
  prepareFails = false;
  dispatch.mockClear();
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/tts/prepare")) {
      return prepareFails
        ? Response.json({ error: "voice down" }, { status: 502 })
        : Response.json({ ready: true, readAloud: true, utterances: [WORDS] });
    }
    // The clip never arrives: the player stays up while the test looks at it.
    if (url.includes("/api/tts/speak")) return new Promise<Response>(() => {});
    return Response.json({});
  }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  commitDraftText(DRAFT, WORDS);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  flushSync(() => root.unmount());
  speaker.stop();
  container.remove();
  commitDraftText(DRAFT, "");
  interfaceLayoutChoice.set("sagax");
  vi.unstubAllGlobals();
});

describe("listening to a draft (#9709)", () => {
  it("is offered for a draft only, and only when reading is possible", () => {
    render();
    openPlus();
    expect(row()?.textContent).toContain("Read draft aloud");

    openPlus();
    canRead = false;
    openPlus();
    expect(row()).toBeNull();

    openPlus();
    canRead = true;
    commitDraftText(DRAFT, "   ");
    openPlus();
    expect(row()).toBeNull();
  });

  it("is offered in the Claude layout's own list too", () => {
    interfaceLayoutChoice.set("claude");
    render();
    openPlus();
    expect(row()).not.toBeNull();
  });

  it("plays in a player a pointer can reach, and closing it leaves the draft and sends nothing", async () => {
    render();
    openPlus();
    click(row());
    await vi.waitFor(() => expect(player()).not.toBeNull());
    // the composer dock takes no clicks outside this wrapper
    expect(player()!.closest(".pointer-events-auto")).not.toBeNull();

    openPlus();
    expect(row()?.textContent).toContain("Stop speaking");
    openPlus();

    click(player()!.querySelector('[aria-label="Stop speaking"]'));
    expect(player()).toBeNull();
    expect(currentDraftText(DRAFT)).toBe(WORDS);
    expect(dispatch.mock.calls.filter(([action]) => String(action.type).startsWith("send"))).toEqual([]);
  });

  it("says so in the composer's notice band when the voice fails", async () => {
    prepareFails = true;
    render();
    openPlus();
    click(row());
    await vi.waitFor(() => expect(container.textContent).toContain("Could not read your draft aloud"));
    expect(player()).toBeNull();
    expect(currentDraftText(DRAFT)).toBe(WORDS);
  });

  it("drops the notice once the draft is edited or emptied, as sending does", async () => {
    prepareFails = true;
    render();
    for (const next of [`${WORDS} Bring the plan.`, ""]) {
      commitDraftText(DRAFT, WORDS);
      openPlus();
      click(row());
      await vi.waitFor(() => expect(container.textContent).toContain("Could not read your draft aloud"));
      flushSync(() => commitDraftText(DRAFT, next));
      await vi.waitFor(() => expect(container.textContent).not.toContain("Could not read your draft aloud"));
    }
  });

  it("does not report a failure for words that are no longer in the box", async () => {
    let fail = () => {};
    const held = new Promise<Response>((resolve) => { fail = () => resolve(Response.json({ error: "voice down" }, { status: 502 })); });
    const rest = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes("/api/tts/prepare") ? held : rest(input, init)));
    render();
    openPlus();
    click(row());
    commitDraftText(DRAFT, "");
    fail();
    await vi.waitFor(() => expect(speaker.state.status).toBe("idle"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.textContent).not.toContain("Could not read your draft aloud");
  });

  it("stops when the composer is left: no voice without a control", async () => {
    render();
    openPlus();
    click(row());
    await vi.waitFor(() => expect(player()).not.toBeNull());
    flushSync(() => root.render(null));
    expect(speaker.state.status).toBe("idle");
  });
});
