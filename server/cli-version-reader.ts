import type { EngineCliReason } from "../shared/engine-cli-reason.ts";

export type VersionResult = { version: string } | { reason: string; reasonCode: EngineCliReason };

export function cliFailure(cli: string) {
  return (code: EngineCliReason["code"], message: string, seconds?: number) => ({
    reason: `\`${cli}\` ${message}`,
    reasonCode: { code, params: { cli, ...(seconds ? { seconds } : {}) } },
  });
}

/** A busy machine can time out even after a successful probe of the same binary. */
export function cliVersionReader(cli: string): (err: Error | null, stdout: string) => VersionResult {
  let last: string | null = null;
  const fail = cliFailure(cli);
  return (err, stdout) => {
    const version = err ? "" : stdout.trim();
    if (version) return { version: (last = version) };
    const failure = err as (NodeJS.ErrnoException & { killed?: boolean }) | null;
    if (failure?.code === "ENOENT") return fail("cli-not-found", "CLI not found");
    if (failure?.code === "EACCES" || failure?.code === "EPERM") return fail("cli-version-permission", "could not run --version. Check its file permissions.");
    if (failure?.killed && typeof failure.code !== "string") {
      return last ? { version: last } : fail("cli-version-slow", "took longer than 8 seconds to answer --version. The machine may be busy; check again.", 8);
    }
    return err ? fail("cli-version-no-report", "could not report its version. Check that it starts in a terminal, then check again.")
      : fail("cli-version-empty", "returned no version. Check again.");
  };
}
