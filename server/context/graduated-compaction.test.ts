import { describe, expect, it } from "vitest";
import type { ReplayEntry } from "./context-rebuild.ts";
import { elideOldToolResults, elideToolHeavyText, isToolHeavyText } from "./graduated-compaction.ts";

const entry = (id: string, role: "user" | "assistant", text: string): ReplayEntry => ({ id, role, text });

const toolDump = (label: string) =>
  `Tool result (${label}):\n${"line of connector payload ".repeat(80)}\n<<<UNTRUSTED source="tool">>>\n${"{\"id\":1,\"name\":\"row\"},".repeat(40)}`;

describe("isToolHeavyText / elideToolHeavyText", () => {
  it("ignores short or plain assistant prose", () => {
    expect(isToolHeavyText("Done. Ticket #123 is closed.")).toBe(false);
    expect(isToolHeavyText("a".repeat(2_000))).toBe(false);
  });

  it("flags bulky tool dumps and stubs them", () => {
    const dump = toolDump("list_payments");
    expect(isToolHeavyText(dump)).toBe(true);
    const stub = elideToolHeavyText(dump, 200);
    expect(stub.length).toBeLessThan(dump.length);
    expect(stub).toContain("Older tool result shortened");
    expect(stub).toContain("Person decisions are kept");
  });
});

describe("elideOldToolResults (#5653)", () => {
  it("never changes user entries, even when long", () => {
    const decision = "We decided: ship Friday. Do not deploy to prod.".repeat(100);
    const history = [
      entry("u0", "user", decision),
      entry("a0", "assistant", toolDump("old")),
      entry("u1", "user", "ok continue"),
      entry("a1", "assistant", "Working on it."),
      entry("u2", "user", "and then?"),
      entry("a2", "assistant", toolDump("recent")),
    ];
    const out = elideOldToolResults(history, { keepExchanges: 2 });
    expect(out[0]!.text).toBe(decision);
    expect(out[0]!.text).toContain("We decided");
    // oldest assistant tool dump is before the kept exchanges -> elided
    expect(out[1]!.text).toContain("Older tool result shortened");
    expect(out[1]!.text.length).toBeLessThan(history[1]!.text.length);
    // recent exchange kept verbatim (last 2 user turns start at u1)
    expect(out[5]!.text).toBe(history[5]!.text);
  });

  it("leaves priorSummary entries alone", () => {
    const history: ReplayEntry[] = [
      { id: "s", role: "assistant", text: "summary", priorSummary: "Key facts: ship Friday." },
      entry("u0", "user", "go"),
      entry("a0", "assistant", "ok"),
      entry("u1", "user", "now"),
    ];
    const out = elideOldToolResults(history, { keepExchanges: 2 });
    expect(out[0]!.priorSummary).toBe("Key facts: ship Friday.");
    expect(out[0]!.text).toBe("summary");
  });
});
