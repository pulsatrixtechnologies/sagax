// Whether a container engine still holds one desktop. Only the engine's own
// definite reply counts as an absence: a timeout, a refused connection or a
// reply about another name proves nothing.
import type { CommandRunner } from "./container-computer.ts";
import type { Runtime } from "./local-vm-target.ts";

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
