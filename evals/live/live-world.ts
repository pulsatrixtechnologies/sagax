import { join } from "node:path";
import { runControlOmb } from "../../scripts/control-omb.ts";
import { readHandoffs as readRuntimeHandoffs } from "../../server/testing/handoff-rows.ts";
import type { Scenario, Step } from "../types.ts";
import { BaseWorld, type WorldContext } from "../runners/base-world.ts";
import { waitUntil } from "../runners/api.ts";
import { readUsage, type UsageRow } from "../../server/usage/usage-ledger.ts";
import { spawnLiveServer, type LiveServerSession } from "./live-server.ts";
import type { LiveInstance, LiveJudgeConfig } from "./types.ts";

/** The live world: the real server plus one real engine instance. Bots
 * are real, turns are real model turns, and evidence rows are derived
 * from the threads' own messages so the same snapshot/assertion machinery
 * as the offline tiers scores live behavior. */

/** What boot sends to PATCH /api/bots/:id for one scenario bot. The soul
 * carries the standing instructions: a section is a short team name. */
export function liveBotPatch(bot: Scenario["bots"][number]): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (bot.section !== undefined) patch.section = bot.section;
  if (bot.soul !== undefined) patch.soul = bot.soul;
  if (bot.chiefOfStaff !== undefined) patch.chiefOfStaff = bot.chiefOfStaff;
  if (bot.managedSections !== undefined) patch.managedSections = bot.managedSections;
  if (bot.managedSections !== undefined && bot.acknowledgePeerScope === undefined) patch.acknowledgePeerScope = true;
  else if (bot.acknowledgePeerScope !== undefined) patch.acknowledgePeerScope = bot.acknowledgePeerScope;
  return patch;
}

export class LiveWorld extends BaseWorld {
  private session: LiveServerSession | undefined;
  private dataDir = "";
  private readonly instance: LiveInstance;
  private readonly passEnvNames: string[];
  private readonly judge: LiveJudgeConfig | undefined;

  constructor(instance: LiveInstance, passEnvNames: string[] = [], judge?: LiveJudgeConfig) {
    super();
    this.instance = instance;
    this.passEnvNames = passEnvNames;
    this.judge = judge;
  }

  /** The engine and model the judge bot runs on: the configured judge
   * override, or the tested instance unchanged. */
  judgeEngine(): { instanceId: string; model: string } {
    return this.judge === undefined
      ? { instanceId: this.instance.instanceId, model: this.instance.model }
      : { instanceId: this.judge.instanceId, model: this.judge.model };
  }

  /** Usage-ledger rows for this run since the given wall time, for the
   * report's tokens-written numbers. */
  usageRowsSince(sinceMs: number): UsageRow[] {
    const now = Date.now();
    return readUsage(this.dataDir, { from: new Date(sinceMs), to: new Date(now + 60_000) });
  }

  /** This bot's usage rows: tokens and duration the report needs. */
  usageForKey(key: string, sinceMs: number): { outputTokens: number; durationMs: number } {
    const id = this.bots.get(key)?.id;
    const rows = id === undefined ? [] : this.usageRowsSince(sinceMs).filter((row) => row.botId === id);
    return {
      outputTokens: rows.reduce((total, row) => total + row.output, 0),
      durationMs: rows.reduce((total, row) => total + (row.durationMs ?? 0), 0),
    };
  }

  override async boot(scenario: Scenario, teams: string[] = []): Promise<void> {
    this.session = await spawnLiveServer(process.env, this.instance, this.passEnvNames, this.judge);
    this.dataDir = this.session.dataDir;
    await this.initBase(this.session.url, join(this.dataDir, "live-evidence.jsonl"), join(this.dataDir, "eval-gates"));
    for (const bot of scenario.bots) await this.createBot(bot.key, bot.name);
    // The server refuses a bot patch naming a team it has never seen, so a
    // scenario whose Primary Bot manages a team creates it first.
    for (const team of teams) {
      const response = await this.api.post("/api/sidebar-sections", { name: team });
      if (response.status >= 300) throw new Error("team creation failed: " + JSON.stringify(response.body));
    }
    for (const bot of scenario.bots) {
      const patch = liveBotPatch(bot);
      if (Object.keys(patch).length > 0) {
        const response = await this.api.patch("/api/bots/" + this.botId(bot.key), patch);
        if (response.status >= 300) throw new Error("bot patch failed: " + JSON.stringify(response.body));
      }
    }
  }

