import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const here = import.meta.dirname;
const wiring = readFileSync(join(here, "turns-wiring.ts"), "utf8");

describe("Start turn wiring", () => {
  it("wires startTurn through the host factory", () => {
    const index = readFileSync(join(here, "../index.ts"), "utf8");
    expect(index).toMatch(/import \{ createStartTurn \} from "\.\/turns\/start-turn\.ts"/);
    expect(index).toMatch(/const startTurnRunner = buildStartTurnRunner\(/);
    expect(wiring).toMatch(/const startTurnRunner = createStartTurn\(/);
    expect(index).toMatch(/async function startTurn\(/);
  });

  it("hands startTurnRunner every host dep the start-turn leaves call (#3315)", () => {
    const start = wiring.indexOf("const startTurnRunner = createStartTurn({");
    expect(start).toBeGreaterThan(-1);
    const block = wiring.slice(start, wiring.indexOf("\n  });", start));
    for (const dep of ["limitFailover", "limitScopeFor", "limitTakeovers", "noteSignedOutTurn", "routineEngineForBot", "providerConfigs"]) {
      expect(block).toMatch(new RegExp(`^\\s+${dep},$`, "m"));
    }
  });

  it("passes the payer and speaker identity to the runner", () => {
    const start = wiring.indexOf("const startTurnRunner = createStartTurn({");
    const runner = wiring.slice(start, wiring.indexOf("\n  });", start));
    for (const dep of ["turnPayer", "peerOwnerPrincipal", "speakerPayerMode"]) {
      expect(runner).toMatch(new RegExp(`^\\s+${dep},$`, "m"));
    }
  });
});
