// Where run_routine's check looks for the paths a routine cites (#7933): the
// place the routine will run, resolved as its page resolves it
// (shared/routine-run-place.ts, the bot's own computer before the person's
// order), read in the environment the run really uses (#7933 review): a
// routine's turn works in the bot owner's environment whatever its runAs
// says. On an organization server that is never this server's own disk: the
// owner's server environment when its status reads running, else the check
// says it did not look. The status read starts nothing; the look is a
// command, so an environment that stops between the two can be started by
// it (#7933 review). A solo server keeps its rule (#1996): this
// machine for a run it starts here; a cloud run and a bot on its own machine
// are said as not checked, each with its reason, never silence.
import { routineRunPlace } from "../../shared/routine-run-place.ts";
import { citedPathWarnings, type CitedPathWarning, type CitedPathsLook } from "./routine-cited-paths.ts";
import { routinePlaceDevices } from "./routine-readiness-computers.ts";
import { routineTurnPerson } from "./routine-wire-place.ts";

export type Host = Record<string, any>;

interface CitedRoutine { botId: string; prompt: string; runOn?: string; runAs?: string }

// One line per path: 1 found, 0 not. The paths ride as arguments, never in
// the script text.
const EXISTS_SH = 'for p in "$@"; do case "$p" in "~/"*) p="$HOME/${p#??}";; esac; if [ -e "$p" ]; then echo 1; else echo 0; fi; done';
const ENVIRONMENT = "the server environment this routine runs in";

/** Where the paths are looked for. `speaker`: the person the calling turn speaks for.
 * Every place this check does not read is `unreachable` with its reason: a
 * machine-hosted bot, a personal cloud run or a failed lookup answer "not
 * checked", never silence. The one case left is a solo server keeping its own
 * disk, which is `{ kind: "here" }`. */
export function citedPathsLook(host: Host, routine: CitedRoutine, speaker: string | undefined): CitedPathsLook {
  const bot = host.store.bot(routine.botId);
  if (!bot) return { kind: "unreachable", why: "the bot of this routine is not found here" };
  if (host.approvalHostOf(bot).kind === "machine") return { kind: "unreachable", why: "the bot runs on its own machine, which the check does not read" };
  if (host.IDENTITY.kind !== "perspicax") return routine.runOn === "cloud"
    ? { kind: "unreachable", why: "this routine runs in the cloud, which the check does not read" }
    : { kind: "here" };
  // The turn's real destination first (#7933 review): a routine's turn works
  // in the bot owner's environment, with that person's order, whatever its
  // runAs says, and that is where the files it cites live.
  const principal = routineTurnPerson(host, bot, routine);
  if (!principal) return { kind: "unreachable", why: "nobody is known to run this routine" };
  const sandbox = host.userSandbox;
  const used = routineRunPlace({
    runOn: routine.runOn === "cloud" || host.cloudOnlyBot?.(bot.id) ? "cloud" : routine.runOn,
    botComputer: bot.computer ?? null,
    botOrder: bot.computerOrder ?? null,
    personOrder: typeof host.desktopBridges.orderOf === "function" ? host.desktopBridges.orderOf(principal) : null,
    devices: routinePlaceDevices(host, principal),
    sandboxConfigured: Boolean(sandbox),
    hideNames: true,
  }).find((entry) => entry.used);
  if (!used || used.place === "off") return { kind: "unreachable", why: "this routine has no computer the check can read" };
  if (used.place !== "cloud") return { kind: "unreachable", why: "this routine runs on the person's own computer, which the check does not read" };
  // Isolation between people: only the person whose environment the run
  // uses has it read. Any other caller, the person it runs as included,
  // gets path_unchecked with the reason.
  if (speaker?.trim().toLowerCase() !== principal) return { kind: "unreachable", why: "this routine runs in another person's server environment, which the check does not read" };
  return {
    kind: "remote",
    where: `in ${ENVIRONMENT}`,
    asleep: `${ENVIRONMENT} is not running now, and the check does not start it`,
    silent: `${ENVIRONMENT} did not answer`,
    awake: async () => (await sandbox.status(principal, bot.id)).state === "running",
    exists: async (paths) => {
      const result = await sandbox.exec(principal, { argv: ["/bin/sh", "-c", EXISTS_SH, "sagax-cited-paths", ...paths], timeoutSec: 10, maxOutputBytes: 4096 }, bot.id);
      if (result.exitCode !== 0 || result.timedOut) throw new Error("no answer");
      return result.stdout.split("\n").filter((line: string) => line === "1" || line === "0").map((line: string) => line === "1");
    },
  };
}

export function createRoutineCitedPathWarnings(getHost: () => Host) {
  return async function routineCitedPathWarnings(routine: CitedRoutine, speaker?: string): Promise<CitedPathWarning[]> {
    const look = citedPathsLook(getHost(), routine, speaker);
    return citedPathWarnings(routine.prompt, look);
  };
}

/** #7933 review: why the internal route's check read nothing and cited no
 * path (its answers threw). Same words the check itself uses for a place it
 * cannot read, so the two failures are told alike. */
export function routineCitedPathsUncheckedWhy(routine: CitedRoutine): string {
  let look: CitedPathsLook;
  try {
    look = citedPathsLook({} as Host, routine, undefined);
  } catch {
    return "the check could not read the environment this routine runs in";
  }
  return look.kind === "unreachable" ? look.why : "the check could not read the environment this routine runs in";
}
