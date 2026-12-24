// @vitest-environment happy-dom
// The command log of a coding agent (lot 4b; D-20261209-007, -008, -010): a
// read-only card (finished commands counted, the running one apart, this
// job's saved commands removable with the existing removal) and, in each
// command's details, its folder, duration, exit code (zero too) and the
// decision applied. A fact the row does not carry is not drawn.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/state/store";
import type { CommandAllowRule } from "../../../shared/command-allowlist";

const apiMock = vi.fn();
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, api: (...args: unknown[]) => apiMock(...args) };
});

const { setLocale } = await import("@/lib/i18n");
const { codingRows } = await import("@/lib/coding-chat");
const { jobRules } = await import("@/lib/command-log");
const { CommandLogCard, JobCommandLog } = await import("./CommandLogCard");
const { ToolLine } = await import("./ToolLine");

const ROOT = "/workspace/bots/wren/library-app";
const NOW = Date.UTC(2026, 11, 9, 15, 0);
const bash = (id: string, command: string, extra: Partial<NonNullable<Message["tool"]>> = {}): Message => ({
  id, role: "bot", kind: "activity", text: "", at: NOW,
  tool: { name: "Bash", input: JSON.stringify({ command, cwd: `${ROOT}/web` }), ...extra },
});

const rule = (id: string, command: string, cwd = ROOT): CommandAllowRule => ({ id, command, cwd, providerInstanceId: "codex-1" });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLocale("en");
  apiMock.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { flushSync(() => root.unmount()); host.remove(); });

describe("command fields", () => {
  it("reads the folder, the exit code (zero too) and the decision off the row, and nothing else", () => {
    const rows = codingRows([
      bash("a", "pnpm lint", { ok: true, output: JSON.stringify({ output: "clean", exitCode: 0 }), durationMs: 2_400, autoApproval: { source: "command-allowlist" } }),
      bash("b", "rm -rf build", { ok: false, output: "refused", ruleNotice: { id: "r1", when: "deleting files", behavior: "deny", botId: null, outcome: "denied" } as never }),
      { id: "c", role: "bot", kind: "activity", text: "", at: NOW, tool: { name: "Bash", input: JSON.stringify({ command: "ls" }), ok: true, output: "a" } } as Message,
    ], ROOT);
    const [a, b, c] = rows.map((row) => (row.kind === "step" && row.step.kind === "command" ? row.step : null));
    expect(a).toMatchObject({ folder: "web", exitCode: 0, decision: { outcome: "allowed", by: "saved" } });
    expect(b).toMatchObject({ decision: { outcome: "refused", by: "rule", rule: "deleting files" } });
    // no cwd, no code, no decision on the row: none is invented
    expect(c!.folder).toBeUndefined();
    expect(c!.exitCode).toBeUndefined();
    expect(c!.decision).toBeUndefined();
  });

  it("keeps only the rules of this job's folder and engine", () => {
    const rules = [rule("1", "pnpm test"), rule("2", "pnpm test", "/other"), { ...rule("3", "ls"), providerInstanceId: "claude-1" }];
    expect(jobRules(rules, { cwd: ROOT, providerInstanceId: "codex-1" }).map((r) => r.id)).toEqual(["1"]);
    expect(jobRules(rules, { cwd: null, providerInstanceId: "codex-1" })).toEqual([]);
  });
});

