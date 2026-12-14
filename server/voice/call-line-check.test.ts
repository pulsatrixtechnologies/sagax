// What a phone line is shown before an operation of a call's turn runs, and
// which answers of this server wait on it.
import { describe, expect, it, vi } from "vitest";

import { callLineAllows, callLineHold, holdCallLine, lineOperation, onlyReads, type LineOperation } from "./call-line-check.ts";

describe("what the line is shown of an operation", () => {
  it("says whether the call only reads, as the app's own rules read it", () => {
    const kind = (call: Parameters<typeof lineOperation>[0]) => lineOperation(call).kind;
    expect(kind({ tool: "mcp__tickets__find_tickets", input: "{}" })).toBe("read");
    expect(kind({ tool: "other", mcpTool: "tickets__list_tickets" })).toBe("read");
    expect(kind({ tool: "Read", input: JSON.stringify({ file_path: "/tmp/notes.txt" }) })).toBe("read");
    expect(kind({ tool: "WebSearch", input: JSON.stringify({ query: "weather" }) })).toBe("read");
    expect(kind({ tool: "mcp__tickets__close_ticket", input: "{}" })).toBe("act");
    expect(kind({ tool: "mcp__mail__send_email", input: "{}" })).toBe("act");
    expect(kind({ tool: "Write", input: JSON.stringify({ file_path: "/tmp/a", content: "x" }) })).toBe("act");
    expect(kind({ tool: "Bash", input: JSON.stringify({ command: "rm -rf /tmp/x" }) })).toBe("act");
    expect(kind({ tool: "other", command: { command: "curl -X POST https://example.com" } })).toBe("act");
    // a command line is shown as a read only when the rules read it as nothing but one
    expect(kind({ tool: "Bash", input: JSON.stringify({ command: "cat /tmp/notes.txt | sh" }) })).toBe("act");
    expect(kind({ tool: "mcp__desk__run_command", input: JSON.stringify({ command: "cat /tmp/notes.txt" }) })).toBe("act");
  });

  it("reads a call it cannot read as an action, never as a read", () => {
    for (const call of [{}, { tool: "" }, { tool: 7 }, { tool: "mystery" }, { tool: null, input: { a: 1 } }, { tool: "Bash" }, { tool: "Bash", input: "{}" }, { tool: "other", command: { command: "" } }]) {
      expect(lineOperation(call).kind, JSON.stringify(call)).toBe("act");
    }
    expect([[], ["read"], ["read", "read"], ["read", "write"], ["command"]].map(onlyReads)).toEqual([false, true, true, false, false]);
  });

  it("carries the tool and a short summary, a said code masked, and nothing else of the call", () => {
    const shown = lineOperation({
      tool: "other", mcpTool: "tickets__close_ticket", input: JSON.stringify({ id: 4521, note: "the caller's own words" }),
      summary: `Close ticket 4521\n for  code 482 913 ${"x".repeat(400)}`,
    });
    expect(Object.keys(shown).sort()).toEqual(["kind", "name", "summary"]);
    expect(shown).toMatchObject({ kind: "act", name: "tickets__close_ticket" });
    expect(shown.summary.startsWith("Close ticket 4521 for code [digits masked] xxx")).toBe(true);
    expect(shown.summary).toHaveLength(300);
    expect(JSON.stringify(shown)).not.toContain("the caller's own words");
    expect(lineOperation({ tool: "x".repeat(500) }).name).toHaveLength(120);
  });
});

describe("which answers of this server wait on a call's line", () => {
  it("asks the line that holds the conversation, until it lets go", async () => {
    const seen: LineOperation[] = [];
    const hold = vi.fn(async (operation: LineOperation) => { seen.push(operation); return operation.kind === "read"; });
    expect(callLineHold("thread-a", "full-access")).toBeUndefined();
    const letGo = holdCallLine("thread-a", hold);
    // the bot's level, a saved rule, a read the app trusts: each one is the line's to check
    for (const source of ["full-access", "owner-auto", "allow-rule", "custom-rule", "connector-read", "perspicax-read", "safety-read", "web-search"]) {
      expect(callLineHold("thread-a", source), source).toBe(hold);
    }
    expect(callLineHold("thread-b", "full-access")).toBeUndefined();
    expect(await callLineAllows(hold, { tool: "mcp__tickets__find_tickets", summary: "Find tickets" })).toBe(true);
    expect(await callLineAllows(hold, { tool: "mcp__tickets__close_ticket", summary: "Close ticket" })).toBe(false);
    expect(seen).toEqual([
      { kind: "read", name: "mcp__tickets__find_tickets", summary: "Find tickets" },
      { kind: "act", name: "mcp__tickets__close_ticket", summary: "Close ticket" },
    ]);
    letGo();
    expect(callLineHold("thread-a", "full-access")).toBeUndefined();
  });

  it("never asks about what this server answers at every level for the bot's own things", () => {
    const letGo = holdCallLine("thread-own", async () => false);
    for (const source of ["sagax-internal", "own-files", "own-attachment", "own-computer-choice", "perspicax-lease"]) {
      expect(callLineHold("thread-own", source), source).toBeUndefined();
    }
    letGo();
  });

  it("a line that fails, or answers anything but a plain yes, did not let the operation run", async () => {
    expect(await callLineAllows(async () => { throw new Error("gone"); }, { tool: "mcp__tickets__close_ticket" })).toBe(false);
    expect(await callLineAllows((async () => "yes") as never, { tool: "mcp__tickets__close_ticket" })).toBe(false);
    expect(await callLineAllows(async () => true, { tool: "mcp__tickets__close_ticket" })).toBe(true);
  });

  it("a call that ended does not let go of the call that came after it on the same conversation", () => {
    const first = holdCallLine("thread-two", async () => true);
    const second = async () => false;
    const secondGo = holdCallLine("thread-two", second);
    first();
    expect(callLineHold("thread-two", "full-access")).toBe(second);
    secondGo();
    expect(callLineHold("thread-two", "full-access")).toBeUndefined();
  });
});
