import { describe, expect, it, vi } from "vitest";

import { WIDGET_SAMPLES } from "../../shared/widget-samples.ts";
import { systemPromptReference } from "../context/prompt-references.ts";
import { callTool, type ToolCallContext } from "./agents-call.ts";
import { availableTools, type CatalogProfile } from "./agents-catalog.ts";
import type { HarnessClient } from "./agents-client.ts";
import { ROOM_WIDGET_DESCRIPTIONS } from "./agents-widget-tools.ts";
import { toolRequestHeaders } from "../testing/agent-tool-request.ts";

const PROFILE: CatalogProfile = { externalRuntime: false, coordinating: false, ownThreadCreation: false, skillAuthoring: false, sharedComputers: false, voiceNotes: false, cloudHome: false, chief: false, botId: "bot-scout" };

function harness(answer: { ok: boolean; status: number; body: Record<string, unknown> } = { ok: true, status: 201, body: { messageId: "m42" } }) {
  const api = vi.fn<HarnessClient["api"]>(async () => ({}));
  const apiResponse = vi.fn<HarnessClient["apiResponse"]>(async () => answer);
  const context: ToolCallContext = { botId: "bot-scout", threadId: "thread-scout", depth: 0, coordinating: false, externalRuntime: false, sharedComputers: false, client: { api, apiResponse } };
  return { api, apiResponse, context };
}

describe("the widget tools in the catalog", () => {
  it("are offered to every bot that gets the agents catalog, whatever the turn mounts", () => {
    const profiles: CatalogProfile[] = [
      PROFILE,
      { ...PROFILE, chief: true, skillAuthoring: true, sharedComputers: true, voiceNotes: true },
      { ...PROFILE, cloudHome: true },
      { ...PROFILE, memoryEnabled: false },
    ];
    for (const profile of profiles) {
      const names = availableTools(profile).map((tool) => tool.name);
      // send_meme sits between attach_file and the widget tools since #2216.
      expect(names.slice(names.indexOf("attach_file"), names.indexOf("attach_file") + 5)).toEqual(["attach_file", "send_meme", "check_widget", "show_widget", "update_widget"]);
    }
  });

  it("carry schemas a model can fill, and no read-only annotation: they post into the chat", () => {
    const tools = new Map(availableTools(PROFILE).map((tool) => [tool.name, tool as { name: string; description: string; inputSchema: unknown; annotations?: unknown }]));
    const show = tools.get("show_widget")!;
    expect(show.inputSchema).toEqual({
      type: "object",
      additionalProperties: false,
      properties: {
        widget: { type: "object", additionalProperties: true, description: "The widget tree." },
        fallback_text: { type: "string", description: "Optional plain-text version for clients that cannot draw widgets. Written for you when omitted." },
      },
      required: ["widget"],
    });
    // Pin the model-facing instructions for both forms and suggestions.
    expect(show.description).toMatch(/^Show an interactive widget in this chat\. Use it yourself, unasked,/);
    expect(show.description).toMatch(/\bNo passwords\./);
    expect(show.description).toContain('presentation:"suggestions"');
    expect(show.description).toContain("a tap sends the label immediately");
    expect(show.description).toContain("In rooms: text only, or a saved routine.");
    // Automatic reply suggestions use the trailer. Explicit choice widgets still work.
    expect(ROOM_WIDGET_DESCRIPTIONS.get("show_widget")).toContain("Show requested choices as text in the room.");
    expect(ROOM_WIDGET_DESCRIPTIONS.get("show_widget")).toContain("In rooms: suggestions as text");
    const update = tools.get("update_widget")!;
    expect(update.inputSchema).toEqual({
      type: "object",
      additionalProperties: false,
      properties: { widget_id: { type: "string" }, widget: { type: "object", additionalProperties: true } },
      required: ["widget_id", "widget"],
    });
    expect(update.description).toBe("Replace a widget you showed earlier in this chat, in place: a progress bar moving, a status changing. `widget_id` is the id show_widget returned. A widget the person already answered cannot be updated; show a new one.");
    for (const name of ["attach_file", "show_widget", "update_widget"]) expect(tools.get(name), name).not.toHaveProperty("annotations");
  });
});

