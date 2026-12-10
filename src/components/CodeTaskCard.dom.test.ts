// @vitest-environment happy-dom
// The code task card in the conversation (#15, lot 4a, D-20261209-010 and
// D-20261209-011): the existing parallel task card holds the request, the
// calls and the answers; it starts folded and opens by its arrow.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ now: 1_800_000_000_000, detail: {} as unknown, messages: [] as unknown[] }));
vi.mock("@/lib/live-events", () => ({ listenLiveFrames: () => () => {} }));
vi.mock("@/lib/thread-preferences", async (load) => ({ ...(await load<object>()), useShowThreads: () => false }));
vi.mock("@/state/store", async (load) => {
  const api = vi.fn(async (path: string) => (path.includes("/activity/item") ? { item: fixture.detail } : { messages: fixture.messages }));
  const bot = { id: "orla", name: "Orla", threadId: "main", messages: [], tasks: [{ threadId: "par", title: "Fix the tax rounding", createdAt: 0, busy: true, turnStartedAt: fixture.now - 134_000 }] };
  return {
    ...(await load<object>()),
    api,
    formatTime: () => "10:00",
    openThread: vi.fn(),
    useStore: () => ({ state: { instances: [], bots: [bot] }, dispatch: vi.fn() }),
    useStoreSelector: (pick: (state: unknown) => unknown) => pick({ instances: [], bots: [bot] }),
  };
});

import type { Message } from "@/state/store";
const NOW = fixture.now;
import { loadLocale } from "@/lib/i18n";
import { ParallelTaskCard } from "./ParallelTaskCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const step = (id: string, name: string, input: unknown, ok?: boolean) => ({ id, name, input: JSON.stringify(input), at: NOW - 100_000, ...(ok === undefined ? {} : { ok }) });
const tool = (id: string, name: string, input: unknown, extra: object) => ({ id, role: "bot", kind: "activity", text: "", at: NOW - 100_000, tool: { name, input: JSON.stringify(input), ...extra } });
fixture.detail = {
  id: "thread:par", kind: "session", botId: "orla", botName: "Orla", title: "Fix the tax rounding", status: "running", startedAt: NOW - 134_000, updatedAt: NOW, threadId: "par", coding: true,
  code: { folder: "/srv/repos/billing", branch: "fix/tax", pullRequests: [], branches: [], commits: [] },
  steps: [step("1", "Grep", { pattern: "roundTax" }, true), step("2", "Bash", { command: "pnpm test billing" }, true), step("3", "Bash", { command: "pnpm lint" }, true), step("4", "Bash", { command: "pnpm typecheck" })],
  stepsTruncated: false, files: [], children: [], canStop: true,
};
fixture.messages = [
  { id: "m0", role: "user", kind: "text", text: "Round the tax on the total, not per line.", at: NOW - 130_000 },
  tool("c1", "Bash", { command: "pnpm test billing" }, { ok: true, durationMs: 38_000, output: JSON.stringify({ stdout: "42 passed", exitCode: 0 }) }),
  { id: "m1", role: "bot", kind: "text", text: "I moved the rounding to the total.", at: NOW - 90_000 },
];
const card = { id: "m", role: "bot", kind: "text", at: NOW - 134_000, text: "", parallelTask: { role: "card", threadId: "par", title: "Fix the tax rounding", state: "running", requestMessageId: "r" } } as unknown as Message;

let root: Root | null = null;
beforeAll(async () => { await loadLocale("en"); });
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ""; });

const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });

describe("the code task card", () => {
  it("starts folded with the counters of finished calls and the running one apart, then unfolds to request, calls and answers", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(createElement(ParallelTaskCard, { message: card, botId: "orla" })));
    await settle();
    // one card only, folded: the summary line and no body
    expect(host.querySelectorAll("[data-coding-job-card]").length).toBe(1);
    expect(host.querySelector("[data-code-task-summary]")?.textContent).toBe("2 commands · 1 search · 1 running");
    expect(host.querySelector("[data-code-task-body]")).toBeNull();
    expect(host.querySelector("[data-code-task-toggle]")?.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector("[data-coding-job-stop]")).not.toBeNull();

    await act(async () => { (host.querySelector("[data-code-task-toggle]") as HTMLButtonElement).click(); });
    await settle();
    expect(host.querySelector("[data-code-task-toggle]")?.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector("[data-code-task-request]")?.textContent).toContain("Round the tax on the total, not per line.");
    expect(host.querySelector("[data-code-task-steps] [data-coding-step=\"command\"]")).not.toBeNull();
    expect(host.querySelector("[data-code-task-replies]")?.textContent).toContain("I moved the rounding to the total.");
    expect(host.querySelectorAll("[data-coding-job-card]").length).toBe(1);

    await act(async () => { (host.querySelector("[data-code-task-toggle]") as HTMLButtonElement).click(); });
    expect(host.querySelector("[data-code-task-body]")).toBeNull();
  });

  it("keeps the plain card when no call is readable", async () => {
    const held = fixture.detail;
    fixture.detail = { ...(held as object), steps: [] };
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(createElement(ParallelTaskCard, { message: { ...card, parallelTask: { ...card.parallelTask!, threadId: "par2" } } as Message, botId: "orla" })));
    await settle();
    fixture.detail = held;
    expect(host.querySelector("[data-code-task-toggle]")).toBeNull();
  });
});
