// @ts-nocheck
/** testCliBinary (#1388). Pure move from server/index.ts. */
import type { BUILT_IN_DRIVERS } from "../drivers/builtIn.ts";
import type { CliTestProbe } from "../routes/cli-test.ts";
export type Host = Record<string, any>;

export function createTestCliBinary(getHost: () => Host): any {
async function testCliBinary(
  cli: string,
  driver: (typeof BUILT_IN_DRIVERS)[number] | undefined,
): Promise<CliTestProbe> {
  const host = getHost();

  return new Promise((resolve) => {
    host.execCli(
      cli,
      ["--version"],
      {
        timeout: 10_000,
        // SIGKILL, not SIGTERM: a child that traps TERM (sh -c "trap '' TERM;
        // sleep 99999") would otherwise never fire the callback and pin the
        // HTTP socket forever. maxBuffer bounds a chatty --version too.
        killSignal: "SIGKILL",
        maxBuffer: 1024 * 64,
        env: host.cliProbeEnvironment()
      },
      (err, stdout) => {
        if (err) {
          const e = err as NodeJS.ErrnoException & { killed?: boolean };
          // err.code is an errno CONSTANT ("ENOENT", "EACCES") only for spawn
          // failures; for a non-zero exit it's the exit STATUS (a number) and
          // for a timeout it's null + killed:true — describeSpawnFailure words
          // only the first kind
          const exceededBuffer = e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
          const isSpawnError = typeof e.code === "string" && !exceededBuffer;
          let message: string;
          let messageCode: CliTestProbe["messageCode"];
          if (exceededBuffer) {
            message = "CLI test produced more than 64 KiB of output";
            messageCode = { code: "cli-test-output-limit", params: { cli, kilobytes: 64 } };
          } else if (isSpawnError) {
            message = host.describeSpawnFailure(e, cli).message;
            if (e.code === "ENOENT") messageCode = { code: "cli-not-installed-recheck", params: { cli } };
            if (e.code === "EACCES" || e.code === "EPERM") messageCode = { code: "cli-not-executable-recheck", params: { cli } };
          } else if (e.killed) {
            message = "CLI test timed out after 10s";
            messageCode = { code: "cli-version-timeout", params: { cli, seconds: 10 } };
          } else {
            const detail = (host.stderrOf(err) || "").slice(0, 200) || err.message.split("\n")[0];
            const exitCode = String(e.code);
            message = `CLI exited with error ${exitCode}: ${detail}`;
            messageCode = { code: "cli-test-exit-error", params: { cli, exitCode, detail } };
          }
          resolve({ ok: false, message, messageCode, ...(driver?.install && isSpawnError ? { install: driver.install } : {}) });
          return;
        }
        resolve({ ok: true, version: stdout.trim().split("\n")[0] });
      },
    );
  });

}
  return testCliBinary;
}
