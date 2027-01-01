import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer } from "../../scripts/verification-server.ts";
import { CustomRuleStore } from "../rules/custom-rules-store.ts";
import { antigravityProfileDirectory, antigravityTokenPath } from "./antigravity-acp.ts";

// Seed the organization policy in an isolated installation. Shared-server
// engine admission remains a separate check, before turn dispatch.
it.each([
  ["deny", undefined, "reject"],
  ["ask", "deny", "reject"],
  ["ask", "allow", "allow-once"],
] as const)("holds Auto for an organization %s rule with response %s", async (behavior, response, expected) => {
  const instanceId = "fixture";
  const model = "gemini-3.8-flash-high";
  const fixture = await launchVerificationServer({}, undefined, undefined, undefined, undefined, undefined, [], undefined, undefined, {
    prepareDataDir(dir) {
      const cli = join(dir, "fake-antigravity.ts");
      for (const target of [cli, join(dir, process.platform === "win32" ? "localharness_external.exe" : "localharness_external")]) {
        copyFileSync(new URL("../testing/fake-acp-cli.ts", import.meta.url), target);
        chmodSync(target, 0o755);
      }
      const profile = antigravityProfileDirectory(instanceId, dir);
      mkdirSync(join(profile, "antigravity-acp"), { recursive: true });
      writeFileSync(antigravityTokenPath(profile), "{}", { mode: 0o600 });
      new CustomRuleStore(join(dir, "custom-approval-rules.json")).addOrgRule({
        when: "la commande exacte `echo hi`", behavior,
      });
      const file = join(dir, "config.json");
      const config = JSON.parse(readFileSync(file, "utf8"));
      config.instances[instanceId] = {
        driver: "antigravityAgent", config: { cli, fullAuto: false },
        environment: {
          FAKE_ACP_AUTH_METHOD: "oauth-personal", FAKE_ACP_MODELS: model,
          FAKE_ACP_MODES: "default,auto,yolo", FAKE_ACP_MODE: "permission",
          FAKE_ACP_DUMP: join(dir, "engine"), FAKE_ACP_PERMISSION_ANSWER: join(dir, "answer"),
        },
      };
      writeFileSync(file, JSON.stringify(config));
    },
  });
  const api = async (path: string, body?: unknown, method = body ? "POST" : "GET") => {
    const response = await fetch(fixture.info.url + path, {
      method, headers: { "content-type": "application/json", origin: fixture.info.url },
      body: JSON.stringify(body),
    });
    expect(response.ok, path + " " + response.status).toBe(true);
    return await response.json() as any;
  };
  try {
    const { bot } = await api("/api/bots", { name: "Scout", modelSelection: { instanceId, model } });
    const updated = await api(`/api/bots/${bot.id}`, { approvalMode: "auto" }, "PATCH");
    expect(updated.bot.approvalMode).toBe("auto");
    const { threadId } = bot;
    await api(`/api/bots/${bot.id}/messages`, { threadId, text: "Check the greeting" });
    const answer = join(fixture.info.dataDir, "answer");
    const prompts = join(fixture.info.dataDir, "engine.prompts.jsonl");
    await expect.poll(() => existsSync(prompts), { timeout: 15000 }).toBe(true);
    expect(JSON.parse(readFileSync(prompts, "utf8").trim().split("\n").at(-1)!).mode).toBe("default");
    if (behavior === "ask") {
      let requestId: string | undefined;
      await expect.poll(async () => {
        const { messages } = await api(`/api/threads/${threadId}/messages?limit=200`);
        requestId = messages.find((m: any) => m.card?.requestType === "permission" && !m.card.answered)?.card.requestId;
        return requestId;
      }, { timeout: 10000 }).toBeTruthy();
      expect(existsSync(answer)).toBe(false);
      await api(`/api/threads/${threadId}/respond`, { requestId, behavior: response });
    }
    await expect.poll(() => existsSync(answer) && readFileSync(answer, "utf8"), { timeout: 10000 }).toBe(expected);
  } finally {
    await fixture.close();
  }
}, 60000);