describe("a command's details", () => {
  const open = (message: Message) => {
    const row = codingRows([message], ROOT)[0]!;
    flushSync(() => root.render(createElement(ToolLine, { row: row as never, live: false })));
    flushSync(() => host.querySelector<HTMLButtonElement>("[data-step-row] > button")!.click());
  };

  it("shows folder, duration, exit 0 and the decision", () => {
    open(bash("a", "pnpm lint", { ok: true, output: JSON.stringify({ output: "clean", exitCode: 0 }), durationMs: 2_400, autoApproval: { source: "command-allowlist" } }));
    const facts = host.querySelector("[data-command-facts]")!;
    expect(facts.querySelector("[data-command-folder]")!.textContent).toBe("In web");
    expect(facts.querySelector("[data-command-duration]")!.textContent).toBe("2 s");
    expect(facts.querySelector("[data-command-exit-code]")!.textContent).toBe("Exit 0");
    expect(facts.querySelector("[data-command-decision]")!.textContent).toBe("Always allowed: a saved command");
  });

  it("names the rule that refused a command", () => {
    open(bash("b", "rm -rf build", { ok: false, output: "refused", ruleNotice: { id: "r1", when: "deleting files", behavior: "deny", botId: null, outcome: "denied" } as never }));
    expect(host.querySelector("[data-command-decision=refused]")!.textContent).toBe("Refused by your rule: deleting files");
  });

  it("draws no facts when the row carries none", () => {
    open({ id: "c", role: "bot", kind: "activity", text: "", at: NOW, tool: { name: "Bash", input: JSON.stringify({ command: "ls" }), ok: true, output: "a" } } as Message);
    expect(host.querySelector("[data-command-facts]")).toBeNull();
  });
});

describe("the command log card", () => {
  const rowsOf = (messages: Message[]) => codingRows(messages, ROOT);

  it("counts finished commands and shows the running one apart", () => {
    const rows = rowsOf([bash("a", "pnpm lint", { ok: true, output: "x" }), bash("b", "pnpm test", { ok: false, output: "y" }), bash("c", "pnpm build")]);
    flushSync(() => root.render(createElement(CommandLogCard, { rows, live: true, rules: [] })));
    expect(host.querySelector("[data-command-log-count]")!.textContent).toBe("2 commands finished");
    expect(host.querySelector("[data-command-log-failed]")!.textContent).toBe("1 failed");
    expect(host.querySelector("[data-command-log-running]")!.textContent).toContain("pnpm build");
  });

  it("is read only: no field to type a command in", () => {
    const rows = rowsOf([bash("a", "pnpm lint", { ok: true, output: "x" })]);
    flushSync(() => root.render(createElement(CommandLogCard, { rows, live: false, rules: [] })));
    expect(host.querySelector("input, textarea, form")).toBeNull();
    expect(host.querySelector("[data-command-log-running]")).toBeNull();
  });

  it("lists this job's rules and removes one with the existing removal", async () => {
    apiMock.mockImplementation(async (_path: string, init?: { method?: string }) => {
      if (init?.method === "DELETE") return { rules: [rule("2", "pnpm lint")], supported: true, context: { providerInstanceId: "codex-1", cwd: ROOT } };
      return { rules: [rule("1", "pnpm test"), rule("2", "pnpm lint"), rule("9", "ls", "/other")], supported: true, context: { providerInstanceId: "codex-1", cwd: ROOT } };
    });
    const rows = rowsOf([bash("a", "pnpm lint", { ok: true, output: "x" })]);
    flushSync(() => root.render(createElement(JobCommandLog, { rows, live: false, botId: "wren", threadId: "th-1" })));
    await vi.waitFor(() => expect(host.querySelectorAll("[data-command-log-rule]").length).toBe(2));
    expect(apiMock.mock.calls[0]![0]).toBe("/api/bots/wren/command-allowlist?threadId=th-1");
    const pill = host.querySelector<HTMLButtonElement>("[data-command-log-rule=\"1\"] [data-confirm-pill]")!;
    flushSync(() => pill.click());
    flushSync(() => host.querySelector<HTMLButtonElement>("[data-command-log-rule=\"1\"] [data-confirm-pill]")!.click());
    await vi.waitFor(() => expect(host.querySelectorAll("[data-command-log-rule]").length).toBe(1));
    const call = apiMock.mock.calls.find(([, init]) => init?.method === "DELETE")!;
    expect(call[0]).toBe("/api/bots/wren/command-allowlist/1?threadId=th-1");
  });
});
