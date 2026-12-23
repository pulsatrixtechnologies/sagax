// @vitest-environment happy-dom
// #9970 on the reachable path (My profile > Memory > a bot's log > Edit): a
// line the bot appended while the person typed is kept and the save retries
// on the latest version; a real conflict keeps the typed draft instead of
// reloading the other version over it.
import { act, createElement, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../DesktopCapabilities", () => ({
  useDesktopCapabilities: () => ({ capabilities: { windowChrome: "default", host: { label: "Test" } } }),
  useCaptionChrome: () => ({ dragProps: {}, noDragStyle: undefined, controlsShiftStyle: undefined, padClass: "" }),
  useMacInsetChrome: () => ({ macInset: false, browser: false }),
}));

vi.mock("../ConfirmProvider", () => ({
  confirmAsync: vi.fn(async () => true),
  useConfirm: () => vi.fn(async () => true),
  discardConfirmRequest: (body?: string) => ({ title: "Discard", body }),
}));

vi.mock("../ChatMarkdown", () => ({
  ChatMarkdown: ({ text }: { text: string }) => createElement("div", { "data-chat-markdown": "" }, text),
}));
vi.mock("../markdown/MarkdownEditor", () => ({
  MarkdownEditor: ({ value, onChange }: { value: string; onChange: (next: string) => void }) => createElement("textarea", { "data-editor": "", value, readOnly: true, onChange: (event: { target: { value: string } }) => onChange(event.target.value) }),
}));
vi.mock("../panel-slot", () => ({
  usePanelSlot: () => null,
  PanelSlotProvider: ({ children }: { children: unknown }) => children,
}));

const OPENED = "# Run 1\n\nTidied three topics.\n";
const LOG = "memory/logs/run-1.md";
const puts: Array<{ text: string; expectedHash?: string }> = [];
/** The answers the next PUTs give: a 409 body or a saved document. */
let putAnswers: Array<{ conflict: boolean; current?: string; currentHash?: string; text?: string; hash?: string }> = [];

vi.mock("@/state/store", async () => {
  const actual = await vi.importActual<typeof import("@/state/store")>("@/state/store");
  return {
    ...actual,
    api: vi.fn(async (path: string) => {
      if (path === "/api/me/memory-records") return { kinds: [], me: null, migration: { state: "done" } };
      if (path.startsWith("/api/me/memory-records/")) return { records: [], hits: [], sources: [], notes: [] };
      if (path === "/api/memory-manager/sources") {
        return {
          sources: [{ id: "bot:atlas", kind: "bot", name: "Atlas", detail: "Bot memory", mayWrite: true, botId: "atlas", linked: true }],
          perspicax: { available: false },
        };
      }
      if (path.startsWith("/api/bots/atlas/memory/journal")) return { entries: [] };
      if (path.includes("/memory/file")) return { path: LOG, text: OPENED, hash: "h1", exists: true };
      if (path.startsWith("/api/bots/atlas/memory")) {
        return {
          botId: "atlas", workspacePath: "/tmp",
          index: { lines: 0, bytes: 0, maxLines: 200, maxBytes: 24000, loadedLines: 0, loadedBytes: 0, truncated: false, hash: "h" },
          topics: [],
          logs: [{ path: LOG, name: "run-1.md", bytes: OPENED.length, modifiedAt: Date.now() - 3_600_000 }],
        };
      }
      return {};
    }),
  };
});

