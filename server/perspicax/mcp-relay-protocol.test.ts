import { describe, expect, it } from "vitest";
import { perspicaxReplayable, perspicaxSessionLost } from "./mcp-relay-protocol.ts";

describe("MCP session recovery", () => {
  const call = (name: string, id: number) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: {} } });

  it("classifies the losses and the replayable frames", () => {
    expect(perspicaxSessionLost(404, "Not Found: Session not found")).toBe(true);
    expect(perspicaxSessionLost(422, "Unexpected message, expect initialize request")).toBe(true);
    expect(perspicaxSessionLost(422, "something else")).toBe(false);
    expect(perspicaxSessionLost(500, "")).toBe(false);
    expect(perspicaxReplayable(call("cw_psa_query", 1))).toBe(true);
    expect(perspicaxReplayable(call("memory_search", 1))).toBe(true);
    expect(perspicaxReplayable(call("memory_find", 1))).toBe(true);
    expect(perspicaxReplayable({ jsonrpc: "2.0", id: 1, method: "tools/list" })).toBe(true);
    for (const name of ["cw_psa_write", "cw_psa_action", "memory_write", "memory_save", "memory_remove", "memory_suggestions", "sagax_send", "unknown"]) {
      expect(perspicaxReplayable(call(name, 1)), name).toBe(false);
    }
    // a Flow action writes only on a confirmed call: without confirm it reads
    expect(perspicaxReplayable(call("flow_action", 1))).toBe(true);
    expect(perspicaxReplayable({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "flow_action", arguments: { name: "free-slot-find", params: { member: "ada", minutes: 60 } } } })).toBe(true);
    expect(perspicaxReplayable({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "flow_action", arguments: { name: "schedule-slot-create", params: {}, confirm: true } } })).toBe(false);
    // what Perspicax lists as read-only
    const readOnly = new Set(["cw_psa_find_schedule_entries"]);
    expect(perspicaxReplayable(call("cw_psa_find_schedule_entries", 1))).toBe(false);
    expect(perspicaxReplayable(call("cw_psa_find_schedule_entries", 1), readOnly)).toBe(true);
    expect(perspicaxReplayable(call("cw_psa_update_ticket", 1), readOnly)).toBe(false);
  });
});
