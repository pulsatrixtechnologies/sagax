// The comparison card is called through run_with_engine's `also` and read on
// demand (shared/widget-presentations.ts): the loaded description only points
// at sagax_help "prompt:widget-cards"; the registry carries the shape.
import { describe, expect, it, vi } from "vitest";

import { systemPromptReference } from "../context/prompt-references.ts";
import { WIDGET_PRESENTATION_HELP_ID, WIDGET_PRESENTATION_POINTER, WIDGET_PRESENTATIONS, otherPresentationNames } from "../../shared/widget-presentations.ts";
import { callTool, type ToolCallContext } from "./agents-call.ts";
import { availableTools, catalogProfileFromEnv } from "./agents-catalog.ts";
import type { HarnessClient } from "./agents-client.ts";

function harness(answer: Record<string, unknown>) {
  const api = vi.fn<HarnessClient["api"]>(async () => answer);
  const context: ToolCallContext = { botId: "bot-scout", threadId: "thread-scout", depth: 0, coordinating: false, externalRuntime: false, sharedComputers: false, client: { api, apiResponse: vi.fn() } };
  return { api, context };
}
const tool = () => availableTools(catalogProfileFromEnv({ SAGAX_BOT_ID: "bot-a", SAGAX_AGENT_API: "1" })).find((entry) => entry.name === "run_with_engine") as unknown as { description: string; inputSchema: { properties: Record<string, unknown> } };

describe("comparison through run_with_engine", () => {
  it("is pointed at upfront and fully described on demand, and is no show_widget presentation", () => {
    expect(tool().description).toContain(`sagax_help "prompt:${WIDGET_PRESENTATION_HELP_ID}"`);
    expect(tool().inputSchema.properties).toHaveProperty("also");
    expect(otherPresentationNames()).not.toContain("comparison");
    expect(WIDGET_PRESENTATIONS.find((entry) => entry.name === "comparison")?.tool).toBe("run_with_engine");
    const help = systemPromptReference(`prompt:${WIDGET_PRESENTATION_HELP_ID}`)!;
    expect(help).toContain("- comparison (called through run_with_engine)");
    expect(help).toContain("also: [{engine,model?}]");
    expect(help).toContain("Prefer");
    // D-20261209-005: two or three models, never four
    expect(help).toContain("1 to 2 more runs (2 to 3 in all");
    expect(tool().inputSchema.properties.also).toMatchObject({ maxItems: 2 });
  });

  it("starts the comparison and tells the bot to end its turn; a refusal is passed on with the shape of the call", async () => {
    const started = harness({ status: "started", runs: [{ engine: "a" }, { engine: "b" }] });
    const ok = await callTool("run_with_engine", { engine: "grok", message: "Explain it", also: [{ engine: "claude" }] }, started.context);
    expect(ok.isError).toBeUndefined();
    expect(ok.text).toContain("The comparison card is shown and 2 runs are in progress. End your turn now");
    expect(started.api).toHaveBeenCalledWith("/api/internal/compare-engines", expect.objectContaining({ method: "POST" }));
    const refused = harness({ error: "A comparison needs 2 to 3 runs, each with an engine." });
    const bad = await callTool("run_with_engine", { engine: "grok", message: "Explain it", also: [{ model: "x" }] }, refused.context);
    expect(bad.isError).toBe(true);
    // Was the bare reason; it now ends with the shape (D-20261206-086), so a bot without the help corrects in one retry.
    expect(bad.text.startsWith("A comparison needs 2 to 3 runs, each with an engine. Shape: run_with_engine also:[{engine,model?}]")).toBe(true);
    expect(bad.text).toContain(WIDGET_PRESENTATION_POINTER);
    // The stand-in reads only the refusal: its second call has 2 to 3 runs, each with an engine.
    const shape = /also:\[\{(\w+),(\w+)\?\}\]: (\d+) to (\d+) more runs/.exec(bad.text)!;
    const second = { engine: "grok", message: "Explain it", also: Array.from({ length: Number(shape[3]) }, () => ({ [shape[1]!]: "claude" })) };
    const retried = harness({ status: "started", runs: [{ engine: "a" }, { engine: "b" }] });
    expect((await callTool("run_with_engine", second, retried.context)).isError).toBeUndefined();
    expect(retried.api).toHaveBeenCalledTimes(1);
  });
});
