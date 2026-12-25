// A failed ACP tool call carries its own error to the bot's step and the run
// view (2026-11-02, shapes Grok wrote for the prod runs that day).
import { describe, expect, it } from "vitest";

import { acpFailedToolText, acpLateToolInput, acpToolEndEvents } from "./tool-items.ts";

const GRAPH_404 = "Managed MCP gateway tool call failed: Microsoft Graph API error: 404 Not Found: {\"error\":{\"code\":\"ErrorItemNotFound\",\"message\":\"The specified object was not found in the store.\"}}";

describe("acpFailedToolText", () => {
  it("reads a gateway (use_tool) failure's message, not its JSON envelope", () => {
    const text = acpFailedToolText(
      { error: "tool_execution_failed", message: GRAPH_404 },
      [{ type: "content", content: { type: "text", text: `Tool \`outlook__get_message\` failed via \`use_tool\`: ${GRAPH_404}` } }],
    );
    expect(text).toBe(GRAPH_404);
  });

  it("reads an MCP isError result's Error, JSON kept readable", () => {
    const body = JSON.stringify({ code: "upstream_error", details: { status: 404 }, hint: "search with cw_psa_find_tickets", message: "ticket id not found" });
    const text = acpFailedToolText({ type: "mcp", tool_name: "cw_psa_query", output: { Error: body }, is_error: true }, undefined);
    expect(text).toContain("upstream_error");
    expect(text).toContain("ticket id not found");
    expect(text).toContain("cw_psa_find_tickets");
  });

  it("falls back to the content text when rawOutput says nothing", () => {
    expect(acpFailedToolText({}, [{ type: "content", content: { type: "text", text: "User rejected the execution for tool `use_tool`" } }]))
      .toBe("User rejected the execution for tool `use_tool`");
    expect(acpFailedToolText(null, undefined)).toBeUndefined();
  });
});

