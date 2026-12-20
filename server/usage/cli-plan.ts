import { codexAccountRequest } from "../drivers/codex-identity.ts";
import { execCli } from "../procs.ts";
import type { PlanAccount } from "./plan-usage-types.ts";

function codexWindow(window: Record<string, unknown> | undefined) {
  return window && { used_percent: window.usedPercent, window_minutes: window.windowDurationMins, reset_at: window.resetsAt };
}

function claudeText(text: string) {
  const session = /current session[^%\d]*(\d+(?:\.\d+)?)%/i.exec(text);
  const week = /current week[^%\d]*(\d+(?:\.\d+)?)%/i.exec(text);
  if (!session && !week) throw new Error("Missing usage windows");
  return {
    five_hour: session && { utilization: Number(session[1]) },
    seven_day: week && { utilization: Number(week[1]) },
  };
}

export async function readCliPlan(
  account: PlanAccount, base: NodeJS.ProcessEnv = process.env, timeout: number,
): Promise<Record<string, unknown> | null> {
  const env = { ...(account.isolated ? { PATH: base.PATH } : base), ...account.environment };
  if (account.configDir) env.CLAUDE_CONFIG_DIR = account.configDir;
  const cli = account.cli || account.driver;
  if (account.driver === "codex") {
    const limits = (await codexAccountRequest(cli, env, timeout, "account/rateLimits/read"))?.rateLimits;
    if (!limits) throw new Error("Missing rate limits");
    return { plan_type: limits.planType, rate_limit: {
      primary_window: codexWindow(limits.primary), secondary_window: codexWindow(limits.secondary),
    } };
  }
  const args = account.driver === "opencode" ? ["api", "GET", "/api/experimental/usage/limits"]
    : account.driver === "grok" ? ["usage", "--json"] : ["-p", "--no-session-persistence", "/usage"];
  return new Promise((resolve, reject) => {
    execCli(cli, args, { env, timeout, cwd: env.HOME, maxBuffer: 1_000_000 }, (error, stdout, stderr) => {
      if (/not (?:logged|signed) in/i.test(stdout + (stderr ?? ""))) return resolve(null);
      if (error) return reject(error);
      try {
        resolve(account.driver === "claude" && !stdout.trimStart().startsWith("{") ? claudeText(stdout) : JSON.parse(stdout));
      } catch (cause) { reject(cause); }
    });
  });
}
