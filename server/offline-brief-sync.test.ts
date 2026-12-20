import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createBotOfflineBriefRoutes } from "./routes/bot-offline-brief.ts";
import type { RouteContext } from "./routes/table.ts";
import type { BotRecord } from "./store.ts";
import { writeMemoryFile } from "./workspace/workspace.ts";
import { BotCapabilityStore } from "./bots/bot-capability-store.ts";
import { ServerResponse, IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { readStoredOfflineBrief } from "./bots/offline-brief.ts";
import { readOfflineBrief, offlineBriefPath } from "./offline-brief.ts";
import { offlineBriefPrompt } from "./index-leaves/startOfflineBriefTurn.ts";
import * as personal from "./offline-brief.ts";

it("keeps the latest authorized organization facts in Personal after disconnect", async () => {
  const root = mkdtempSync(join(tmpdir(), "brief-sync-"));
  const id = "shared-" + process.pid;
  const bots = [
    { id, name: "Survey", soul: "Short replies sk-test-abcdef0123456789", ownerUserId: "first",
      grants: [{ target: "user:second", level: "use" }], modelSelection: { instanceId: "engine", model: "family/model" } },
    { id: "private", name: "Private", ownerUserId: "first", soul: "private notes" },
  ] as unknown as BotRecord[];
  const skills = new BotCapabilityStore(root);
  skills.setAssignedSkills(id, ["maps"]);
  let connected = true;
  const route = createBotOfflineBriefRoutes({
    store: { bots, bot: (key) => bots.find(bot => bot.id === key) ?? null, onChange: () => () => {} },
    viewer: () => ({ principalId: "second", orgAdmin: false, teams: [], disabled: false }),
    facts: bot => ({ ownerPrincipalId: String(bot.ownerUserId), grants: bot.grants ?? [] }),
    skills: key => skills.assignedSkills(key),
  });
  const request = async (path: string) => {
    if (!connected) throw new Error("offline");
    const url = new URL(path, "https://example.test");
    let result: unknown;
    await route({ res: new ServerResponse(new IncomingMessage(new Socket())), method: "GET", url, path: url.pathname, auth: {}, json: (_res: unknown, status: number, body: unknown) => {
      if (status !== 200) throw new Error(String(status));
      result = body;
    } } as unknown as RouteContext);
    return result;
  };
  try {
    const sync = personal.createOfflineBriefSync(root, "https://example.test", request);
    await expect(request("/api/bots/private/offline-brief")).rejects.toThrow("403");
    await sync();
    const first = readOfflineBrief(root, id)!;
    const memoryChange = sync(true);
    writeMemoryFile(id, "New survey");
    await memoryChange;
    await sync();
    expect(readOfflineBrief(root, id)?.memoryLines.join(" ")).toContain("New survey");
    const skillChange = sync(true);
    skills.setAssignedSkills(id, ["charts"]);
    await skillChange;
    await sync();
    connected = false;
    await expect(sync()).rejects.toThrow("offline");
    const last = readOfflineBrief(root, id)!;
    const stored = readStoredOfflineBrief(id)!;
    expect(last).toMatchObject({ updatedAt: stored.savedAt, hash: stored.hash, model: "family/model", skillNames: ["charts"] });
    expect(last.hash).not.toBe(first.hash);
    expect(offlineBriefPrompt(last)).toContain("New survey");
    expect(offlineBriefPrompt(last)).not.toMatch(/abcdef|private notes/);
    expect(readOfflineBrief(root, "private")).toBeNull();
    expect(statSync(offlineBriefPath(root, id)!).mode & 0o077).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
