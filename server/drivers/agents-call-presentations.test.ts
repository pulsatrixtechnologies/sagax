// The card presentations of show_widget (shared/widget-presentations.ts): the
// loaded tool description only names them and points at sagax_help
// "prompt:widget-cards"; the shape is read there, and a wrong call is refused
// with what is wrong and the same pointer.
import { describe, expect, it, vi } from "vitest";

import { systemPromptReference } from "../context/prompt-references.ts";
import { WIDGET_PRESENTATIONS, WIDGET_PRESENTATION_HELP_ID, WIDGET_PRESENTATION_POINTER, otherPresentationNames, widgetPresentationHelp } from "../../shared/widget-presentations.ts";
import { callTool, type ToolCallContext } from "./agents-call.ts";
import { availableTools, type CatalogProfile } from "./agents-catalog.ts";
import type { HarnessClient } from "./agents-client.ts";
import { ROOM_WIDGET_DESCRIPTIONS } from "./agents-widget-tools.ts";

const PROFILE: CatalogProfile = { externalRuntime: false, coordinating: false, ownThreadCreation: false, skillAuthoring: false, sharedComputers: false, voiceNotes: false, cloudHome: false, chief: false, botId: "bot-scout" };

function harness() {
  const apiResponse = vi.fn<HarnessClient["apiResponse"]>(async () => ({ ok: true, status: 201, body: { messageId: "m42" } }));
  const context: ToolCallContext = { botId: "bot-scout", threadId: "thread-scout", depth: 0, coordinating: false, externalRuntime: false, sharedComputers: false, client: { api: vi.fn(async () => ({})), apiResponse } };
  return { apiResponse, context };
}
const description = () => availableTools(PROFILE).find((tool) => tool.name === "show_widget")!.description;

describe("show_widget presentations are read on demand", () => {
  it("names every other presentation in the loaded description and says where to read it", () => {
    for (const entry of WIDGET_PRESENTATIONS.filter((item) => !item.tool && item.name !== "suggestions")) expect(description(), entry.name).toContain(entry.name);
    expect(description()).toContain(otherPresentationNames());
    expect(description()).toContain(`sagax_help "prompt:${WIDGET_PRESENTATION_HELP_ID}"`);
    // The full shape is not repeated upfront.
    expect(description()).not.toContain("before,after");
    expect(description()).not.toContain("unique exact before");
  });

  it("serves each presentation's full shape through sagax_help", () => {
    const text = systemPromptReference(`prompt:${WIDGET_PRESENTATION_HELP_ID}`)!;
    expect(text).toBe(widgetPresentationHelp());
    for (const entry of WIDGET_PRESENTATIONS) expect(text, entry.name).toContain(`- ${entry.name}`);
    expect(text).toContain('{type:"Card",presentation:"code_change",path,before,after,caption?}');
    expect(text).toContain("the file changes only when the person chooses Apply");
    expect(text).toContain('{type:"Card",presentation:"routine_schedule",routineId}');
    expect(text).toContain("Exactly 3 chips and 2 cards");
    expect(text).toContain("search");
  });

  it("keeps the room line that names the shape of the one saved-routine card", () => {
    expect(ROOM_WIDGET_DESCRIPTIONS.get("show_widget")).toContain('presentation:"routine_schedule",routineId');
  });

  it("refuses an unknown presentation, naming the known ones and where the shape is", async () => {
    const { context, apiResponse } = harness();
    const result = await callTool("show_widget", { widget: { type: "Card", presentation: "gallery", children: [] } }, context);
    expect(result.isError).toBe(true);
    const known = WIDGET_PRESENTATIONS.filter((entry) => !entry.tool).map((entry) => entry.name).join(", ");
    expect(result.text).toContain(`presentation "gallery" is not one of: ${known}.`);
    expect(result.text).toContain(WIDGET_PRESENTATION_POINTER);
    expect(apiResponse).not.toHaveBeenCalled();
  });

  it("refuses a malformed code_change, suggestions or routine_schedule with the reason and the pointer", async () => {
    const { context, apiResponse } = harness();
    const code = await callTool("show_widget", { widget: { type: "Card", presentation: "code_change", path: "a.ts", before: "x" } }, context);
    expect(code.isError).toBe(true);
    expect(code.text).toContain("code_change needs a relative path, a unique exact before passage");
    expect(code.text).toContain(WIDGET_PRESENTATION_POINTER);
    const chips = await callTool("show_widget", { widget: { type: "Card", presentation: "suggestions", chips: [], cards: [] } }, context);
    expect(chips.isError).toBe(true);
    expect(chips.text).toContain("a suggestions Card needs three chips and two cards");
    expect(chips.text).toContain(WIDGET_PRESENTATION_POINTER);
    const routine = await callTool("show_widget", { widget: { type: "Card", presentation: "routine_schedule" } }, context);
    expect(routine.isError).toBe(true);
    expect(routine.text).toContain("routine_schedule needs routineId");
    expect(routine.text).toContain(WIDGET_PRESENTATION_POINTER);
    expect(apiResponse).not.toHaveBeenCalled();
  });

  it("still accepts a plain card and a well-formed code_change and routine_schedule", async () => {
    const { context, apiResponse } = harness();
    await callTool("show_widget", { widget: { type: "Card", presentation: "code_change", path: "a.ts", before: "x", after: "y" } }, context);
    await callTool("show_widget", { widget: { type: "Card", presentation: "routine_schedule", routineId: "r-1" } }, context);
    await callTool("show_widget", { widget: { type: "Card", children: [{ type: "Text", value: "hi" }] } }, context);
    expect(apiResponse).toHaveBeenCalledTimes(3);
  });
});
