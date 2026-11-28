import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { codexDisabledNativeSkillArgs, codexTurnConfigArgs, GUEST_CONFINED_CODEX_ARGS } from "../drivers/codex/launch-args.ts";
import { deniedNativeSkills, isNativeSkillEnabled, setNativeSkillEnabled } from "./native-skill-choices.ts";

const HOME = join(DATA_DIR, "..");
const CODEX_HOME = join(HOME, "codex-home");
const env = { HOME, CODEX_HOME };

afterEach(() => {
  for (const dir of [join(DATA_DIR, "skill-state"), CODEX_HOME, join(HOME, ".agents")]) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const skillMd = (name: string) => `---\nname: ${name}\ndescription: Works with ${name}.\n---\n\nSteps.\n`;
function plant(root: string, name: string): string {
  mkdirSync(join(root, name), { recursive: true });
  writeFileSync(join(root, name, "SKILL.md"), skillMd(name));
  return join(root, name, "SKILL.md");
}

const paths = (args: string[]) => (args[1] ?? "").replace(/^skills\.config=\[|\]$/g, "").split("},{")
  .map((table) => /path=("(?:[^"\\]|\\.)*")/.exec(table)?.[1]).filter((path): path is string => path !== undefined)
  .map((path) => JSON.parse(path) as string).filter((path) => path.startsWith(HOME)).sort();

describe("per-bot native skill switches", () => {
  it("defaults every native skill to on", () => {
    expect(isNativeSkillEnabled("bot-a", "pdf")).toBe(true);
    expect(deniedNativeSkills("bot-a")).toEqual({ names: [], origins: [] });
  });

  it("persists off across reads and leaves other bots alone", () => {
    expect(setNativeSkillEnabled("bot-a", "pdf", false)).toEqual({ off: ["pdf"] });
    expect(setNativeSkillEnabled("bot-a", "hatch-pet", false)).toEqual({ off: ["hatch-pet", "pdf"] });
    expect(isNativeSkillEnabled("bot-a", "pdf")).toBe(false);
    expect(isNativeSkillEnabled("bot-b", "pdf")).toBe(true);
    expect(setNativeSkillEnabled("bot-a", "pdf", true)).toEqual({ off: ["hatch-pet"] });
    expect(isNativeSkillEnabled("bot-a", "pdf")).toBe(true);
  });
});

describe("Codex skills.config overrides for a bot's switched-off skills", () => {
  it("selects each switched-off user skill by its SKILL.md path", () => {
    const agents = plant(join(HOME, ".agents", "skills"), "pdf");
    const legacy = plant(join(CODEX_HOME, "skills"), "pdf");
    setNativeSkillEnabled("bot-a", "pdf", false);

    const args = codexDisabledNativeSkillArgs("bot-a", env);
    expect(args[0]).toBe("-c");
    expect(paths(args)).toEqual([agents, legacy].sort());
    expect(args[1]).not.toContain("name=");
    expect(codexDisabledNativeSkillArgs("bot-b", env)).toEqual([]);
    expect(codexTurnConfigArgs({ botId: "bot-a", guestConfined: true }, env)).toEqual([...GUEST_CONFINED_CODEX_ARGS, ...args]);
    expect(codexTurnConfigArgs({ botId: "bot-a" }, env)).toEqual(args);
  });
});
