// #9759: a person's lead bot turns an approved skill on or off for the one
// teammate the person names (sagax_settings bot.skill with a target), whether
// the skill is in the installation's library or the person's own. The other
// bots keep theirs, and a skill that is not approved stays off.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

import { launchVerificationServer } from "../../scripts/control-omb.ts";

const skillText = (name: string) => `---\nname: ${name}\ndescription: Steps for ${name}.\n---\n\nFollow the ${name} steps.\n`;

it("the lead bot switches one teammate's skill and leaves the other bots as they were", async () => {
  const fixture = await launchVerificationServer({ FAKE_CLAUDE_MODE: "hang" });
  const { url, dataDir } = fixture.info;
  const api = async (method: string, path: string, body?: unknown, status = 200, token?: string) => {
    const response = await fetch(url + path, {
      method,
      headers: { origin: url, "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
    const result = await response.json() as any;
    expect(response.status, `${method} ${path}: ${JSON.stringify(result)}`).toBe(status);
    return result;
  };
  try {
    const lead = (await api("POST", "/api/bots", { name: "Nimbus" }, 201)).bot;
    const ada = (await api("POST", "/api/bots", { name: "Ada" }, 201)).bot;
    const orbit = (await api("POST", "/api/bots", { name: "Orbit" }, 201)).bot;
    await api("POST", `/api/bots/${lead.id}/primary`, {});
    await api("PATCH", `/api/bots/${lead.id}`, { approvalMode: "auto" });

    // two skills in the installation's library, one approved; one of the person's own
    for (const name of ["order-audit", "old-steps"]) await api("POST", "/api/skills-library", { text: skillText(name) }, 201);
    await api("PATCH", "/api/skills-library/order-audit", { enabled: true });
    await api("PUT", `/api/bots/${orbit.id}/skills-library`, { skills: ["order-audit"] });
    await api("POST", "/api/me/skills-library", { text: skillText("daily-report") }, 201);

    const on = async (botId: string) => ((await api("GET", `/api/bots/${botId}/skills`)).skills as any[])
      .filter((skill) => skill.enabled && skill.origin !== "native").map((skill) => skill.name).sort();
    const others = async () => [await on(lead.id), await on(orbit.id)];
    const before = await others();
    expect(before).toEqual([["daily-report"], ["daily-report", "order-audit"]]);
    expect(await on(ada.id)).toEqual(["daily-report"]);

    const dump = join(dataDir, "fake-claude-dump.json");
    rmSync(dump, { force: true });
    await api("POST", `/api/bots/${lead.id}/messages`, { threadId: lead.threadId, text: "Turn order-audit on for Ada." }, 202);
    let comms = "";
    await expect.poll(() => {
      if (!existsSync(dump)) return false;
      try { comms = JSON.parse(readFileSync(dump, "utf8")).mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN; } catch { return false; }
      return Boolean(comms);
    }, { timeout: 20_000 }).toBe(true);
    const set = (name: string, enabled: boolean, status = 200) =>
      api("POST", "/api/internal/settings", { action: "set", key: "bot.skill", target: ada.id, value: { name, enabled } }, status, comms);

    // the library's skill: on, then off, for Ada alone
    expect((await set("order-audit", true)).text).toMatch(/^Done/);
    expect(await on(ada.id)).toEqual(["daily-report", "order-audit"]);
    expect(await others()).toEqual(before);
    expect((await set("order-audit", false)).text).toMatch(/^Done/);
    expect(await on(ada.id)).toEqual(["daily-report"]);
    expect(await others()).toEqual(before);

    // the person's own skill: off, then on again, for Ada alone
    expect((await set("daily-report", false)).text).toMatch(/^Done/);
    expect(await on(ada.id)).toEqual([]);
    expect(await others()).toEqual(before);
    expect((await set("daily-report", true)).text).toMatch(/^Done/);
    expect(await on(ada.id)).toEqual(["daily-report"]);
    expect(await others()).toEqual(before);

    // not approved: refused, on no bot, and the library's own state is kept
    expect((await set("old-steps", true, 409)).error).toContain("is not approved");
    expect((await api("GET", `/api/bots/${ada.id}/skills`)).assignedSkills ?? []).toEqual([]);
    const library = (await api("GET", "/api/skills-library")).skills as any[];
    expect(library.find((skill) => skill.name === "old-steps")).toMatchObject({ enabled: false, assignedBots: [] });
    expect(library.find((skill) => skill.name === "order-audit")).toMatchObject({ enabled: true, assignedBots: [{ id: orbit.id }] });
  } finally {
    await fixture.close();
  }
}, 120_000);
