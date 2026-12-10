// document_form is read on demand (shared/widget-presentations.ts): the loaded
// show_widget description only lists its name, the registry carries the shape,
// and a wrong call is refused with what is wrong and where the shape is read.
import { describe, expect, it, vi } from "vitest";

import { systemPromptReference } from "../context/prompt-references.ts";
import { DOCUMENT_FORM_LIMITS } from "../../shared/widget-document-form.ts";
import { WIDGET_LIMITS } from "../../shared/widget-limits.ts";
import { WIDGET_PRESENTATIONS, WIDGET_PRESENTATION_HELP_ID, WIDGET_PRESENTATION_POINTER } from "../../shared/widget-presentations.ts";
import { callFromRefusal } from "../testing/widget-shape-model.ts";
import { callTool, type ToolCallContext } from "./agents-call.ts";
import { availableTools, type CatalogProfile } from "./agents-catalog.ts";
import type { HarnessClient } from "./agents-client.ts";

const PROFILE: CatalogProfile = { externalRuntime: false, coordinating: false, ownThreadCreation: false, skillAuthoring: false, sharedComputers: false, voiceNotes: false, cloudHome: false, chief: false, botId: "bot-scout" };

function harness() {
  const apiResponse = vi.fn<HarnessClient["apiResponse"]>(async () => ({ ok: true, status: 201, body: { messageId: "m42" } }));
  const context: ToolCallContext = { botId: "bot-scout", threadId: "thread-scout", depth: 0, coordinating: false, externalRuntime: false, sharedComputers: false, client: { api: vi.fn(async () => ({})), apiResponse } };
  return { apiResponse, context };
}

describe("document_form presentation", () => {
  it("is named upfront and fully described on demand", () => {
    const description = availableTools(PROFILE).find((tool) => tool.name === "show_widget")!.description;
    expect(description).toContain("document_form");
    expect(description).not.toContain("documentFields");
    expect(description).not.toContain("source?:{page,passage}");
    const help = systemPromptReference(`prompt:${WIDGET_PRESENTATION_HELP_ID}`)!;
    expect(help).toContain('{type:"Card",presentation:"document_form",target:{tool,what,where},document?,pages?:{read,total?},fields:[{name,label,value,source?:{page,passage},choices?:[{label,value}]}],result?}');
    expect(help).toContain("update_widget");
    expect(help).toContain('{state:"created",label?,url?}');
    expect(help).toContain('{state:"failed",error}');
    // what the person reviewed is what is sent: the target is fixed, the message is keyed by name, an emptied field says so
    expect(help).toContain("target is required");
    expect(help).toContain("cannot change once it is shown");
    expect(help).toContain('"name (label): value"');
    expect(help).toContain("(empty)");
  });

  it("names in its shape the limits of the fields its validator requires", () => {
    const shape = WIDGET_PRESENTATIONS.find((entry) => entry.name === "document_form")!.shape;
    expect(shape).toContain(`1 to ${DOCUMENT_FORM_LIMITS.fields} fields`);
    expect(shape).toContain("name (up to 64 letters, digits, . - _)");
    expect(shape).toContain(`label (up to ${WIDGET_LIMITS.label} characters)`);
    expect(shape).toContain(`passage up to ${DOCUMENT_FORM_LIMITS.passage} characters`);
  });

  it("accepts a well-formed form and refuses a malformed one with the reason and the pointer", async () => {
    const { context, apiResponse } = harness();
    const ok = await callTool("show_widget", { widget: { type: "Card", presentation: "document_form", document: "Invoice", target: { tool: "create_invoice", what: "an invoice", where: "the accounting system" }, fields: [{ name: "total", label: "Total", value: "120.00", source: { page: "2", passage: "Total due 120.00" } }] } }, context);
    expect(ok.isError).toBeUndefined();
    expect(apiResponse).toHaveBeenCalledTimes(1);
    const bad = await callTool("show_widget", { widget: { type: "Card", presentation: "document_form", fields: [{ label: "Total", value: "1" }] } }, context);
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("document_form: fields[0].name must be 1-64");
    expect(bad.text).toContain(WIDGET_PRESENTATION_POINTER);
    // The refusal alone carries the shape: a bot that never read the help corrects the call in one retry.
    expect(bad.text).toContain('Shape: {type:"Card",presentation:"document_form"');
    const retry = await callTool("show_widget", { widget: callFromRefusal(bad.text, "document_form") }, context);
    expect(retry.isError).toBeUndefined();
    expect(apiResponse).toHaveBeenCalledTimes(2);
  });
});
