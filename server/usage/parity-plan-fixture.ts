// Fixed plan and usage answers for the iPad parity captures of the usage
// surfaces. Off unless SAGAX_PARITY_PLAN_USAGE=1, which those captures set
// and nothing else does, so a chat captured without it stays as it is.
// The names are the product names the card already shows. No person, no host.

const DAY_TURNS = [4, 8, 2, 6, 3, 9, 1];

export function parityPlanUsageEnabled(): boolean {
  return process.env.SAGAX_PARITY_PLAN_USAGE === "1";
}

function window(used: number, resetsAt: string, hours?: number) {
  return {
    available: true,
    remainingPercent: 100 - used,
    usedPercent: used,
    resetsAt,
    ...(hours ? { hours } : {}),
  };
}

/** Two subscription rows. The week is the fuller window of the pair (65%),
 * and Claude's own week (86%) is the chat bar's notice. */
export function parityPlanUsageReport(now = Date.now()) {
  const weekReset = new Date(now + 3.2 * 24 * 3600_000).toISOString();
  const hourReset = new Date(now + 4 * 3600_000).toISOString();
  const row = (id: string, name: string, driver: string, plan: string, fiveHour: number, weekly: number) => ({
    id,
    name,
    driver,
    plan,
    ok: true,
    error: null,
    state: "windows" as const,
    access: "subscription" as const,
    instanceId: id,
    instanceIds: [id],
    fiveHour: window(fiveHour, hourReset, 5),
    weekly: window(weekly, weekReset),
    extra: [],
    models: [],
    failure: null,
  });
  return {
    fetchedAt: new Date(now).toISOString(),
    providers: [
      row("claude", "Claude", "claude", "Pro", 22, 86),
      row("codex", "ChatGPT", "codex", "Plus", 60, 44),
    ],
  };
}

function group(key: string, label: string, turns: number, apiCostUsd = 0) {
  return {
    key,
    label,
    turns,
    input: 0,
    output: 0,
    cachedInput: 0,
    costUsd: 0,
    estimatedUsd: null,
    ...(apiCostUsd > 0 ? { apiCostUsd } : {}),
    unpriced: 0,
    billableUsd: null,
  };
}

function daysOf(from: string, to: string): string[] {
  const out: string[] = [];
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return out;
  for (let at = start; at <= end; at += 86_400_000) out.push(new Date(at).toISOString().slice(0, 10));
  return out;
}

/** The same answer for every range, so the chart and the tiles do not move
 * between the two captures. Day rows follow the requested days; the headline
 * stays 112 turns, the sum of the tiles. */
export function parityMeUsage(groupBy: string, from: string, to: string, fromIso: string, toIso: string) {
  const bots = [
    { botId: "ara", botName: "Ara", turns: 80, hours: 2, cost: 0.9 },
    { botId: "helix", botName: "Helix", turns: 32, hours: 0.8, cost: 0.35 },
  ];
  let groups;
  if (groupBy === "day") {
    groups = daysOf(from, to).map((day, index) => group(`day:${day}`, day, DAY_TURNS[index % DAY_TURNS.length]!));
  } else if (groupBy === "model") {
    groups = [group("model:sonnet", "Sonnet", 70, 0.8), group("model:haiku", "Haiku", 42, 0.45)];
  } else if (groupBy === "engine") {
    groups = [group("engine:claude", "Claude", 80, 0.9), group("engine:codex", "ChatGPT plan", 32, 0.35)];
  } else {
    groups = bots.map(({ botId, botName, turns, cost }) => group(`bot:${botId}`, botName, turns, cost));
  }
  return {
    from: fromIso,
    to: toIso,
    groupBy,
    groups,
    total: group("total", "Total", 112, 1.25),
    hoursSaved: bots.reduce((sum, bot) => sum + bot.hours, 0),
    turnsByBot: bots.map(({ botId, botName, turns }) => ({ botId, botName, turns })),
    hoursByBot: bots.map(({ hours }) => hours),
  };
}
