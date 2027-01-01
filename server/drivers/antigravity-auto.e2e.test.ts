import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmodSync, unlinkSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb, verificationServerArgs, verificationServerEnvironment } from "../../scripts/control-omb.ts";
import { CustomRuleStore } from "../rules/custom-rules-store.ts";
import { antigravityProfileDirectory, antigravityTokenPath } from "./antigravity-acp.ts";

const instanceId = "fixture";
const model = "gemini-3.8-flash-high";
function launch(behavior: string, room?: { scripted: boolean }) {
  return launchVerificationServer({}, undefined, undefined, undefined, undefined, room, [], undefined, undefined, {
    prepareDataDir(dir) {
      const cli = join(dir, "fake-antigravity.ts");
      for (const target of [cli, join(dir, process.platform === "win32" ? "localharness_external.exe" : "localharness_external")]) {
        copyFileSync(new URL("../testing/fake-acp-cli.ts", import.meta.url), target);
        chmodSync(target, 0o755);
      }
      const profile = antigravityProfileDirectory(instanceId, dir);
      mkdirSync(join(profile, "antigravity-acp"), { recursive: true });
      writeFileSync(antigravityTokenPath(profile), "{}", { mode: 0o600 });
      if (behavior === "ask" || behavior === "deny") new CustomRuleStore(join(dir, "custom-approval-rules.json")).addOrgRule({
        when: "la commande exacte `echo hi`", behavior,
      });
      const file = join(dir, "config.json");
      const config = JSON.parse(readFileSync(file, "utf8"));
      config.instances[instanceId] = {
        driver: "antigravityAgent", config: { cli, fullAuto: false },
        environment: {
          FAKE_ACP_AUTH_METHOD: "oauth-personal", FAKE_ACP_MODELS: model,
          FAKE_ACP_NATIVE_REVIEW: "1", FAKE_ACP_MODE_ACK_FILE: join(dir, "ack"),
          FAKE_ACP_MODES: "default,auto_edit,auto,yolo", FAKE_ACP_MODE: "permission",
          FAKE_ACP_DUMP: join(dir, "engine"), FAKE_ACP_PERMISSION_ANSWER: join(dir, "answer"),
        },
      };
      writeFileSync(file, JSON.stringify(config));
    },
  });
}