const realFetch = globalThis.fetch;
beforeEach(() => {
  puts.length = 0;
  putAnswers = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (method !== "PUT" || !href.includes("/memory/file")) {
      return new Response(JSON.stringify({ error: "not stubbed" }), { status: 404, headers: { "content-type": "application/json" } });
    }
    const sent = JSON.parse(String(init?.body ?? "{}")) as { text?: string; expectedHash?: string };
    puts.push({ text: sent.text ?? "", expectedHash: sent.expectedHash });
    const answer = putAnswers.shift() ?? { conflict: false, text: "", hash: "h3" };
    if (answer.conflict) {
      return new Response(JSON.stringify({ error: "conflict", current: answer.current, currentHash: answer.currentHash }), { status: 409, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ path: LOG, text: answer.text, hash: answer.hash, exists: true, overview: { index: { lines: 0, bytes: 0, maxLines: 200, maxBytes: 24000, loadedLines: 0, loadedBytes: 0, truncated: false, hash: "h" }, topics: [], logs: [] } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

import { setLocale } from "@/lib/i18n";
import { resetAchievementsForTests } from "@/lib/achievements";
import { BotEditorStore, initialState, reducer, type AppState } from "@/state/store";
import { MyProfileHost } from "../my-profile/MyProfileHost";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const settle = async () => { await act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); }); };
const wait = async (ms = 20) => { await act(async () => { await new Promise((done) => setTimeout(done, ms)); }); };

function Harness() {
  const [current, dispatch] = useReducer(reducer, undefined, (): AppState => ({
    ...initialState,
    config: { profile: { name: "Sam Rivera" } } as unknown as AppState["config"],
    activeView: "memory",
    memoryManagerOpen: true,
    profileView: { view: "memory", nonce: 1 },
  }));
  const value = { state: current, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  return createElement(BotEditorStore, {
    value: value as never,
    children: createElement(MyProfileHost, { organization: true, onRoutinesBack: () => {}, onOpenRoom: () => {} }),
  });
}

describe("saving a bot log the bot appended to (the Memory page)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    resetAchievementsForTests({ status: "unavailable" });
    setLocale("en");
    window.localStorage.clear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => { root.render(createElement(Harness)); });
    await act(async () => { await vi.dynamicImportSettled(); });
    await vi.waitFor(() => expect(host.querySelector("[data-memory-views-menu]")).not.toBeNull());
    const click = async (selector: string) => {
      const element = document.querySelector(selector);
      expect(element, selector).toBeTruthy();
      await act(async () => { (element as HTMLElement).click(); });
      await settle();
      await wait();
      await settle();
    };
    await click("[data-memory-views-menu] summary");
    await click('[data-memory-open-view="notes"]');
    await vi.waitFor(async () => {
      await settle();
      expect(host.querySelector(`[data-memory-row-key="bot:atlas|${LOG}"]`)).not.toBeNull();
    });
    await click(`[data-memory-row-key="bot:atlas|${LOG}"] [data-memory-row-open]`);
    await vi.waitFor(() => expect(document.querySelector("[data-memory-note]")).not.toBeNull());
    await click("[data-memory-note-edit]");
    const editor = document.querySelector<HTMLTextAreaElement>("textarea[data-editor]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "# Run 1\n\nFixed the date.\n");
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
  });

  afterEach(() => {
    act(() => root.unmount());
    resetAchievementsForTests();
    host.remove();
    document.querySelectorAll("[data-anchored-menu]").forEach((menu) => menu.remove());
  });

  it("keeps the appended line and retries on the latest version", async () => {
    putAnswers = [
      { conflict: true, current: OPENED + "Reminder: check the vault.\n", currentHash: "h2" },
      { conflict: false, text: "# Run 1\n\nFixed the date.\nReminder: check the vault.\n", hash: "h3" },
    ];
    await act(async () => { (document.querySelector("[data-memory-note-save]") as HTMLElement).click(); });
    await settle();
    await wait();
    await settle();
    expect(puts.map((put) => put.expectedHash)).toEqual(["h1", "h2"]);
    expect(puts[1]?.text).toBe("# Run 1\n\nFixed the date.\nReminder: check the vault.\n");
    await vi.waitFor(() => expect(document.querySelector("[data-memory-read-body]")?.textContent).toContain("Reminder: check the vault."));
    expect(document.querySelector("[data-memory-read-body]")?.textContent).toContain("Fixed the date.");
  });

  it("keeps the typed draft on a real conflict", async () => {
    putAnswers = [{ conflict: true, current: "# Run 1\n\nRewritten by the bot.\n", currentHash: "h2" }];
    await act(async () => { (document.querySelector("[data-memory-note-save]") as HTMLElement).click(); });
    await settle();
    await wait();
    await settle();
    expect(puts).toHaveLength(1);
    // the draft is still on screen, not the other version
    expect(document.querySelector<HTMLTextAreaElement>("textarea[data-editor]")?.value).toBe("# Run 1\n\nFixed the date.\n");
    expect(document.body.textContent).toContain("Your edits are kept");
  });
});