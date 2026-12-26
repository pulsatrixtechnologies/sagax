import { describe, expect, it } from "vitest";
import { resolveTypedCommand } from "../shared/harness-commands.ts";
import { offersSkillCommand } from "../shared/skill-command.ts";
import { expandSwarmTurnText, parseSwarmCommand } from "./swarm-command.ts";

describe("/swarm and /burst", () => {
  it("reads both names at the start of a message, with or without a request", () => {
    for (const name of ["swarm", "burst", "SWARM", "Burst"]) {
      expect(parseSwarmCommand(`  /${name} compare the two plans\nand list risks `)).toEqual({ request: "compare the two plans\nand list risks" });
      expect(parseSwarmCommand(`/${name}`)).toEqual({ request: "" });
    }
    for (const text of ["/swarming now", "/bursts", "run /swarm later", "swarm the request"]) {
      expect(parseSwarmCommand(text)).toBeNull();
      expect(expandSwarmTurnText(text)).toBe(text);
    }
  });

  it("asks for the same shared work under either name", () => {
    const swarm = expandSwarmTurnText("/swarm compare the two plans");
    expect(swarm).toBe(expandSwarmTurnText("/burst compare the two plans"));
    expect(swarm).toContain("coordinate_bots");
    expect(swarm).toContain("one report");
    expect(swarm.endsWith("Request: compare the two plans")).toBe(true);
    expect(expandSwarmTurnText("/burst")).toBe(expandSwarmTurnText("/swarm"));
    expect(expandSwarmTurnText("/swarm")).toContain("Ask me");
  });

  it("is Sagax's own command, ahead of an engine command or a skill of that name", () => {
    const engine = [{ name: "swarm", description: "", group: "engine" as const }, { name: "burst", description: "", group: "engine" as const }];
    for (const name of ["swarm", "burst"]) {
      expect(resolveTypedCommand(`/${name} go`, engine)).toEqual({ kind: "sagax", name });
      expect(offersSkillCommand(name)).toBe(false);
    }
  });
});
