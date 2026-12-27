import { expect, it } from "vitest";
import { copyPlan } from "./mcp-access.ts";

const source = { id: "sky", mcpAccounts: { notes: "work", mail: "home" }, toolScope: { allow: ["mcp:notes:read"] } };
const target = { id: "lake", mcpServers: ["mail"], mcpAccounts: { mail: "personal" } };

it("intersects this app's allow list without changing other tools or accounts", () => {
  const bot = { ...target, toolScope: { allow: ["native:*", "mcp:notes:*"] } };
  expect(copyPlan(source, bot, "notes", "work")).toEqual({
    mcpServers: ["mail", "notes"], mcpAccounts: { mail: "personal", notes: "work" },
    toolScope: { allow: ["native:*", "mcp:notes:read"] },
  });
});

it("refuses a wider or stale account and preserves existing denials", () => {
  expect(copyPlan(source, target, "notes", "work")).toBeNull();
  expect(copyPlan(source, target, "notes", "default")).toBeNull();
  const restricted = { ...source, toolScope: { deny: ["mcp:notes:write", "mcp:mail:*"] } };
  expect(copyPlan(restricted, { ...target, toolScope: { deny: ["native:run"] } }, "notes", "work")?.toolScope)
    .toEqual({ deny: ["native:run", "mcp:notes:write"] });
});
