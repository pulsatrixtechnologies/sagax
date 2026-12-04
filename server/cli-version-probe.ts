import { findCliCandidates } from "./env-path.ts";
import { execCli } from "./procs.ts";

const CLI_VERSION_TIMEOUT_MS = 8_000;

/** What to launch: on Windows the checked copy's own path, since spawn-time
 * resolution reads the app's PATH, not the turn's (POSIX spawn already looks
 * up the turn's PATH). */
export function cliToLaunch(cli: string, checked: string | undefined, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" && checked ? checked : cli;
}

/** Shares version checks and retries empty responses. A failed check falls
 * back to the last version only while PATH still finds the same copy of the
 * CLI, so a newly found copy is never reported with another copy's version. */
export function cliVersionProbe(cli: string, run: typeof execCli = execCli, platform: NodeJS.Platform = process.platform) {
  let lastVersion: string | null = null;
  let readAt: string | undefined;
  let pending: { path: string | undefined; probe: Promise<{ version: string } | { reason: string }> } | undefined;
  return (env: NodeJS.ProcessEnv): Promise<{ version: string } | { reason: string }> => {
    if (pending && pending.path === env.PATH) return pending.probe;
    const at = findCliCandidates(cli, env.PATH ?? "")[0];
    if (at !== readAt) {
      lastVersion = null;
      readAt = at;
    }
    const deadline = Date.now() + CLI_VERSION_TIMEOUT_MS;
    const attempt = () => new Promise<{ error: Error | null; stdout: string }>((resolve) => {
      run(cliToLaunch(cli, at, platform), ["--version"], {
        timeout: Math.max(1, deadline - Date.now()),
        env,
      }, (error, stdout) => resolve({ error, stdout }));
    });
    const entry: NonNullable<typeof pending> = {
      path: env.PATH,
      probe: (async () => {
        let result = await attempt();
        if (!result.error && !result.stdout.trim() && Date.now() < deadline) result = await attempt();
        const version = result.error ? "" : result.stdout.trim();
        if (version) {
          lastVersion = version;
          return { version };
        }
        const failure = result.error as (NodeJS.ErrnoException & { killed?: boolean }) | null;
        const timedOut = failure?.killed === true && typeof failure.code !== "string";
        if (timedOut && lastVersion) return { version: lastVersion };
        return {
          reason: timedOut
            ? `\`${cli}\` took longer than 8 seconds to answer --version. The machine may be busy; check again.`
            : `\`${cli}\` CLI not found`,
        };
      })().finally(() => { if (pending === entry) pending = undefined; }),
    };
    pending = entry;
    return entry.probe;
  };
}
