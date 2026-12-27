// Whether a container engine still holds one desktop. Only the engine's own
// definite reply counts as an absence: a timeout, a refused connection or a
// reply about another name proves nothing.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import type { CommandRunner } from "./container-computer.ts";
import { RUNTIMES, type Runtime } from "./local-vm-target.ts";

class ContainerAbsent extends Error {}

/** `inspect` for one exact name. Apple container before 1.0 answers an unknown
 * name with an empty list and exit code 0. */
export async function inspectContainer(runner: CommandRunner, engine: Runtime, name: string): Promise<{ stdout: string }> {
  const reply = await runner(engine, ["inspect", name]);
  if (engine === "container" && /^\s*\[\s*\]\s*$/.test(reply.stdout)) throw new ContainerAbsent(name);
  return reply;
}

export function containerAbsent(error: unknown, engine: Runtime, name: string): boolean {
  if (error instanceof ContainerAbsent) return true;
  if (!(error instanceof Error)) return false;
  const { stderr, killed, signal } = error as Error & { stderr?: string; killed?: boolean; signal?: string };
  if (killed || signal) return false;
  const reply = stderr || error.message;
  // Apple container 1.0 and later: `container not found: <name>`
  if (engine === "container") return reply.split(/container not found: /i).slice(1).some(rest => /^[\w.-]+/.exec(rest)?.[0] === name);
  return /\bno such (?:container|object)\b/i.test(reply);
}

/** The engine is not running, as it says itself. A timeout or a refused
 * permission is not that. */
function engineStopped(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { stderr, killed, signal } = error as Error & { stderr?: string; killed?: boolean; signal?: string };
  const reply = stderr || error.message;
  if (killed || signal || /permission denied|time(?:d )?-?out|deadline exceeded/i.test(reply)) return false;
  return /cannot connect to the docker daemon|failed to connect to the docker api|error during connect:.*docker|cannot connect to podman|unable to connect to podman|XPC connection error: connection invalid/is.test(reply);
}

/** Which engine made each desktop (LocalVmTarget.key), and whether that desktop
 * was confirmed gone since. True for this computer only: never exported
 * (workspace-backup-policy.ts). */
type Maker = { engine: Runtime; gone?: boolean };
const file = () => join(DATA_DIR, "desktop-engines.json");

function makers(): Record<string, Maker> {
  try {
    const saved = JSON.parse(readFileSync(file(), "utf8")) as Record<string, Maker>;
    return Object.fromEntries(Object.entries(saved).filter(([, row]) => RUNTIMES.includes(row?.engine)));
  } catch {
    return {};
  }
}

function saveMaker(key: string, maker: Maker): void {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileAtomic(file(), JSON.stringify({ ...makers(), [key]: maker }), { mode: 0o600 });
}

export function rememberEngine(key: string, engine: Runtime): void {
  const known = makers()[key];
  if (known?.engine !== engine || known.gone) saveMaker(key, { engine });
}

/** A desktop made before engines were remembered: the one that shows it. */
export function noticeEngine(key: string, engine: Runtime): void {
  const known = makers()[key];
  if (known && !known.gone) return;
  try { saveMaker(key, { engine }); } catch { /* noticed again at the next look */ }
}

/** Look for one desktop in every engine, its maker first. `absent` only when
 * each gave a definite answer. A stopped engine runs no desktop, unless it is
 * the maker: that one is asked, so it has to answer. */
export async function findDesktop(
  runner: CommandRunner,
  target: { key: string; containerName: string },
  engines: { preferred: Runtime; up: Runtime[]; installed: Runtime[] },
): Promise<{ engine: Runtime; absent: boolean }> {
  const maker = makers()[target.key];
  const first = maker && engines.up.includes(maker.engine) ? maker.engine : engines.preferred;
  let absent = true;
  for (const engine of new Set([first, engines.preferred, ...engines.installed])) {
    try {
      await inspectContainer(runner, engine, target.containerName);
      return { engine, absent: false };
    } catch (error) {
      if (containerAbsent(error, engine, target.containerName)) continue;
      if (engineStopped(error) && (maker?.engine !== engine || maker.gone)) continue;
      absent = false;
    }
  }
  if (absent && maker && !maker.gone) saveMaker(target.key, { ...maker, gone: true });
  return { engine: first, absent };
}
