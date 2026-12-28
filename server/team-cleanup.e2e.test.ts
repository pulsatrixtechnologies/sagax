import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer } from "../scripts/control-omb.ts";

// #11181: runs the server's own wiring, so dropping a content check in
// server/index.ts fails here even when the route's unit tests still pass.
it("removes only teams without content or settings, and leaves kept settings intact", async () => {
  const fixture = await launchVerificationServer(undefined, undefined, undefined, undefined, undefined, undefined, [], undefined, undefined, {
    prepareDataDir: (dataDir) => writeFileSync(join(dataDir, "team-memory.json"), JSON.stringify({
      version: 1,
      sections: { Notes: [{
        id: "m1", kind: "term", name: "Kiln", detail: "The build room", aliases: [], status: "accepted",
        source: { botId: "b1", botName: "Ada", threadId: "t1", at: 1 }, updatedAt: 1,
      }] },
    })),
  });
  const api = async (path: string, method = "GET", body?: unknown) => {
    const response = await fetch(fixture.info.url + path, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json() as Record<string, any>;
    expect(response.status, JSON.stringify(result)).toBe(200);
    return result;
  };
  try {
    const model = { instanceId: "claude", model: "claude-opus-4-8" };
    const names = ["Brief", "Notes", "Model", "Computer", "Free"];
    for (const name of names) await api("/api/sidebar-sections", "POST", { name });
    await api("/api/section-context?section=Brief", "PUT", { text: "Ship on Fridays." });
    await api("/api/team-defaults?section=Model", "PUT", { model });
    await api("/api/team-defaults?section=Computer", "PUT", { computer: "cloud" });

    const path = "/api/sidebar-sections?empty=1";
    expect((await api(path)).occupancy).toMatchObject({
      Brief: { instructions: true, memory: false, settings: false },
      Notes: { instructions: false, memory: true, settings: false },
      Model: { instructions: false, memory: false, settings: true },
      Computer: { instructions: false, memory: false, settings: true },
      Free: { instructions: false, memory: false, settings: false },
    });
    expect((await api(path, "DELETE", { sections: names })).removed).toEqual(["Free"]);
    expect((await api("/api/team-defaults?section=Model")).model).toEqual(model);
    expect((await api("/api/team-defaults?section=Computer")).computer).toBe("cloud");

    // Clearing the setting makes the team removable again.
    await api("/api/team-defaults?section=Computer", "PUT", { computer: null });
    expect((await api(path, "DELETE", { sections: names })).removed).toEqual(["Computer"]);
  } finally {
    await fixture.close();
  }
}, 120_000);
