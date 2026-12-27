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

/** The engines that may still hold each desktop (LocalVmTarget.key): each one
 * that made it and was not confirmed without it since. True for this computer
 * only: never exported (workspace-backup-policy.ts). */
const file = () => join(DATA_DIR, "desktop-engines.json");

function records(): Record<string, Runtime[]> {
  try {
    const saved = JSON.parse(readFileSync(file(), "utf8")) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(saved).flatMap(([key, engines]) =>
      Array.isArray(engines) && engines.every(engine => RUNTIMES.includes(engine)) ? [[key, engines as Runtime[]]] : []));
  } catch {
    return {};
  }
}

/** Without a readable record, any engine may have made the desktop. */
const makersOf = (key: string): Runtime[] => records()[key] ?? [...RUNTIMES];

function save(all: Record<string, Runtime[]>): void {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileAtomic(file(), JSON.stringify(all), { mode: 0o600 });
}

/** Before an engine creates or starts the desktop. `first`: this computer never
 * had one for this key, so no other engine can hold it. */
export function rememberEngine(key: string, engine: Runtime, first = false): void {
  const all = records();
  const known = all[key] ?? (first ? [] : [...RUNTIMES]);
  if (!all[key] || !known.includes(engine)) save({ ...all, [key]: [...new Set([...known, engine])] });
}

/** A desktop this app did not start itself: the engine that shows it. */
export function noticeEngine(key: string, engine: Runtime): void {
  if (makersOf(key).includes(engine)) return;
  try { rememberEngine(key, engine); } catch { /* noticed again at the next look */ }
}

/** The desktop's owner is gone, and its desktop with it. */
export function forgetEngines(key: string): void {
  const { [key]: known, ...others } = records();
  if (known) save(others);
}

/** The installed engines that still have to say the desktop is gone. */
export const enginesToConfirm = (key: string, installed: Runtime[]): Runtime[] =>
  makersOf(key).filter(engine => installed.includes(engine));

/** Look for one desktop in every engine, its makers first. `absent` only when
 * each gave a definite answer, `unanswered` those that did not. A stopped engine runs no desktop, unless it may
 * have made this one: that one is asked, so it has to answer. */
export async function findDesktop(
  runner: CommandRunner,
  target: { key: string; containerName: string },
  engines: { preferred: Runtime; up: Runtime[]; installed: Runtime[] },
): Promise<{ engine: Runtime; absent: boolean; unanswered: Runtime[] }> {
  const makers = makersOf(target.key);
  const first = makers.includes(engines.preferred) ? engines.preferred
    : makers.find(engine => engines.up.includes(engine)) ?? engines.preferred;
  const gone: Runtime[] = [];
  const confirmGone = () => {
    if (!makers.some(engine => gone.includes(engine))) return;
    // Not saved: these engines are only asked again.
    try { save({ ...records(), [target.key]: makers.filter(engine => !gone.includes(engine)) }); } catch { /* see above */ }
  };
  let holder: Runtime | undefined;
  const unanswered: Runtime[] = [];
  for (const engine of new Set([first, engines.preferred, ...engines.installed])) {
    try {
      await inspectContainer(runner, engine, target.containerName);
      holder ??= engine;
    } catch (error) {
      if (containerAbsent(error, engine, target.containerName)) gone.push(engine);
      else if (!engineStopped(error) || makers.includes(engine)) unanswered.push(engine);
    }
  }
  confirmGone();
  return { engine: holder ?? first, absent: !holder && !unanswered.length, unanswered };
}
