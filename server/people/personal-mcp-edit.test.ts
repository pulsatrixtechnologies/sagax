import { describe, expect, it } from "vitest";
import { editedPersonalMcpBody } from "./personal-mcp-edit.ts";
import { parsePersonalMcpInput } from "./person-connections.ts";

const via = { path: "enrolled", hostId: `h_${"a".repeat(32)}` } as const;
const url = "http://127.0.0.1:3000/mcp";
const saved = parsePersonalMcpInput({ name: "stock", url, via, auth: "token", token: "secret-1", headerName: "X-Key" }).server;

describe("an edit of a person's own MCP server", () => {
  it("keeps the path with its address when the client does not name it", () => {
    expect(editedPersonalMcpBody(saved, "stock", { url, auth: "none" })).toEqual({ name: "stock", url, auth: "none", via });
    expect(editedPersonalMcpBody(saved, "stock", { url: "https://acme.example/mcp" }).via).toBeUndefined();
    expect(editedPersonalMcpBody(saved, "stock", { url, via: null }).via).toBeNull();
  });
  it("keeps a token, a header and an environment left out", () => {
    expect(editedPersonalMcpBody(saved, "stock", { url, auth: "token" })).toMatchObject({ token: "secret-1", headerName: "X-Key" });
    const command = parsePersonalMcpInput({ name: "tool", command: "stock-mcp", env: { MODE: "test" } }).server;
    expect(editedPersonalMcpBody(command, "tool", { command: "stock-mcp", env: {} })).toMatchObject({ env: { MODE: "test" } });
  });
});
