// What the tailnet route asks at every call: whether the server a path stands
// for is still in its person's own list, on, at that address. Every name and
// address is an example.
import { describe, expect, it } from "vitest";

import { personalServerStillSaved } from "./personalTailnetRoute.ts";

const ADA = "http://workstation.example.ts.net:9001/mcp";

function host(lists: Record<string, Record<string, unknown>>) {
  return {
    personConnections: {
      servers: (principalId: string) => {
        const list = lists[principalId];
        if (!list) throw new Error("unreadable");
        return list;
      },
    },
  };
}

describe("personalServerStillSaved", () => {
  const remote = { kind: "remote", type: "http", url: ADA, enabled: true };

  it("holds a server that is still saved, on, at that address", () => {
    expect(personalServerStillSaved(host({ pr_ada: { lab: remote } }), "pr_ada", "lab", ADA)).toBe(true);
  });

  it("drops a server removed, turned off or moved, and reads only that person's list", () => {
    expect(personalServerStillSaved(host({ pr_ada: {} }), "pr_ada", "lab", ADA)).toBe(false);
    expect(personalServerStillSaved(host({ pr_ada: { lab: { ...remote, enabled: false } } }), "pr_ada", "lab", ADA)).toBe(false);
    expect(personalServerStillSaved(host({ pr_ada: { lab: { ...remote, url: "http://workstation.example.ts.net:9002/mcp" } } }), "pr_ada", "lab", ADA)).toBe(false);
    expect(personalServerStillSaved(host({ pr_nimbus: { lab: remote } }), "pr_ada", "lab", ADA)).toBe(false);
  });

  it("holds none when the list cannot be read, or when the name is no server of theirs", () => {
    expect(personalServerStillSaved(host({}), "pr_ada", "lab", ADA)).toBe(false);
    expect(personalServerStillSaved(host({ pr_ada: {} }), "pr_ada", "constructor", ADA)).toBe(false);
  });
});