// Changed with the reland of the phone call lot (#7932, #8013): each request
// a tool sends the harness now names the tool and one id of its call
// (toolRequestHeaders), on purpose, so a phone line is shown what is about to
// run before the route runs. Every exact request asserted in this file
// carries them; its path, method and body are unchanged.
describe("show_widget", () => {
  it("posts the tree as the model wrote it and tells the model to end its turn", async () => {
    const { api, apiResponse, context } = harness();
    const result = await callTool("show_widget", { widget: WIDGET_SAMPLES.pullRequests }, context);
    expect(apiResponse).toHaveBeenCalledTimes(1);
    expect(apiResponse).toHaveBeenCalledWith("/api/internal/options-card", {
      method: "POST",
      body: JSON.stringify({ tool: "show_widget", widget: WIDGET_SAMPLES.pullRequests }),
      headers: toolRequestHeaders("show_widget"),
    });
    expect(api).not.toHaveBeenCalled();
    expect(result).toEqual({
      text: 'Shown as widget m42. If it asks the person something, end your turn now: their press arrives as their next message. To change it later, call update_widget with widget_id "m42".',
    });
  });

  it("says so when the harness masked something that read as a secret", async () => {
    const { apiResponse, context } = harness();
    apiResponse.mockResolvedValueOnce({ ok: true, status: 201, body: { messageId: "m42", masked: true } });
    const result = await callTool("show_widget", { widget: WIDGET_SAMPLES.pullRequests }, context);
    expect(result.isError).toBeUndefined();
    expect(result.text).toMatch(/^Shown as widget m42\. .* Something in it read as a secret and was masked before it was stored\. Never put secrets in a widget, and name a payload field key, token or password only when it holds one\.$/);
  });

  it("warns when a list has a confirm button and no row that can be chosen, and says nothing when one can", async () => {
    const { context } = harness();
    const rows = ["Butter chicken", "Veggie bowl", "Pizza"].map((value) => ({ type: "ListViewItem", children: [{ type: "Text", value }] }));
    const confirm = { label: "Pick this", action: { type: "dinner.pick" } };
    const stuck = await callTool("show_widget", { widget: { type: "ListView", title: "Dinner", children: rows, confirm } }, context);
    expect(stuck.isError).toBeUndefined();
    expect(stuck.text).toMatch(/ No row of this list can be chosen: the person can only confirm or cancel it as a whole\. If they are meant to pick one row, call update_widget and give the ListView a name \(and each row a value\), so the rows become selectable and confirm sends the pick\.$/);
    const choice = await callTool("show_widget", { widget: { type: "ListView", name: "dish", title: "Dinner", children: rows, confirm } }, context);
    expect(choice.text).not.toContain("No row of this list can be chosen");
    const pressable = await callTool("show_widget", { widget: WIDGET_SAMPLES.pullRequests }, context);
    expect(pressable.text).not.toContain("No row of this list can be chosen");
  });

  it("sends fallback_text only when it is a string", async () => {
    const { apiResponse, context } = harness();
    await callTool("show_widget", { widget: WIDGET_SAMPLES.spendTable, fallback_text: "Spend by bot, last 7 days." }, context);
    await callTool("show_widget", { widget: WIDGET_SAMPLES.spendTable, fallback_text: 7 }, context);
    expect(apiResponse.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { tool: "show_widget", widget: WIDGET_SAMPLES.spendTable, fallback_text: "Spend by bot, last 7 days." },
      { tool: "show_widget", widget: WIDGET_SAMPLES.spendTable },
    ]);
  });

  it("returns the parser's sentence for a malformed widget without calling the harness", async () => {
    const { api, apiResponse, context } = harness();
    expect(await callTool("show_widget", { widget: { type: "Card", children: [{ type: "Select", name: "a", options: [] }] } }, context))
      .toEqual({ text: "widget.children[0].options: needs 1 to 40 items.", isError: true });
    expect(await callTool("show_widget", {}, context)).toEqual({ text: "widget: must be an object with a type.", isError: true });
    expect(await callTool("show_widget", { widget: { type: "Card", children: [{ type: "Input", name: "pw", inputType: "password" }] } }, context))
      .toEqual({ text: "widget.children[0].inputType: password fields are not allowed in a widget; use request_credential for secrets.", isError: true });
    expect(apiResponse).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });

  it("hands the harness's refusal to the model as an error", async () => {
    const room = harness({ ok: false, status: 409, body: { error: "Widgets are not available in rooms yet. Answer in text." } });
    expect(await callTool("show_widget", { widget: WIDGET_SAMPLES.pullRequests }, room.context))
      .toEqual({ text: "Widgets are not available in rooms yet. Answer in text.", isError: true });
    const silent = harness({ ok: false, status: 500, body: {} });
    expect(await callTool("show_widget", { widget: WIDGET_SAMPLES.pullRequests }, silent.context)).toEqual({ text: "Could not show that widget.", isError: true });
  });
});

