import { describe, expect, it } from "vitest";
import { extractMcpImages, isOwnScreenTool, isOwnScreenToolName, ownScreenMounts } from "./mcp-tool-images.ts";

describe("extractMcpImages", () => {
  it("pulls image blocks out of a raw content array, ignoring text", () => {
    const content = [
      { type: "text", text: "ok" },
      { type: "image", data: "abc123", mimeType: "image/png" },
    ];
    expect(extractMcpImages(content)).toEqual([{ type: "image", data: "abc123", mimeType: "image/png" }]);
  });

  it("pulls image blocks out of a { content: [...] } wrapper", () => {
    const result = { content: [{ type: "image", data: "xyz", mimeType: "image/jpeg" }], isError: false };
    expect(extractMcpImages(result)).toEqual([{ type: "image", data: "xyz", mimeType: "image/jpeg" }]);
  });

  it("returns [] for text-only, missing, or malformed input", () => {
    expect(extractMcpImages([{ type: "text", text: "ok" }])).toEqual([]);
    expect(extractMcpImages(undefined)).toEqual([]);
    expect(extractMcpImages({ content: [{ type: "image", data: 5, mimeType: "image/png" }] })).toEqual([]);
    expect(extractMcpImages([{ type: "image", data: "   ", mimeType: "image/png" }])).toEqual([]);
    expect(extractMcpImages([{ type: "image", source: { type: "base64", media_type: "image/png", data: " " } }])).toEqual([]);
  });

  it("unwraps ACP ToolCallContent blocks carrying MCP or Anthropic images", () => {
    const content = [
      { type: "content", content: { type: "text", text: "ok" } },
      { type: "diff", path: "/tmp/a.txt", oldText: "", newText: "hi" },
      { type: "content", content: { type: "image", data: "abc123", mimeType: "image/png" } },
      { type: "content", content: { type: "image", source: { type: "base64", media_type: "image/webp", data: "xyz789" } } },
      { type: "content", content: { type: "image", data: "", mimeType: "image/png" } },
      { type: "content", content: null },
    ];
    expect(extractMcpImages(content)).toEqual([
      { type: "image", data: "abc123", mimeType: "image/png" },
      { data: "xyz789", mimeType: "image/webp" },
    ]);
    expect(extractMcpImages({ content: [{ type: "content", content: { type: "image", data: "nested", mimeType: "image/png" } }] }))
      .toEqual([{ type: "image", data: "nested", mimeType: "image/png" }]);
  });
});

describe("isOwnScreenTool", () => {
  const own = ownScreenMounts(["bridge", "data", "computer", "browser", "agents"]);

  it("names the mounts that are the app's own screen, computer and browser", () => {
    expect(ownScreenMounts(["bridge", "data", "computer"])).toEqual(new Set(["computer"]));
    expect([...own].sort()).toEqual(["agents", "browser", "computer"]);
  });

  it("reads a namespaced tool name in every wire shape", () => {
    expect(isOwnScreenTool("computer", "screenshot", own)).toBe(true);
    expect(isOwnScreenTool("agents", "attach_file", own)).toBe(false);
    expect(isOwnScreenTool("agents", "shared_computer", own)).toBe(true);
    expect(isOwnScreenToolName("mcp__computer__screenshot", own)).toBe(true);
    expect(isOwnScreenToolName("computer__screenshot", own)).toBe(true);
    expect(isOwnScreenToolName("computer.screenshot", own)).toBe(true);
    expect(isOwnScreenToolName("browser.agent_browser_screenshot", own)).toBe(true);
    expect(isOwnScreenToolName("agents.shared_computer", own)).toBe(true);
    expect(isOwnScreenToolName("mcp__bridge__screenshot", own)).toBe(false);
    expect(isOwnScreenToolName("bridge.screenshot", own)).toBe(false);
    expect(isOwnScreenToolName("agents__attach_file", own)).toBe(false);
    expect(isOwnScreenToolName("screenshot", own)).toBe(false);
    expect(isOwnScreenToolName(undefined, own)).toBe(false);
    expect(isOwnScreenToolName("browser.screenshot", new Set(["computer"]))).toBe(false);
  });
});

describe("Anthropic image blocks", () => {
  it("normalizes Anthropic API image blocks (Claude CLI's tool_result shape)", () => {
    const content = [
      { type: "text", text: "ok" },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "def456" } },
    ];
    expect(extractMcpImages(content)).toEqual([{ data: "def456", mimeType: "image/jpeg" }]);
  });
});
