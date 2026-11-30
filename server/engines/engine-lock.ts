// The engine versions this release of the app was tested with.
//
// `engines.lock.json` at the repository root is the one place that knows them.
// The image's engines step installs from it (scripts/install-engines.mjs), the
// boot self-check reads what that step recorded (server/engines/engines-self-check.ts),
// and this module is what an engine the app installed from Settings is compared
// against, so that the copy the app owns runs the same version the image was
// built and tested with (D-20261115-054, #5699).
//
// The desktop app ships the lock as an app resource (electron-builder.yml):
// `<resources>/engines.lock.json`, in the folder the app hands its server as
// `SAGAX_RESOURCES_PATH`, the way the browser engine and DuckDB find theirs.
// The packaged server is one bundle, `<resources>/server/index.js`, so a path
// taken from this module's own place lands outside Resources there; it is only
// the source checkout's answer (the repository root, two folders up from
// `server/engines/`). A server image does not carry the lock where this looks,
// and needs it nowhere: that image installs its engines from the lock at build
// time and records the result in its manifest, so its engines are the tested
// versions already. Without a lock there is no tested version, and an install
// follows its source as before. `SAGAX_ENGINES_LOCK` names the file for a build
// that keeps it elsewhere, and for tests.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** One `engines.lock.json` `engines[]` entry, as far as this app cares. */
export interface TestedEngine {
  id: string;
  name: string;
  /** The driver kinds this engine's CLI serves (the names in contracts.ts). */
  drivers: string[];
  /** `npm`, `native` or `python`, as the lock spells it. */
  kind: string;
  /** The npm package, null when the lock installs this engine another way. */
  package: string | null;
  /** The version this release was tested with. */
  version: string;
  /** The command the engine runs by. */
  bin: string;
  /** False: the vendor's licence keeps the engine out of the public image. It
   * says nothing about an install the app makes for the person itself, so a
   * tested version applies to that copy just the same. */
  redistributable: boolean;
}

/** The lock file: `SAGAX_ENGINES_LOCK` when set, the copy among the desktop
 * app's resources when there is one, else the source checkout's. */
export function enginesLockPath(env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync): string {
  const set = env.SAGAX_ENGINES_LOCK?.trim();
  if (set) return set;
  const resources = env.SAGAX_RESOURCES_PATH?.trim();
  if (resources) {
    const shipped = join(resources, "engines.lock.json");
    if (exists(shipped)) return shipped;
  }
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "engines.lock.json");
}

/** The version inside a `--version` line: "2.1.318 (Claude Code)" is
 * "2.1.318". Digits, dots and a plain pre-release tag only, so what comes out
 * is safe to hand npm as a version. */
export function versionFromLine(line: string): string | null {
  const match = /\b(\d+\.\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?)/.exec(line.trim());
  return match ? match[1]! : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** The engines of the lock at `path`: empty when there is no lock, it cannot be
 * read or it is not shaped as the lock is (an image built without it, a damaged
 * file). Never an error: not knowing a tested version is never the person's. */
export function readTestedEngines(path: string = enginesLockPath()): TestedEngine[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return [];
  }
  if (!isRecord(raw) || !Array.isArray(raw.engines)) return [];
  return raw.engines.flatMap((item): TestedEngine[] => {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id) return [];
    if (typeof item.version !== "string" || !item.version) return [];
    if (typeof item.bin !== "string" || !item.bin) return [];
    return [{
      id: item.id,
      name: typeof item.name === "string" && item.name ? item.name : item.id,
      drivers: strings(item.drivers),
      kind: typeof item.kind === "string" ? item.kind : "",
      package: typeof item.package === "string" && item.package ? item.package : null,
      version: item.version,
      bin: item.bin,
      redistributable: item.redistributable !== false,
    }];
  });
}

let cache: { path: string; engines: TestedEngine[] } | null = null;

/** The lock, read once per process (it only changes with the app). */
export function testedEngines(path: string = enginesLockPath()): TestedEngine[] {
  if (!cache || cache.path !== path) cache = { path, engines: readTestedEngines(path) };
  return cache.engines;
}

/** A test writes its own lock: forget what this process read. */
export function resetTestedEngineLockCache(): void {
  cache = null;
}

/** The version this release was tested with for the npm package `pkg`, or null
 * when the lock does not name it. */
export function testedVersionOfPackage(pkg: string, engines: readonly TestedEngine[] = testedEngines()): string | null {
  return engines.find((engine) => engine.package === pkg)?.version ?? null;
}

/** The lock entry an instance of `driverKind` answers to, when that engine is
 * one the app installs and updates through npm. A native or Python engine keeps
 * its own installer (the driver's `installRuntime`), which has its own rules. */
export function testedEngineForDriver(driverKind: string, engines: readonly TestedEngine[] = testedEngines()): TestedEngine | null {
  if (!driverKind) return null;
  return engines.find((engine) => engine.kind === "npm" && engine.package && engine.drivers.includes(driverKind)) ?? null;
}