describe("update_widget", () => {
  it("names the widget it replaces", async () => {
    const { apiResponse, context } = harness({ ok: true, status: 201, body: { messageId: "m7" } });
    const result = await callTool("update_widget", { widget_id: "m7", widget: WIDGET_SAMPLES.buildStatus, fallback_text: "ignored" }, context);
    expect(apiResponse).toHaveBeenCalledWith("/api/internal/options-card", {
      method: "POST",
      body: JSON.stringify({ tool: "update_widget", widget_id: "m7", widget: WIDGET_SAMPLES.buildStatus }),
      headers: toolRequestHeaders("update_widget"),
    });
    expect(result).toEqual({ text: "Updated widget m7." });
  });

  it("checks the widget, then the id, before any round trip", async () => {
    const { apiResponse, context } = harness();
    expect(await callTool("update_widget", { widget_id: "m7", widget: "not json" }, context)).toEqual({ text: "widget: must be a JSON object, not text.", isError: true });
    expect(await callTool("update_widget", { widget: WIDGET_SAMPLES.buildStatus }, context)).toEqual({ text: "widget_id: is required, the id show_widget returned.", isError: true });
    expect(await callTool("update_widget", { widget_id: "  ", widget: WIDGET_SAMPLES.buildStatus }, context)).toMatchObject({ isError: true });
    expect(apiResponse).not.toHaveBeenCalled();
  });

  it("hands a settled or unknown widget's refusal to the model", async () => {
    const settled = harness({ ok: false, status: 409, body: { error: "The person already answered that widget. Show a new one." } });
    expect(await callTool("update_widget", { widget_id: "m7", widget: WIDGET_SAMPLES.buildStatus }, settled.context))
      .toEqual({ text: "The person already answered that widget. Show a new one.", isError: true });
    const silent = harness({ ok: false, status: 500, body: {} });
    expect(await callTool("update_widget", { widget_id: "m7", widget: WIDGET_SAMPLES.buildStatus }, silent.context)).toEqual({ text: "Could not update that widget.", isError: true });
  });
});

describe("show_html", () => {
  it("posts the page to the card route and tells the model it runs sandboxed", async () => {
    const { api, apiResponse, context } = harness();
    const result = await callTool("show_html", { html: "<h1>Rapport</h1>", title: "Rapport" }, context);
    expect(apiResponse).toHaveBeenCalledWith("/api/internal/options-card", {
      method: "POST",
      body: JSON.stringify({ tool: "show_html", html: "<h1>Rapport</h1>", title: "Rapport" }),
      headers: toolRequestHeaders("show_html"),
    });
    expect(api).not.toHaveBeenCalled();
    expect(result.isError).toBeUndefined();
    expect(result.text).toMatch(/^Shown as a live app, id m42\. It runs sandboxed with no network/);
    expect(result.text).toContain('call update_html with app_id "m42"');
  });

  it("forwards uses when the model names them, and omits the field when it does not", async () => {
    const { apiResponse, context } = harness();
    await callTool("show_html", { html: "<p>x</p>", uses: ["GitHub:search"] }, context);
    expect(JSON.parse(String(apiResponse.mock.calls[0][1]?.body))).toEqual({ tool: "show_html", html: "<p>x</p>", uses: ["GitHub:search"] });
    apiResponse.mockClear();
    await callTool("update_html", { app_id: "m7", html: "<p>y</p>", uses: ["state"] }, context);
    expect(JSON.parse(String(apiResponse.mock.calls[0][1]?.body))).toEqual({ tool: "update_html", app_id: "m7", html: "<p>y</p>", uses: ["state"] });
  });

  it("omits an absent title and refuses empty html without a round trip", async () => {
    const { apiResponse, context } = harness();
    await callTool("show_html", { html: "<p>x</p>" }, context);
    expect(JSON.parse(String(apiResponse.mock.calls[0][1]?.body))).toEqual({ tool: "show_html", html: "<p>x</p>" });
    apiResponse.mockClear();
    expect(await callTool("show_html", { html: "" }, context)).toMatchObject({ isError: true });
    expect(await callTool("show_html", {}, context)).toMatchObject({ isError: true });
    expect(apiResponse).not.toHaveBeenCalled();
  });

  it("says so when the harness masked a secret, and hands a refusal to the model", async () => {
    const masked = harness({ ok: true, status: 201, body: { messageId: "m42", masked: true } });
    expect((await callTool("show_html", { html: "<p>x</p>" }, masked.context)).text).toMatch(/Never put a password, token or key in an app\.$/);
    const room = harness({ ok: false, status: 409, body: { error: "Live apps are not available in rooms. Show it in a direct conversation." } });
    expect(await callTool("show_html", { html: "<p>x</p>" }, room.context))
      .toEqual({ text: "Live apps are not available in rooms. Show it in a direct conversation.", isError: true });
    const silent = harness({ ok: false, status: 500, body: {} });
    expect(await callTool("show_html", { html: "<p>x</p>" }, silent.context)).toEqual({ text: "Could not show that app.", isError: true });
  });
});

