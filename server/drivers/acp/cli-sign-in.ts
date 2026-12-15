// #5700: an engine whose login stays its CLI's asks the CLI itself whether it
// is signed in, so Settings never shows a signed-out CLI as ready. Recorded
// from the real CLIs on 2026-11-30, with an empty HOME:
// - kiro-cli 3.6.2 `whoami --format json`: signed out prints {"account":null}
//   and exits 1; KIRO_API_KEY set prints {"accountType":"ApiKey","email":null}
//   and exits 0.
// - Command Code 1.93.5 `cmd status --json`: signed out prints
//   {"authenticated":false,"version":"1.93.5"} and exits 1; signed in (or
//   COMMAND_CODE_API_KEY set) prints {"authenticated":true,...} and exits 0.
// - Devin 3000.15.14 `devin auth status`: the one that exits 0 either way, and
//   the only answer is its text: signed out prints "Not logged in." (recorded
//   2026-11-30 with an empty HOME).
// Setup status only: no turn is gated on it (requireAuthenticationBeforeSpawn
// stays off), so a probe that cannot answer never stops a bot.
import { execCli } from "../../procs.ts";

const PROBE_TIMEOUT_MS = 8_000;

/** Whether `cli args` answers signed in: it exits 0, and its answer does not
 * say no, whether that is JSON ({"account":null}, {"authenticated":false},
 * {"isAuthenticated":false}) or, as Devin's `devin auth status` does with exit
 * 0 either way, plain text ("Not logged in."). A probe that fails, times out
 * or exits non-zero is signed out. */
export function cliSignedIn(
  cli: string,
  args: readonly string[],
  env: Record<string, string | undefined>,
  run: typeof execCli = execCli,
): Promise<boolean> {
  return new Promise((resolve) => {
    run(cli, [...args], { timeout: PROBE_TIMEOUT_MS, env: env as NodeJS.ProcessEnv }, (err, stdout) => {
      resolve(!err && !saysSignedOut(String(stdout ?? "")));
    });
  });
}

function saysSignedOut(stdout: string): boolean {
  let answer: unknown;
  try {
    answer = JSON.parse(stdout.trim());
  } catch {
    return /^not logged in/i.test(stdout.trim());
  }
  if (!answer || typeof answer !== "object") return false;
  const record = answer as Record<string, unknown>;
  return record.account === null || record.authenticated === false || record.isAuthenticated === false;
}