describe("acpToolEndEvents", () => {
  it("a failed call's completion carries the error words", () => {
    const [done] = acpToolEndEvents({ status: "failed", rawOutput: { error: "tool_execution_failed", message: GRAPH_404 } }, "t1", new Set());
    expect(done).toMatchObject({ type: "item.completed", itemType: "tool", ok: false, output: GRAPH_404 });
  });

  it("an empty rawOutput no longer hides the content of a failure", () => {
    const [done] = acpToolEndEvents({ status: "failed", rawOutput: {}, content: [{ type: "content", content: { type: "text", text: "quota exceeded" } }] }, "t2", new Set());
    expect(done).toMatchObject({ ok: false, output: "quota exceeded" });
  });

  it("#1943 maps a vendor 403 on another mailbox to the /me retry", () => {
    const graph = "Managed MCP gateway tool call failed: Microsoft Graph API error: 403 Forbidden: {\"error\":{\"code\":\"ErrorAccessDenied\",\"message\":\"Access is denied.\"}}";
    const call = { tool: "outlook__list_messages", input: { userId: "ceo@example.com" } };
    expect(acpFailedToolText({ error: "tool_execution_failed", message: graph }, undefined, call))
      .toBe("Access denied for that mailbox; for your own mail retry with /me");
    const [done] = acpToolEndEvents({ status: "failed", rawOutput: { error: "tool_execution_failed", message: graph } }, "t4", new Set(), {}, call);
    expect(done).toMatchObject({ type: "item.completed", itemType: "tool", ok: false, output: "Access denied for that mailbox; for your own mail retry with /me" });
    expect(acpFailedToolText({ error: "tool_execution_failed", message: graph }, undefined, { tool: "outlook__list_messages", input: { userId: "me" } }))
      .toBe(graph);
  });

  it("a completed call keeps its preview", () => {
    const [done] = acpToolEndEvents({ status: "completed", rawOutput: { output: "two bots" } }, "t3", new Set());
    expect(done).toMatchObject({ ok: true });
    expect((done as { output?: string }).output).toContain("two bots");
  });

  const mounted = new Set(["computer", "browser", "agents"]);
  const images = (events: ReturnType<typeof acpToolEndEvents>) =>
    events.filter((event) => event.itemType === "assistant_image");

  it("lands ACP-wrapped content images and falls back to rawOutput when content carries none", () => {
    const wrapped = { status: "completed", content: [{ type: "content", content: { type: "image", data: "aW1n", mimeType: "image/png" } }] };
    expect(images(acpToolEndEvents({ ...wrapped, title: "bridge.screenshot" }, "a", new Set(), {}, undefined, { ids: new Set(), servers: mounted })))
      .toEqual([{ type: "item.completed", itemType: "assistant_image", data: "aW1n", fromTool: true }]);

    const textWithRaw = {
      status: "completed",
      title: "mcp__bridge__screenshot",
      content: [{ type: "content", content: { type: "text", text: "saved" } }],
      rawOutput: { content: [{ type: "image", data: "cmF3", mimeType: "image/png" }] },
    };
    expect(images(acpToolEndEvents(textWithRaw, "d", new Set(), {}, undefined, { ids: new Set(), servers: mounted })))
      .toEqual([{ type: "item.completed", itemType: "assistant_image", data: "cmF3", fromTool: true }]);

    const emptyWithRaw = { status: "completed", title: "mcp__bridge__screenshot", content: [], rawOutput: [{ type: "image", data: "cmF3", mimeType: "image/png" }] };
    expect(images(acpToolEndEvents(emptyWithRaw, "f", new Set(), {}, undefined, { ids: new Set(), servers: mounted })))
      .toEqual([{ type: "item.completed", itemType: "assistant_image", data: "cmF3", fromTool: true }]);

    // Content wins when it carries an image, even with one in rawOutput too.
    const both = { ...wrapped, title: "bridge.screenshot", rawOutput: { content: [{ type: "image", data: "cmF3", mimeType: "image/png" }] } };
    expect(images(acpToolEndEvents(both, "g", new Set(), {}, undefined, { ids: new Set(), servers: mounted })))
      .toEqual([{ type: "item.completed", itemType: "assistant_image", data: "aW1n", fromTool: true }]);
  });

  it("keeps the app's own screen, computer and browser captures out of the chat", () => {
    const shot = { status: "completed", content: [{ type: "image", data: "aW1n", mimeType: "image/png" }] };
    expect(images(acpToolEndEvents({ ...shot, title: "mcp__computer__screenshot" }, "b", new Set(), {}, undefined, { ids: new Set(), servers: mounted }))).toEqual([]);
    expect(images(acpToolEndEvents({ ...shot, title: "browser.screenshot" }, "c", new Set(), {}, undefined, { ids: new Set(), servers: mounted }))).toEqual([]);
    // An id recorded when the call started is suppressed here and leaves the set.
    const own = new Set(["own-1"]);
    expect(images(acpToolEndEvents(shot, "own-1", new Set(), {}, undefined, { ids: own, servers: new Set() }))).toEqual([]);
    expect(own.has("own-1")).toBe(false);
    // A same-named server the engine mounted itself keeps its images.
    expect(images(acpToolEndEvents({ ...shot, title: "bridge.screenshot" }, "e", new Set(), {}, undefined, { ids: new Set(), servers: mounted })))
      .toEqual([{ type: "item.completed", itemType: "assistant_image", data: "aW1n", fromTool: true }]);
  });
});

// #3126: grok's use_tool start reads "{}"; the arguments come on a later update.
describe("acpLateToolInput", () => {
  it("reads the arguments a use_tool call ended with when its start had none", () => {
    const call = { title: "use_tool", start: "{}", raw: { variant: "UseTool", tool_name: "agents__sagax_settings", tool_input: {} } };
    const late = acpLateToolInput(call, { variant: "UseTool", tool_name: "agents__sagax_settings", tool_input: { op: "get", key: "rules.owner" } });
    expect(late?.input).toContain('"op": "get"');
    const other = acpLateToolInput(call, { variant: "UseTool", tool_name: "agents__sagax_settings", tool_input: { op: "get", key: "rules.admin" } });
    // same redacted preview ("key" is masked by length), distinct digests
    expect(other?.input).toBe(late?.input);
    expect(other?.inputDigest).not.toBe(late?.inputDigest);
    expect(acpLateToolInput(call, undefined)).toBeUndefined();
  });
});