  /** Creates one more bot mid-run (the judge gets its own bot so its turns
   * never pollute the scenario bot's evidence). Without an engine override
   * the new bot runs on the tested instance and model, as before. */
  async createBot(key: string, name: string, engine?: { instanceId: string; model: string }): Promise<void> {
    const created = (await runControlOmb(["new-bot", "--name", name], {
      env: { SAGAX_URL: this.session!.url },
    })) as { bot: { id: string; activeTaskId: string } };
    this.bots.set(key, { id: created.bot.id, threadId: created.bot.activeTaskId });
    const selection = engine ?? { instanceId: this.instance.instanceId, model: this.instance.model };
    const response = await this.api.patch("/api/bots/" + created.bot.id, {
      modelSelection: { instanceId: selection.instanceId, model: selection.model },
    });
    if (response.status >= 300) throw new Error("model selection patch failed: " + JSON.stringify(response.body));
  }

  protected override async runWorldStep(step: Step, _ctx: WorldContext): Promise<string> {
    if (step.kind === "waitForNodeStatus") {
      const key = this.botKey(step.bot);
      await waitUntil(
        "handoff node " + key + " to be " + step.status,
        async () => this.readHandoffs().find((node) => this.botKeyOf(node.botId) === key)?.status,
        (status) => status === step.status,
        step.timeoutMs ?? 20_000,
      );
      return "node " + key + " is " + step.status;
    }
    if (step.kind === "setConfig") {
      const response = await this.api.patch("/api/config", step.config);
      if (response.status >= 300) throw new Error("config patch failed: " + JSON.stringify(response.body));
      return "config patched: " + JSON.stringify(step.config);
    }
    throw new Error("step " + step.kind + " is not available in the live world");
  }

  /** The coordinated turns in the server's runtime.db (server/testing/handoff-rows.ts). */
  protected override readHandoffs(): Array<Record<string, any>> {
    return readRuntimeHandoffs(this.dataDir);
  }

  /** Derives scripted-engine-shaped evidence rows from each bot's real
   * thread: one row per real turn, tool calls from that turn's activity
   * messages. This is what lets the tier-1 snapshot and scorers score a
   * live run unchanged. Only messages carrying a turnId count as turns:
   * a freshly created bot's thread starts with two greeting messages
   * (text plus options card) that belong to no turn, and counting them
   * would settle every waitForTurns before its first send and let the
   * judge read its own greeting as the reply to grade. */
  protected override async evidence(): Promise<Array<Record<string, any>>> {
    const rows: Array<Record<string, any>> = [];
    for (const [key, bot] of this.bots) {
      const messages = await this.threadMessages(bot.threadId);
      const turnMessages = messages.filter((message) => message.role === "bot" && message.turnId !== undefined);
      const turns = new Map<string, Array<(typeof turnMessages)[number]>>();
      for (const message of turnMessages) {
        const turnKey = message.turnId!;
        const bucket = turns.get(turnKey) ?? [];
        bucket.push(message);
        turns.set(turnKey, bucket);
      }
      let turnIndex = 0;
      for (const bucket of turns.values()) {
        rows.push({
          botId: bot.id,
          botKey: key,
          turnIndex,
          threadId: bot.threadId,
          system: "",
          prompt: "",
          evidence: bucket
            .filter((message) => message.kind === "activity" && message.tool?.name !== undefined)
            .map((message) => ({
              step: { tool: message.tool!.name!, arguments: message.tool?.arguments ?? {} },
              response: {},
            })),
        });
        turnIndex += 1;
      }
    }
    return rows;
  }

  override async close(): Promise<void> {
    await this.session?.close();
  }
}
