import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DATA_DIR } from "../config.ts";
import type { SendTurnInput } from "../contracts.ts";
import { projectFolders } from "../index-leaves/turnGround.ts";
import { ENGINE_SETTINGS, realSettingsPath } from "./engine-settings-files.ts";
import { TASK_WORKSPACES_DIR, WORKSPACES_DIR } from "./workspace.ts";

const { ENGINES, AT_START, SETTINGS, PARTS, OUTPUTS } = ENGINE_SETTINGS;
const quote = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const either = (names: Iterable<string>) => "(" + [...new Set(names)].map(quote).join("|") + ")";
const roots = (paths: string[]) => either(paths.flatMap(path => [resolve(path), realSettingsPath(resolve(path))]));
// Seatbelt limits the length of a single string token. Split before escaping, including for deep projects.
function matches(pattern: string): string {
  const chunks = ("^" + pattern).match(/.{1,160}/gsu)!;
  return "(regex (string-append " + chunks.map(chunk => JSON.stringify(chunk)).join(" ") + "))";
}

/** The kernel checks paths at the write, including creation and replacement. Keep this profile in
 * the process reuse key. It belongs to the engine and its descendants, never to the server itself. */
export function settingsSandbox(turn: Pick<SendTurnInput, "botId" | "cwd" | "guestConfined" | "asksEach">,
  env: NodeJS.ProcessEnv = {},
  locations = { data: DATA_DIR, home: homedir(), workspaces: WORKSPACES_DIR, tasks: TASK_WORKSPACES_DIR }): string | undefined {
  if (process.platform !== "darwin" || !(turn.guestConfined || turn.asksEach)) return;
  const { data, home, workspaces, tasks: taskRoot } = locations;
  const bot = turn.botId;
  const own = bot && join(workspaces, bot);
  const tasks = bot && join(taskRoot, bot);
  const places = [home, ...(env.HOME ? [env.HOME] : []), ...(own ? [own] : []),
    ...(turn.cwd ? [turn.cwd, ...projectFolders(turn.cwd)] : [])];
  const start = "(" + roots(places) + (tasks ? "|" + roots([tasks]) + "/[^/]+" : "") + ")";
  const base = roots([data]);
  const engines = either(ENGINES);
  const custom = [env.CLAUDE_CONFIG_DIR, env.CODEX_HOME, env.GROK_HOME, env.PI_CODING_AGENT_DIR].filter((v): v is string => Boolean(v));
  const engine = "(" + start + "/([.]|[.]config/)" + engines
    + "|" + base + "/(principals/[^/]+/" + engines + "(-key)?|(org|engine-policies)/[^/]+)"
    + (custom.length ? "|" + roots(custom) : "") + ")";
  const inside = engine + "/([^/]+/)?";
  const skills = "(" + inside + "skills|" + base + "/principals/[^/]+/capability-skills"
    + (own ? "|" + roots([own]) + "/skills" : "") + ")";
  const outputs = OUTPUTS.source;
  return [
    "(version 1)(allow default)",
    "(deny job-creation appleevent-send)",
    '(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd") (global-name "com.apple.coreservices.appleevents"))',
    '(deny process-exec (literal "/bin/launchctl") (literal "/usr/bin/open"))',
    "(deny file-write* file-link " + matches(base + "/config[.]json$") + " " + matches(start + "/" + either(AT_START) + "$") + ")",
    "(deny file-write* file-link " + matches(inside + either([...SETTINGS, ...AT_START]) + "$") + " "
      + matches(inside + either(PARTS.filter(name => name !== "skills")) + "(/|$)") + ")",
    "(deny file-write* file-link (require-all " + matches(skills + "(/|$)") + " (require-not "
      + matches(skills + "/[^/]+/.+" + outputs) + ")))",
    // Moving a containing directory away must not turn an existing settings file into an ordinary file.
    "(deny file-write-unlink (require-all (vnode-type DIRECTORY) " + matches(engine + "(/[^/]+)?$") + ") " + matches(start + "(/[.]config)?$") + " "
      + matches(base + "(/principals(/[^/]+)?|/org|/engine-policies)?$") + " " + matches(roots([workspaces, taskRoot, ...(tasks ? [tasks] : [])]) + "$") + ")",
  ].join("\n");
}
