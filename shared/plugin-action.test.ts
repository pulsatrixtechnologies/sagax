import { describe, expect, it } from "vitest";

import { PLUGIN_ACTION_TEXT_MAX, pluginActionCard, pluginActionCardKey, pluginActionFor, pluginActionOf, pluginIdOfItemKey } from "./plugin-action.ts";

describe("a plugin version's action the person must take (#6409)", () => {
  it("reads a declaration and refuses anything that is not one", () => {
    expect(pluginActionOf({ kind: "permission", text: " Grant  access\nto the files ", opens: "https://example.com/access" })).toEqual({ kind: "permission", text: "Grant access to the files", opens: "https://example.com/access" });
    expect(pluginActionOf({ kind: "setting", text: "Fill the new setting", opens: "page" })).toEqual({ kind: "setting", text: "Fill the new setting", opens: "page" });
    expect(pluginActionOf({ kind: "ping", text: "Do something", opens: "page" })).toBeNull();
    expect(pluginActionOf({ kind: "setting", text: "Fill the new setting", opens: "http://example.com" })).toBeNull();
    expect(pluginActionOf({ kind: "reconnect", text: "", opens: "page" })).toBeNull();
    expect(pluginActionOf({ kind: "reconnect", text: "x".repeat(PLUGIN_ACTION_TEXT_MAX + 1), opens: "page" })).toBeNull();
    expect(pluginActionOf(["reconnect"])).toBeNull();
  });

  it("applies to the version it names, \"*\" or none, and never another", () => {
    const declared = { kind: "reconnect", text: "Reconnect the account", opens: "page" };
    const action = { kind: "reconnect", text: "Reconnect the account", opens: "page" };
    expect(pluginActionFor(declared, "1.1.0")).toEqual(action);
    expect(pluginActionFor({ ...declared, appliesTo: "1.1.0" }, "1.1.0")).toEqual(action);
    expect(pluginActionFor({ ...declared, appliesTo: "1.1.0" }, "1.2.0")).toBeUndefined();
    expect(pluginActionFor({ ...declared, appliesTo: "*" }, "1.2.0")).toEqual(action);
  });

  it("keys its one card by plugin and version, and names the plugin, the version and what to do", () => {
    expect(pluginIdOfItemKey("plugin:bot:bot-1:notes@market")).toBe("notes@market");
    expect(pluginActionCardKey("notes@market", "1.3.0")).toBe("notes@market@1.3.0");
    expect(pluginActionCard("notes@market", "Notes", "1.3.0", { kind: "reconnect", text: "Reconnect the account", opens: "page" })).toEqual({
      scope: { routineId: "notes@market@1.3.0", routineName: "Notes" },
      items: [{ text: "Notes 1.3.0: Reconnect the account" }],
    });
  });
});