describe("update_html", () => {
  it("names the app it replaces and requires an app_id", async () => {
    const { apiResponse, context } = harness({ ok: true, status: 201, body: { messageId: "m7" } });
    const result = await callTool("update_html", { app_id: "m7", html: "<p>50%</p>" }, context);
    expect(apiResponse).toHaveBeenCalledWith("/api/internal/options-card", {
      method: "POST",
      body: JSON.stringify({ tool: "update_html", app_id: "m7", html: "<p>50%</p>" }),
      headers: toolRequestHeaders("update_html"),
    });
    expect(result).toEqual({ text: "Updated live app m7." });
    apiResponse.mockClear();
    expect(await callTool("update_html", { html: "<p>x</p>" }, context)).toMatchObject({ isError: true });
    expect(apiResponse).not.toHaveBeenCalled();
  });
});

describe("page_comments (2026-10-28, Annotate)", () => {
  it("is offered outside rooms only, and goes to the harness, which checks the page is this bot's", async () => {
    expect(availableTools(PROFILE).some((tool) => tool.name === "page_comments")).toBe(true);
    const { apiResponse, context } = harness({ ok: true, status: 200, body: { pageId: "page_12345678", comments: [] } });
    const result = await callTool("page_comments", { page_id: "page_12345678", action: "reply", thread_id: "t1", text: "Fait" }, context);
    expect(apiResponse).toHaveBeenCalledWith("/api/internal/page-comments", { method: "POST", body: JSON.stringify({ page_id: "page_12345678", action: "reply", thread_id: "t1", text: "Fait" }), headers: toolRequestHeaders("page_comments") });
    expect(JSON.parse(result.text!)).toEqual({ pageId: "page_12345678", comments: [] });
    const refused = harness({ ok: false, status: 404, body: { error: "page_id: no page of yours for this person has that id." } });
    const answer = await callTool("page_comments", { page_id: "x", action: "list" }, refused.context);
    expect(answer).toMatchObject({ isError: true, text: "page_id: no page of yours for this person has that id." });
  });
});

describe("page_records (#6437)", () => {
  it("reaches this person's page records and reports a refusal", async () => {
    expect(availableTools(PROFILE).some((tool) => tool.name === "page_records")).toBe(true);
    expect(availableTools({ ...PROFILE, room: true }).some((tool) => tool.name === "page_records")).toBe(false);
    const { apiResponse, context } = harness({ ok: true, status: 200, body: { pageId: "page_12345678", docs: [] } });
    const result = await callTool("page_records", { page_id: "page_12345678", collection: "rows", action: "list" }, context);
    expect(apiResponse).toHaveBeenCalledWith("/api/internal/page-records", { method: "POST", body: JSON.stringify({ page_id: "page_12345678", collection: "rows", action: "list" }), headers: toolRequestHeaders("page_records") });
    expect(JSON.parse(result.text!)).toEqual({ pageId: "page_12345678", docs: [] });
    const refused = harness({ ok: false, status: 404, body: { error: "page_id: no page of yours for this person has that id." } });
    const answer = await callTool("page_records", { page_id: "x", collection: "rows", action: "list" }, refused.context);
    expect(answer).toMatchObject({ isError: true, text: "page_id: no page of yours for this person has that id." });
  });
});

describe("show_widget presentation writing (D-20261209-004)", () => {
  const phases = [{ label: "Outline", state: "done" }, { label: "Draft", state: "active" }];

  // The shape left the loaded description for the on-demand reference
  // (shared/widget-presentations.ts, D-20261206-086: the catalog byte budgets
  // are frozen); the guard "real writing only, never a short answer" stays
  // visible upfront and complete in the reference.
  it("is told for a real piece of writing and never a short answer, the shape being read on demand", () => {
    const show = availableTools(PROFILE).find((tool) => tool.name === "show_widget")!;
    expect(show.description).toContain("writing (real writing only)");
    expect(show.description).toContain('sagax_help "prompt:widget-cards"');
    const help = systemPromptReference("prompt:widget-cards")!;
    expect(help).toContain('presentation:"writing"');
    expect(help).toContain("Never for a short answer");
  });

  it("sends the phases to the harness and does not read back a stored message", async () => {
    const { apiResponse, context } = harness({ ok: true, status: 200, body: { messageId: "" } });
    const widget = { type: "Card", presentation: "writing", phases };
    const result = await callTool("show_widget", { widget }, context);
    expect(apiResponse).toHaveBeenCalledWith("/api/internal/options-card", expect.objectContaining({ method: "POST", body: JSON.stringify({ tool: "show_widget", widget }) }));
    expect(result.isError).toBeUndefined();
    expect(result.text).toContain("Nothing is stored");
    expect(result.text).not.toContain("widget_id");
  });

  it("refuses malformed phases before any round trip", async () => {
    const { apiResponse, context } = harness();
    const result = await callTool("show_widget", { widget: { type: "Card", presentation: "writing", phases: [phases[0]] } }, context);
    expect(result.isError).toBe(true);
    expect(apiResponse).not.toHaveBeenCalled();
  });
});
