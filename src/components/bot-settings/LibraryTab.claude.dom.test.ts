// @vitest-environment happy-dom
// M-20261216-012, lot L1e (D-20261216-034 choice A): with the side-panel
// switch on, the bot's Library lists the claude.ai artifacts this bot
// published for this person (the tracked list), in a group of their own at
// the top; a click reads one live in the panel. Off, there is no such group
// and the list is never asked for.
import { act, createElement, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { currentSideArtifact, registerSideHost, resetOpenPage } from "@/lib/open-page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { BotEditorStore, initialState, reducer } = await import("@/state/store");
const { LibraryTab } = await import("./LibraryTab");

import type { Bot } from "@/state/store";

const now = Date.now();
const bot = { id: "nimbus", threadId: "t-nimbus", name: "Nimbus", title: "", description: "", notifications: true, color: "green", unread: false, messages: [], tasks: [], computer: "local", modelSelection: { instanceId: "x", model: "x" } } as unknown as Bot;
const page = {
  id: "pageAAAA1111", title: "Weekly KPIs", status: "draft", access: "private", expiresAt: null, currentVersion: null, botId: bot.id, threadId: bot.threadId,
  createdAt: now - 60_000, updatedAt: now - 60_000, expired: false, versions: [], pinned: false,
};
const tracked = [
  { url: "https://claude.ai/artifact/OlderOne1234", title: "Atlas notes", seenAt: new Date(now - 3 * 3_600_000).toISOString() },
  { url: "https://claude.ai/artifact/AbCdEf123456", title: "Quarter plan", seenAt: new Date(now - 12 * 60_000).toISOString() },
];

let root: Root | null = null;
let asked: string[] = [];
let trackedRows: unknown[] = tracked;
let pages: unknown[] = [page];

beforeEach(() => {
  setLocale("en");
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
  asked = [];
  trackedRows = tracked;
  pages = [page];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const path = String(input);
    asked.push(path);
    const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (path.startsWith("/api/claude-artifacts/tracked")) return answer({ artifacts: trackedRows });
    if (path === "/api/pages?catalog=1") return answer({ catalog: true, pages });
    if (path.endsWith("/files")) return answer({ files: [] });
    return answer({ linkSharing: true });
  }));
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  resetOpenPage();
  vi.unstubAllGlobals();
});

async function mountTab() {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  function Harness() {
    const [state, dispatch] = useReducer(reducer, { ...initialState, selectedId: bot.id, bots: [bot] });
    const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
    return createElement(BotEditorStore, { value: value as never, children: createElement(LibraryTab, { bot }) });
  }
  await act(async () => { root!.render(createElement(Harness)); });
  await vi.waitFor(() => { if (!host.querySelector("[data-library-group], [data-library-empty]")) throw new Error("the Library has not drawn yet"); }, { timeout: 5000 });
  for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); });
  return host;
}

const groups = (host: HTMLElement) => [...host.querySelectorAll("[data-library-group]")].map((group) => group.getAttribute("data-library-group"));

describe("the bot's claude.ai artifacts in its Library", () => {
  it("off: no group, and the tracked list is never asked for", async () => {
    const host = await mountTab();
    expect(host.querySelector('[data-library-group="claude"]')).toBeNull();
    expect(asked.some((path) => path.startsWith("/api/claude-artifacts/"))).toBe(false);
  });

  it("on: a group of their own at the top, newest first, for this bot only", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    const host = await mountTab();
    await vi.waitFor(() => { if (!host.querySelector('[data-library-group="claude"]')) throw new Error("no group yet"); }, { timeout: 5000 });
    expect(groups(host)[0]).toBe("claude");
    const group = host.querySelector('[data-library-group="claude"]')!;
    expect(group.querySelector("h3")?.textContent).toBe("claude.ai artifact");
    expect([...group.querySelectorAll("[data-claude-artifact-row]")].map((row) => row.textContent)).toEqual([
      expect.stringContaining("Quarter plan"),
      expect.stringContaining("Atlas notes"),
    ]);
    expect(asked).toContain(`/api/claude-artifacts/tracked?botId=${bot.id}`);
  });

  it("on: a click reads the artifact live in the bot's panel", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    registerSideHost(bot.id);
    const host = await mountTab();
    await vi.waitFor(() => { if (!host.querySelector("[data-claude-artifact-row] button")) throw new Error("no row yet"); }, { timeout: 5000 });
    const open = host.querySelector<HTMLButtonElement>('[data-claude-artifact-row="https://claude.ai/artifact/AbCdEf123456"] [data-claude-artifact-library-open]')!;
    await act(async () => open.click());
    expect(currentSideArtifact()).toMatchObject({ url: "https://claude.ai/artifact/AbCdEf123456", title: "Quarter plan", botId: bot.id, threadId: bot.threadId });
  });

  it("on: with nothing else in the Library, the group stands alone, without the empty state", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    pages = [];
    const host = await mountTab();
    await vi.waitFor(() => { if (!host.querySelector('[data-library-group="claude"]')) throw new Error("no group yet"); }, { timeout: 5000 });
    expect(host.querySelector("[data-library-empty]")).toBeNull();
  });

  it("on: no tracked artifact, no group", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    trackedRows = [];
    const host = await mountTab();
    await vi.waitFor(() => { expect(asked.some((path) => path.startsWith("/api/claude-artifacts/tracked"))).toBe(true); }, { timeout: 5000 });
    expect(host.querySelector('[data-library-group="claude"]')).toBeNull();
  });
});
