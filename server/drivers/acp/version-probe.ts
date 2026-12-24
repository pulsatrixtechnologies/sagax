import { execCli, windowsLauncherMissing } from "../../procs.ts";
import { cliFailure, type VersionResult } from "../../cli-version-reader.ts";
import { versionFromProbe } from "./helpers.ts";

const NOT_INSTALLED = "isn't installed, or isn't on this app's PATH. Install it for the user running Sagax or use Set CLI, then check again.";

export function probeAcpVersion(cli: string, env: NodeJS.ProcessEnv) {
  const failureOf = cliFailure(cli);
  return new Promise<VersionResult>((resolve) => {
    const fail = (...args: Parameters<typeof failureOf>) => resolve(failureOf(...args));
    // A missing .cmd throws EINVAL from spawn before the callback, so the
    // absence is decided before the launch.
    if (windowsLauncherMissing(cli)) return fail("cli-not-installed-recheck", NOT_INSTALLED);
    execCli(cli, ["--version"], { timeout: 8000, env }, (err, stdout, stderr) => {
      // Keep arbitrary process output out of Settings.
      if (err) {
        const failure = err as NodeJS.ErrnoException & { killed?: boolean };
        if (failure.code === "ENOENT" || (failure.code === "EINVAL" && windowsLauncherMissing(cli))) return fail("cli-not-installed-recheck", NOT_INSTALLED);
        if (failure.code === "EACCES" || failure.code === "EPERM") return fail("cli-not-executable-recheck", "isn't executable. Check its file permissions, then check again.");
        if (failure.killed && failure.code == null) return fail("cli-version-timeout", "version check timed out after 8 seconds. Check it in a terminal on the server, then try again.", 8);
        return fail("cli-version-check-failed", "version check failed. Run it with --version on the server to diagnose the installation, then check again.");
      }
      const version = versionFromProbe(stdout, stderr);
      if (!version) return fail("cli-version-empty-recheck", "returned no version. Check the configured executable with --version, then try again.");
      resolve({ version });
    });
  });
}
