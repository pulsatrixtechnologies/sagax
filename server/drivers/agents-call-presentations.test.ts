// The card presentations of show_widget (shared/widget-presentations.ts): the
// loaded tool description only names them and points at sagax_help
// "prompt:widget-cards"; the shape is read there, and a wrong call is refused
// with what is wrong and the same pointer.
import { describe, expect, it, vi } from "vitest";

import { systemPromptReference } from "../context/prompt-references.ts";
import { WIDGET_ICON_NAMES } from "../../shared/widget-limits.ts";
import { WIDGET_PRESENTATIONS, WIDGET_PRESENTATION_HELP_ID, WIDGET_PRESENTATION_POINTER, otherPresentationNames, widgetPresentationHelp } from "../../shared/widget-presentations.ts";
import { callFromRefusal } from "../testing/widget-shape-model.ts";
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

describe("show_widget presentations keep what main accepted", () => {
  it("draws an ordinary card for a card with children and an unknown presentation, a case variant, or routine_schedule without routineId", async () => {
    const { context, apiResponse } = harness();
    const children = [{ type: "Text", value: "hi" }];
    for (const presentation of ["gallery", "Suggestions", "routine_schedule"]) {
      const result = await callTool("show_widget", { widget: { type: "Card", presentation, children } }, context);
      expect(result.isError, presentation).toBeUndefined();
    }
    expect(apiResponse).toHaveBeenCalledTimes(3);
  });

  it("still refuses the same names when the card has nothing to draw", async () => {
    const { context, apiResponse } = harness();
    for (const presentation of ["gallery", "Suggestions"]) {
      const result = await callTool("show_widget", { widget: { type: "Card", presentation } }, context);
      expect(result.isError, presentation).toBe(true);
    }
    expect(apiResponse).not.toHaveBeenCalled();
  });
});

// A model that never read sagax_help (core-only modes do not list it) must
// recover in one retry from the refusal text alone: the stand-in model in
// server/testing/widget-shape-model.ts reads only that text.
// The first call of each presentation that is wrong the way a model gets it wrong.
const WRONG_FIRST_CALLS: Record<string, Record<string, unknown>> = {
  suggestions: { type: "Card", presentation: "suggestions", chips: [{ label: "a", icon: "star-struck" }], cards: [] },
  code_change: { type: "Card", presentation: "code_change", path: "a.ts", before: "x" },
  routine_schedule: { type: "Card", presentation: "routine_schedule" },
};

describe("a bot that never calls sagax_help recovers in one retry", () => {
  for (const entry of WIDGET_PRESENTATIONS.filter((item) => !item.tool)) {
    it(`${entry.name}: the refusal alone gives the shape of a correct second call`, async () => {
      // A lot adds its own wrong call in its own test; every entry gets the case variant with nothing to draw.
      const own = WRONG_FIRST_CALLS[entry.name];
      for (const first of [...(own ? [own] : []), { type: "Card", presentation: entry.name.toUpperCase() }]) {
        const { context, apiResponse } = harness();
        const refused = await callTool("show_widget", { widget: first }, context);
        expect(refused.isError).toBe(true);
        expect(apiResponse).not.toHaveBeenCalled();
        const second = await callTool("show_widget", { widget: callFromRefusal(refused.text, entry.name) }, context);
        expect(second.isError, `${entry.name}: ${refused.text}`).toBeUndefined();
        expect(apiResponse).toHaveBeenCalledTimes(1);
      }
    });
  }

  it("lists the supported icon names when an icon is refused", async () => {
    const { context, apiResponse } = harness();
    const chips = [1, 2, 3].map((n) => ({ label: `c${n}`, icon: "nope" }));
    const cards = [1, 2].map((n) => ({ label: `d${n}`, icon: "star", description: "x" }));
    const refused = await callTool("show_widget", { widget: { type: "Card", presentation: "suggestions", chips, cards } }, context);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("must name a supported widget icon: ");
    for (const name of WIDGET_ICON_NAMES) expect(refused.text, name).toContain(name);
    expect(apiResponse).not.toHaveBeenCalled();
  });

  it("keeps the refusal bounded and the loaded description free of the shapes", () => {
    for (const entry of WIDGET_PRESENTATIONS) expect(entry.shape.length, entry.name).toBeLessThan(400);
    for (const entry of WIDGET_PRESENTATIONS) expect(description()).not.toContain(entry.shape);
  });
});
