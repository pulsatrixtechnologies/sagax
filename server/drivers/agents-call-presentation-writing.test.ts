// The writing card is read on demand (shared/widget-presentations.ts): the
// loaded show_widget description names it with "real writing only" and points
// at sagax_help; the registry carries the shape, and a wrong call is refused
// with what is wrong and where the shape is read.
import { describe, expect, it, vi } from "vitest";

import { systemPromptReference } from "../context/prompt-references.ts";
import { WIDGET_PRESENTATION_HELP_ID, WIDGET_PRESENTATION_POINTER } from "../../shared/widget-presentations.ts";
import { callFromRefusal } from "../testing/widget-shape-model.ts";
import { callTool, type ToolCallContext } from "./agents-call.ts";
import { availableTools, type CatalogProfile } from "./agents-catalog.ts";
import type { HarnessClient } from "./agents-client.ts";

const PROFILE: CatalogProfile = { externalRuntime: false, coordinating: false, ownThreadCreation: false, skillAuthoring: false, sharedComputers: false, voiceNotes: false, cloudHome: false, chief: false, botId: "bot-scout" };

function harness() {
  const apiResponse = vi.fn<HarnessClient["apiResponse"]>(async () => ({ ok: true, status: 201, body: { messageId: "" } }));
  const context: ToolCallContext = { botId: "bot-scout", threadId: "thread-scout", depth: 0, coordinating: false, externalRuntime: false, sharedComputers: false, client: { api: vi.fn(async () => ({})), apiResponse } };
  return { apiResponse, context };
}

describe("writing presentation", () => {
  it("is named upfront for real writing only and fully described on demand", () => {
    const description = availableTools(PROFILE).find((tool) => tool.name === "show_widget")!.description;
    expect(description).toContain("writing (real writing only)");
    expect(description).not.toContain("phases:[");
    const help = systemPromptReference(`prompt:${WIDGET_PRESENTATION_HELP_ID}`)!;
    expect(help).toContain('{type:"Card",presentation:"writing",phases:[{label,state:"waiting"|"active"|"done"}]}');
    expect(help).toContain("Never for a short answer");
    expect(help).toContain("2 to 6 phases");
    expect(help).toContain("write the piece itself as your reply");
  });

  it("accepts declared phases and refuses a malformed set with the reason and the pointer", async () => {
    const { context, apiResponse } = harness();
    const ok = await callTool("show_widget", { widget: { type: "Card", presentation: "writing", phases: [{ label: "Outline", state: "done" }, { label: "Draft", state: "active" }] } }, context);
    expect(ok.isError).toBeUndefined();
    expect(apiResponse).toHaveBeenCalledTimes(1);
    const bad = await callTool("show_widget", { widget: { type: "Card", presentation: "writing", phases: [{ label: "Only one", state: "active" }] } }, context);
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("writing needs phases: 2 to 6 items");
    expect(bad.text).toContain(WIDGET_PRESENTATION_POINTER);
    expect(apiResponse).toHaveBeenCalledTimes(1);
    // The refusal alone carries the shape: a bot that never read the help corrects the call in one retry.
    expect(bad.text).toContain('Shape: {type:"Card",presentation:"writing"');
    const retry = await callTool("show_widget", { widget: callFromRefusal(bad.text, "writing") }, context);
    expect(retry.isError).toBeUndefined();
    expect(apiResponse).toHaveBeenCalledTimes(2);
  });
});