// Seed the organization policy in an isolated installation. Shared-server
// engine admission remains a separate check, before turn dispatch.
it.each([
  ["deny", undefined, "reject"],
  ["personal-deny", undefined, "reject"],
  ["personal-ask", "deny", "reject"],
  ["native", undefined, "auto"],
  ["restart", undefined, "auto"],
  ["room", undefined, "auto"],
  ["routine", undefined, "auto"],
  ["live", undefined, "reject"],
  ["reviewer", undefined, "allow-once"],
  ["withdraw", undefined, "allow-once"],
  ["ask", "deny", "reject"],
  ["ask", "allow", "allow-once"],
] as const)("applies Antigravity approval policy for %s with response %s", async (behavior, response, expected) => {
  const fixture = await launch(behavior);
  let restarted: ChildProcess | undefined;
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
    const path = `/api/bots/${bot.id}`;
    const { threadId } = bot;
    const answer = join(fixture.info.dataDir, "answer");
    const prompts = join(fixture.info.dataDir, "engine.prompts.jsonl");
    const send = async (n: number, mode: string) => {
      const text = "Scout, check the greeting " + n;
      if (n === 2 && behavior === "room") {
        const { bot: peer } = await api("/api/bots", { name: "Fern" });
        const { group } = await api("/api/groups", { name: "Garden", memberIds: [bot.id, peer.id],
          setup: { bulletin: "", defaultResponder: { kind: "member", botId: bot.id } } });
        await api(`/api/groups/${group.id}/messages`, { text });
      } else if (n === 2 && behavior === "routine") {
        const { routine } = await api("/api/routines", { name: "Greeting", botId: bot.id, prompt: text, enabled: true,
          schedule: { type: "cron", expression: "15 3 * * *", timeZone: "UTC" } });
        await api(`/api/routines/${routine.id}/run`, {});
      } else await api(path + "/messages", { threadId, text });
      await expect.poll(() => existsSync(prompts) && readFileSync(prompts, "utf8").trim().split("\n").length, { timeout: 15000 }).toBe(n);
      expect(JSON.parse(readFileSync(prompts, "utf8").trim().split("\n").at(-1)!).mode).toBe(mode);
    };
    const respond = async (choice: string) => {
      let requestId: string | undefined;
      await expect.poll(async () => {
        const { messages } = await api(`/api/threads/${threadId}/messages?limit=200`);
        requestId = messages.find((m: any) => m.card?.requestType === "permission" && !m.card.answered)?.card.requestId;
        return requestId;
      }, { timeout: 10000 }).toBeTruthy();
      await api(`/api/threads/${threadId}/respond`, { requestId, behavior: choice });
    };
    const idle = async () => {
      await expect.poll(async () => (await api("/api/bots")).bots.find((b: any) => b.id === bot.id)?.busy, { timeout: 10000 }).toBe(false);
    };
    if (behavior === "native") {
      const early = await fetch(fixture.info.url + path, {
        method: "PATCH", headers: { "content-type": "application/json", origin: fixture.info.url },
        body: JSON.stringify({ approvalMode: "auto", chooseAntigravityAuto: true }),
      });
      expect(early.status).toBe(403);
    }
    const legacy = await api(path, { approvalMode: "auto" }, "PATCH");
    // The level alone is what it was: the engine asks, Sagax answers at Auto.
    expect(legacy.bot.approvalMode).toBe("auto");
    await send(1, "default");
    if (behavior === "ask") await respond("deny");
    await idle();
    expect(readFileSync(answer, "utf8")).toBe(behavior === "ask" || behavior === "deny" ? "reject" : "allow-once");
    const updated = await api(path, { approvalMode: "auto", chooseAntigravityAuto: true }, "PATCH");
    expect(updated.bot).toMatchObject({ approvalMode: "auto", antigravityAuto: "selected" });
    expect(updated.bot).not.toHaveProperty("antigravityAutoGrant");
    if (behavior.startsWith("personal-")) await api("/api/custom-rules", {
      when: "la commande exacte `echo hi`", behavior: behavior.slice(9), botId: bot.id,
    });
    if (behavior === "reviewer") writeFileSync(join(fixture.info.dataDir, "sagax-reviewer.json"), JSON.stringify({ bots: [bot.id] }));
    if (behavior === "restart") {
      // The choice holds for the first turn, before any session repeats the offer.
      fixture.child.kill("SIGTERM");
      await once(fixture.child, "exit");
      const env = verificationServerEnvironment({}, fixture.info.dataDir, Number(new URL(fixture.info.url).port));
      restarted = spawn(process.execPath, verificationServerArgs(env), { env, stdio: "ignore" });
      await expect.poll(() => fetch(fixture.info.url + "/api/health").then(r => r.ok, () => false), { timeout: 20000 }).toBe(true);
      expect((await api("/api/bots")).bots.find((b: any) => b.id === bot.id)).toMatchObject({ approvalMode: "auto", antigravityAuto: "selected" });
    }
    if (behavior === "withdraw") writeFileSync(join(fixture.info.dataDir, "ack"), "withdraw");
    if (existsSync(answer)) unlinkSync(answer);
    if (behavior === "live") writeFileSync(join(fixture.info.dataDir, "ack"), "wait");
    await send(2, expected === "auto" || behavior === "live" ? "auto" : "default");
    if (behavior === "live") await api("/api/custom-rules", {
      when: "la commande exacte `echo hi`", behavior: "deny", botId: bot.id,
    });
    if (expected === "auto") {
      await idle();
      expect(existsSync(answer)).toBe(false);
      if (behavior !== "native") return;
      await api(path, { approvalMode: "ask" }, "PATCH");
      await send(3, "default");
      await respond("deny");
      await idle();
      expect((await api(path, { approvalMode: "auto" }, "PATCH")).bot).toMatchObject({ approvalMode: "auto", antigravityAuto: "offered" });
      await send(4, "default");
      await idle();
      expect(readFileSync(answer, "utf8")).toBe("allow-once");
      return;
    }
    if (response) await respond(response);
    await expect.poll(() => existsSync(answer) && readFileSync(answer, "utf8"), { timeout: 10000 }).toBe(expected);
  } finally {
    if (restarted?.kill("SIGTERM")) await once(restarted, "exit");
    await fixture.close();
  }
}, 60000);

// Work a Primary Bot hands out at "Approve for me" is answered at that level
// whatever the teammate's own level is: the saved choice is about the engine only.
it.each(["ask", "edits"])("answers work handed out at Approve for me to a teammate at %s", async own => {
  const fixture = await launch("handoff", { scripted: true });
  const { url, dataDir } = fixture.info;
  const cli = (...args: string[]) => runControlOmb([...args, "--url", url]) as Promise<any>;
  const api = async (path: string, body: unknown, method = "PATCH") => {
    const response = await fetch(url + path, { method, headers: { "content-type": "application/json", origin: url }, body: JSON.stringify(body) });
    expect(response.ok, path + " " + response.status).toBe(true);
    return await response.json() as any;
  };
  try {
    const { bot: chief } = await cli("new-bot", "--name", "Clive", "--section", "Operations");
    await api(`/api/bots/${chief.id}`, { chiefOfStaff: true, approvalMode: "ask" });
    await api(`/api/bots/${chief.id}`, { approvalMode: "auto", acknowledgeLocalAuto: true });
    const { bot: ada } = await api("/api/bots", { name: "Ada", section: "Operations", modelSelection: { instanceId, model } }, "POST");
    await api(`/api/bots/${ada.id}`, { approvalMode: own });
    writeFileSync(join(dataDir, "room-plan.json"), JSON.stringify({ [chief.id]: { turns: [
      { steps: [{ tool: "coordinate_bots", arguments: { bot_ids: [ada.id], request_key: "greeting", message: "Check the greeting." } }], reply: "Asked Ada." },
      { reply: "Ada checked it." },
    ] } }));
    await cli("send", "--bot", chief.id, "--task", chief.activeTaskId, "--text", "Have Ada check the greeting.");
    const answer = join(dataDir, "answer");
    await expect.poll(() => existsSync(answer) && readFileSync(answer, "utf8"), { timeout: 30000 }).toBe("allow-once");
    expect(JSON.parse(readFileSync(join(dataDir, "engine.prompts.jsonl"), "utf8").trim().split("\n")[0]!).mode).toBe("default");
  } finally {
    await fixture.close();
  }
}, 90000);
