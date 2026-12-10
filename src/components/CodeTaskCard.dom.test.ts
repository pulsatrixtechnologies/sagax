// @vitest-environment happy-dom
// The code task card in the conversation (#15, lot 4a, D-20261209-010 and
// D-20261209-011): the existing parallel task card holds the request, the
// calls and the answers; it starts folded and opens by its arrow.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ now: Date.now(), detail: {} as unknown, messages: [] as unknown[], busy: true, fail: false }));
vi.mock("@/lib/live-events", () => ({ listenLiveFrames: () => () => {} }));
vi.mock("@/lib/thread-preferences", async (load) => ({ ...(await load<object>()), useShowThreads: () => false }));
vi.mock("@/state/store", async (load) => {
  const api = vi.fn(async (path: string) => {
    if (path.includes("/activity/item")) return { item: fixture.detail };
    if (fixture.fail) throw new Error("not readable");
    return { messages: fixture.messages };
  });
  const bot = { id: "orla", name: "Orla", threadId: "main", messages: [], get tasks() { return ["par", "par2", "par3", "par4", "par5", "par6", "par7"].map((threadId) => ({ threadId, title: "Fix the tax rounding", createdAt: 0, busy: fixture.busy, turnStartedAt: fixture.now - 134_000 })); } };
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

async function mount(threadId: string, state = "running"): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const message = { ...card, parallelTask: { ...card.parallelTask!, threadId, state } } as Message;
  await act(async () => root!.render(createElement(ParallelTaskCard, { message, botId: "orla" })));
  await settle();
  return host;
}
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

  it("keeps the arrow for a task whose newest turn has no call, and says so", async () => {
    const held = fixture.detail;
    fixture.detail = { ...(held as object), steps: [] };
    const host = await mount("par2");
    fixture.detail = held;
    expect(host.querySelector("[data-code-task-summary]")?.textContent).toBe("No command yet");
    await act(async () => { (host.querySelector("[data-code-task-toggle]") as HTMLButtonElement).click(); });
    await settle();
    expect(host.querySelector("[data-code-task-request]")?.textContent).toContain("Round the tax");
  });

  it("puts the elapsed time and Stop on the title line while it runs, and neither once it is finished", async () => {
    const host = await mount("par3");
    const row = (host.querySelector("[data-coding-job-title]") as HTMLElement).closest("[data-coding-job-card] > div > div") as HTMLElement;
    const stop = host.querySelector("[data-coding-job-stop]") as HTMLElement;
    expect(row.contains(stop)).toBe(true);
    expect(row.querySelector("[data-coding-job-title-elapsed]")).not.toBeNull();
    expect(stop.closest(".mt-3")).toBeNull();
    act(() => root?.unmount()); root = null; document.body.innerHTML = "";
    const held = fixture.detail;
    fixture.detail = { ...(held as object), status: "finished", endedAt: NOW - 1_000 };
    fixture.busy = false;
    const done = await mount("par4", "done");
    fixture.detail = held; fixture.busy = true;
    expect(done.querySelector("[data-coding-job-stop]")).toBeNull();
    expect(done.querySelector("[data-coding-job-title-elapsed]")).toBeNull();
  });

  it("counts the same calls folded and open after two turns, and says the folded line holds the newest turn only", async () => {
    const held = [fixture.detail, fixture.messages] as const;
    fixture.detail = { ...(held[0] as object), steps: [step("9", "Bash", { command: "pnpm lint" }, true)], stepsTruncated: true };
    fixture.messages = [
      held[1][0],
      tool("r1", "Read", { file_path: "src/a.ts" }, { ok: true }),
      tool("r2", "Read", { file_path: "src/b.ts" }, { ok: true }),
      tool("c1", "Bash", { command: "pnpm test billing" }, { ok: true, durationMs: 1_000 }),
      tool("c2", "Bash", { command: "pnpm typecheck" }, { ok: true, durationMs: 1_000 }),
      { id: "m2", role: "user", kind: "text", text: "Now lint it.", at: NOW - 50_000 },
      tool("c3", "Bash", { command: "pnpm lint" }, { ok: true, durationMs: 1_000 }),
    ];
    const host = await mount("par5");
    expect(host.querySelector("[data-code-task-summary]")?.textContent).toBe("Latest turn: 1 command");
    await act(async () => { (host.querySelector("[data-code-task-toggle]") as HTMLButtonElement).click(); });
    await settle();
    expect(host.querySelectorAll("[data-code-task-steps] [data-coding-step=\"command\"]").length).toBe(3);
    expect(host.querySelector("[data-code-task-summary]")?.textContent).toBe("3 commands · 2 files read");
    [fixture.detail, fixture.messages] = [held[0], held[1] as unknown[]];
  });

  it("falls back to the calls the task carries when its thread cannot be read, never a spinner", async () => {
    fixture.fail = true;
    const host = await mount("par6");
    await act(async () => { (host.querySelector("[data-code-task-toggle]") as HTMLButtonElement).click(); });
    await settle();
    expect(host.querySelector("[data-code-task-loading]")).toBeNull();
    expect(host.querySelectorAll("[data-code-task-steps] [data-coding-step]").length).toBeGreaterThan(0);
    const held = fixture.detail;
    fixture.detail = { ...(held as object), steps: [] };
    act(() => root?.unmount()); root = null; document.body.innerHTML = "";
    const bare = await mount("par7");
    await act(async () => { (bare.querySelector("[data-code-task-toggle]") as HTMLButtonElement).click(); });
    await settle();
    fixture.detail = held; fixture.fail = false;
    expect(bare.querySelector("[data-code-task-loading]")).toBeNull();
    expect(bare.querySelector("[data-code-task-failed]")?.textContent).toBe("This thread could not be loaded.");
  });
});
