// @ts-nocheck
/** startBotBoat (#1388). Pure move from server/index.ts. */
import { BOAT_DELETING, BOAT_DELETION_FINISHED } from "../computer/boat-delete-journal.ts";
export type Host = Record<string, any>;

const REMOVAL_POLL_MS = 3_000;

export function createStartBotBoat(getHost: () => Host): any {
async function startBotBoat(bot: BotRecord, opts: { existingOnly?: boolean; budgetMs?: number } = {}) {
  const host = getHost();
  const deadline = Date.now() + (opts.budgetMs ?? host.CLOUD_COMPUTER_START_BUDGET_MS);

  let b = await host.boat.findBoat(host.cfg, bot.id);
  const lifecycleOf = () => host.boat.boatTurnLifecycleAction(typeof b?.state === "string" ? b.state : null);
  let lifecycle = lifecycleOf();
  if (lifecycle === "provision" && opts.existingOnly === true) return null;
  if (lifecycle === "provision") {
    host.broadcast({ kind: "computer", botId: bot.id, state: "provisioning", place: "cloud" });
    await provisionOnceRemoved(bot, deadline);
    b = await host.boat.findBoat(host.cfg, bot.id);
    lifecycle = lifecycleOf();
  }
  // an archived boat answers every action with an error until it resumes —
  // wake it here, once, instead of letting the agent discover it one failed
  // tool call at a time.
  if (lifecycle === "wake") {
    host.broadcast({ kind: "computer", botId: bot.id, state: "waking", place: "cloud" });
    b = (await host.boat.readyBoat(host.cfg, bot.id, Math.max(1_000, deadline - Date.now()))) ?? b;
    lifecycle = lifecycleOf();
  }
  return b && lifecycle === "attach" ? b : null;

  /** A start that failed removes the computer it created, so the next one can meet that removal still under way. */
  async function provisionOnceRemoved(target: BotRecord, until: number): Promise<void> {
    for (;;) {
      try {
        await host.boat.provisionBoat(host.cfg, target.id, target.name);
        return;
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        if ((code !== BOAT_DELETING && code !== BOAT_DELETION_FINISHED) || Date.now() + REMOVAL_POLL_MS >= until) throw error;
        if (code === BOAT_DELETING) await new Promise(resolve => setTimeout(resolve, REMOVAL_POLL_MS));
      }
    }
  }
}
  return startBotBoat;
}
