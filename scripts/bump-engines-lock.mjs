#!/usr/bin/env node
// Move the npm engines of engines.lock.json to their newest release (M-20261124-042:
// keep third parties up to date). The lock is the version each Sagax release is
// tested with: the image installs it, and the desktop app moves the engines it
// installed itself to it (server/engines/engine-tested-update.ts, #5699). A lock
// nobody moves ships an engine weeks old to every new install, so this runs on
// its own every week and at every release cut (.github/workflows/engines-lock-bump.yml),
// which hands the proposed lock over as an artifact and keeps one issue,
// "Engines lock: versions to bump". The pull request is made from that
// artifact by a developer or an agent, with --apply (docs/releasing.md).
//
//   node scripts/bump-engines-lock.mjs [--lock engines.lock.json] [--group all|hosts|others]
//                                      [--write] [--verify] [--summary bump.md] [--plan plan.json]
//                                      [--doc docs/custom-engines.md]
//   node scripts/bump-engines-lock.mjs --apply <artifact folder> [--verify] [--summary bump.md]
//
// --group   hosts: only the connector hosts (CONNECTOR_HOSTS), whose bump
//           waits for a check on the new CLI; others: every other npm
//           engine, which moves without one. Two pull requests, so the
//           engines that need no capture are never held behind one.
// --write   writes the new versions and their sha512 integrity into the lock,
//           touching only those two lines of each engine moved, and the
//           "Pinned" cell of each in docs/custom-engines.md.
// --verify  installs each new release into a scratch prefix and runs its
//           `--version` first; a release that does not install or start is
//           left out of the bump, with the reason in the summary.
// --summary writes what moved, what was left and what to check by hand as
//           Markdown (the pull request body).
// --plan    writes the same as JSON (bumps, refused, unchanged, manual): what
//           the workflow's issue table is built from, and what --apply reads.
// --apply   reads <folder>/plan.json from a downloaded artifact
//           (`gh run download <run id> -n engines-lock-others -D <folder>`)
//           and moves this checkout's lock and docs/custom-engines.md by it:
//           each bump is checked against the lock here (same engine, same
//           package, the version it moves from, a newer stable release) and
//           its sha512 integrity against the registry's for that release,
//           then written the way --write does, never by copying the
//           artifact's files over. The summary (--summary, the pull request
//           body) is rebuilt from the checkout and the registry: of the
//           plan, only ids and versions are read, each checked. With
//           --verify, each release is installed and started again on this
//           machine first.
//
// Only `kind: "npm"` engines are moved here, and only up, to a stable release.
// The native and Python engines are pinned with per-platform archives and
// hashes; the summary lists them so a person checks them by hand.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY = "https://registry.npmjs.org";
const FETCH_TIMEOUT_MS = 30_000;
const INSTALL_TIMEOUT_MS = 10 * 60_000;
const VERSION_TIMEOUT_MS = 90_000;

/** The engines whose connector launch profile is pinned to the lock
 * (server/connectors/launch-profile.contract.test.ts): a bump of one turns
 * that contract red until the profile is checked on the new CLI and the
 * connector shapes are captured again. */
export const CONNECTOR_HOSTS = ["claude", "codex", "grok"];

/** `1.2.3` as numbers; null for anything else (a pre-release included). */
function stable(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version ?? "").trim());
  return match ? match.slice(1).map(Number) : null;
}

/** True when `candidate` is a stable release newer than `current`. */
export function isNewerStable(current, candidate) {
  const have = stable(current);
  const next = stable(candidate);
  if (!have || !next) return false;
  for (let i = 0; i < 3; i += 1) if (next[i] !== have[i]) return next[i] > have[i];
  return false;
}

/** Whether `group` (all, hosts or others) takes the engine `id`. */
export function inGroup(group, id) {
  if (group === "hosts") return CONNECTOR_HOSTS.includes(id);
  if (group === "others") return !CONNECTOR_HOSTS.includes(id);
  return true;
}

/** The npm engines that have a newer stable release, from `latestOf`
 * (package -> { version, integrity } | null), among `group`. */
export async function planBumps(lock, latestOf, group = "all") {
  const bumps = [];
  const unchanged = [];
  const manual = [];
  for (const engine of Array.isArray(lock?.engines) ? lock.engines : []) {
    if (!inGroup(group, engine.id)) continue;
    if (engine.kind !== "npm" || typeof engine.package !== "string") {
      manual.push({ id: engine.id, kind: engine.kind, version: engine.version });
      continue;
    }
    let latest = null;
    try {
      latest = await latestOf(engine.package);
    } catch (error) {
      unchanged.push({ id: engine.id, version: engine.version, reason: `the registry did not answer: ${error instanceof Error ? error.message : String(error)}` });
      continue;
    }
    if (!latest || !isNewerStable(engine.version, latest.version)) {
      unchanged.push({ id: engine.id, version: engine.version, reason: latest ? `latest is ${latest.version}` : "no latest release" });
      continue;
    }
    if (typeof latest.integrity !== "string" || !/^sha512-[A-Za-z0-9+/]+=*$/.test(latest.integrity)) {
      unchanged.push({ id: engine.id, version: engine.version, reason: `${latest.version} has no sha512 integrity` });
      continue;
    }
    bumps.push({
      id: engine.id,
      name: engine.name ?? engine.id,
      package: engine.package,
      bin: engine.bin,
      installScripts: engine.installScripts === true,
      from: engine.version,
      to: latest.version,
      integrity: latest.integrity,
    });
  }
  return { bumps, unchanged, manual };
}

/** The lock's text with each bump's version and integrity replaced in that
 * engine's own entry, every other byte as it was. A bump that does not fit says
 * which entry of the list it is, by its index, with a fixed reason (#5959
 * point 3): what the plan holds is its own text, never shown here. */
export function applyBumps(text, bumps) {
  const list = Array.isArray(bumps) ? bumps : [];
  const refuse = (index, why) => {
    throw new Error(`plan entry ${index}: ${why}`);
  };
  let out = text;
  for (const [index, bump] of list.entries()) {
    const start = out.indexOf(`"id": "${bump.id}"`);
    if (start < 0) refuse(index, "not in the lock");
    const nextEntry = out.indexOf(`"id": "`, start + 1);
    const end = nextEntry < 0 ? out.length : nextEntry;
    let entry = out.slice(start, end);
    const version = `"version": "${bump.from}"`;
    if (!entry.includes(version)) refuse(index, "its entry has no version to move");
    entry = entry.replace(version, `"version": "${bump.to}"`);
    const integrity = /"integrity": "[^"]*"/;
    if (!integrity.test(entry)) refuse(index, "its entry has no integrity");
    entry = entry.replace(integrity, `"integrity": "${bump.integrity}"`);
    out = out.slice(0, start) + entry + out.slice(end);
  }
  const parsed = JSON.parse(out);
  for (const [index, bump] of list.entries()) {
    const engine = parsed.engines.find((candidate) => candidate.id === bump.id);
    if (engine?.version !== bump.to || engine.integrity !== bump.integrity) refuse(index, "the lock did not take the bump");
  }
  return out;
}

/** docs/custom-engines.md lists the set (the lock's own comment): each moved
 * engine's "Pinned" cell follows. A row that is not there is left alone. */
export function applyDocBumps(text, bumps) {
  return text.split("\n").map((line) => {
    const bump = bumps.find((candidate) => line.startsWith("|") && line.includes(`npm \`${candidate.package}\``));
    return bump ? line.replace(`| ${bump.from} |`, `| ${bump.to} |`) : line;
  }).join("\n");
}

const INTEGRITY = /^sha512-[A-Za-z0-9+/]+=*$/;
/** A version a plan may name: three numbers, nothing around them. */
const STRICT_VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const GROUPS = ["all", "hosts", "others"];

/** The bumps of a plan written by --plan (an artifact of the workflow),
 * checked against this checkout's lock before anything is written: the
 * artifact comes from a job that installed and ran third-party releases, so
 * it is data to check, not a file to copy. Throws on the first bump that does
 * not fit, and says which entry by its index with a fixed reason: what the
 * plan holds is its own text (#5959 point 3), never shown here. */
export function bumpsFromPlan(lock, plan) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.bumps)) throw new Error("plan.json has no bumps list");
  const engines = Array.isArray(lock?.engines) ? lock.engines : [];
  const seen = new Set();
  return plan.bumps.map((bump, index) => {
    const where = `plan entry ${index}`;
    const id = typeof bump?.id === "string" ? bump.id : "";
    const engine = engines.find((candidate) => candidate.id === id);
    if (!engine) throw new Error(`${where}: not an engine of this lock`);
    if (seen.has(id)) throw new Error(`${where}: its engine is named twice in the plan`);
    seen.add(id);
    if (engine.kind !== "npm" || typeof engine.package !== "string") throw new Error(`${where}: not an npm engine here`);
    if (bump.package !== engine.package) throw new Error(`${where}: its package is not this lock's`);
    if (bump.from !== engine.version) throw new Error(`${where}: it does not move from this lock's version; download a newer artifact`);
    if (typeof bump.to !== "string" || !STRICT_VERSION.test(bump.to) || !isNewerStable(engine.version, bump.to)) throw new Error(`${where}: its version is not a stable release newer than this lock's`);
    if (typeof bump.integrity !== "string" || !INTEGRITY.test(bump.integrity)) throw new Error(`${where}: its release has no sha512 integrity`);
    return {
      id,
      name: engine.name ?? id,
      package: engine.package,
      bin: engine.bin,
      installScripts: engine.installScripts === true,
      from: engine.version,
      to: bump.to,
      integrity: bump.integrity,
    };
  });
}

/** What the summary says of a release the workflow's run left out: the
 * reason it wrote is in its own summary, never in this one. */
export const REFUSED_IN_RUN = "did not install or start in the workflow's run (its summary, in the artifact, says why)";
/** What the summary says of a release --verify left out on this machine
 * (the reason is printed on the terminal, never written in the summary). */
export const REFUSED_HERE = "did not install or start on this machine (the reason is printed where --apply ran)";

/** #5699 review 3, point 3: the summary's lists for --apply, rebuilt from
 * this checkout's lock. Of the plan, only its group and each refused entry's
 * id and version are read: an id that names an npm engine of this lock in
 * that group, not moved, and a version of three numbers newer than the
 * lock's. Everything else in the summary comes from the lock. */
export function listsFromLock(lock, plan, bumps) {
  const group = GROUPS.includes(plan?.group) ? plan.group : "all";
  const engines = (Array.isArray(lock?.engines) ? lock.engines : []).filter((engine) => inGroup(group, engine.id));
  const npm = (engine) => engine.kind === "npm" && typeof engine.package === "string";
  const moved = new Set(bumps.map((bump) => bump.id));
  const refused = [];
  for (const item of Array.isArray(plan?.refused) ? plan.refused : []) {
    const engine = engines.find((candidate) => candidate.id === item?.id);
    const to = item?.to;
    if (!engine || !npm(engine) || moved.has(engine.id) || refused.some((entry) => entry.id === engine.id)) continue;
    if (typeof to !== "string" || !STRICT_VERSION.test(to) || !isNewerStable(engine.version, to)) continue;
    refused.push({ id: engine.id, to, reason: REFUSED_IN_RUN });
  }
  const left = new Set([...moved, ...refused.map((entry) => entry.id)]);
  return {
    refused,
    manual: engines.filter((engine) => !npm(engine)).map((engine) => ({ id: engine.id, kind: engine.kind, version: engine.version })),
    unchanged: engines.filter((engine) => npm(engine) && !left.has(engine.id)).map((engine) => ({ id: engine.id, version: engine.version, reason: "not moved by this plan" })),
  };
}

/** #5699 review 3, point 3: each bump's integrity is the registry's own for
 * that release (`releaseOf(package, version)` -> { version, integrity }),
 * checked before anything is written. Throws on the first that is not, or
 * that the registry does not answer for. */
export async function checkIntegrity(bumps, releaseOf) {
  for (const bump of bumps) {
    let release;
    try {
      release = await releaseOf(bump.package, bump.to);
    } catch (error) {
      throw new Error(`${bump.id}: the registry did not answer for ${bump.to} (${error instanceof Error ? error.message : String(error)}); nothing was written`);
    }
    if (release?.version !== bump.to || release?.integrity !== bump.integrity) {
      throw new Error(`${bump.id}: the plan's integrity for ${bump.to} is not the registry's; nothing was written`);
    }
  }
}

/** The pull request body: what moved, what to check, what stayed. */
export function bumpSummary({ bumps, unchanged, manual, refused = [] }) {
  const lines = ["Moves the engines of `engines.lock.json` to their newest release (M-20261124-042, #5699).", ""];
  if (bumps.length) {
    lines.push("## Moved", "");
    for (const bump of bumps) lines.push(`- ${bump.name} (\`${bump.package}\`): ${bump.from} to ${bump.to}`);
    lines.push("");
  } else {
    lines.push("Nothing to move: every npm engine is on its newest release.", "");
  }
  if (refused.length) {
    lines.push("## Left at their version", "");
    for (const item of refused) lines.push(`- ${item.id} ${item.to}: ${item.reason}`);
    lines.push("");
  }
  const hosts = bumps.filter((bump) => CONNECTOR_HOSTS.includes(bump.id));
  if (hosts.length) {
    lines.push("## Connector hosts to check again", "");
    for (const bump of hosts) {
      lines.push(`- ${bump.id} ${bump.to}: check the launch profile on this CLI, capture the connector shapes again on a signed-in machine (docs/verification/connectors-hub-measures.md), then move \`checkedPin\` and \`measuredOn\` in server/connectors/launch-profile.contract.test.ts.`);
    }
    lines.push("");
  }
  if (manual.length) {
    lines.push("## Pinned by hand", "");
    for (const item of manual) lines.push(`- ${item.id} (${item.kind}) ${item.version}: its archives and their hashes are pinned by hand.`);
    lines.push("");
  }
  if (unchanged.length) {
    lines.push("<details><summary>Not moved</summary>", "");
    for (const item of unchanged) lines.push(`- ${item.id} ${item.version}: ${item.reason}`);
    lines.push("", "</details>", "");
  }
  lines.push("Décisions vérifiées : M-20261124-042, D-20261115-054", "");
  return lines.join("\n");
}

/** The release `pkg@version` on the public registry. */
async function registryRelease(pkg, version) {
  const response = await fetch(`${REGISTRY}/${pkg.replace("/", "%2f")}/${version}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json();
  return { version: body?.version, integrity: body?.dist?.integrity };
}

/** The newest release of `pkg` on the public registry. */
async function registryLatest(pkg) {
  const response = await fetch(`${REGISTRY}/${pkg.replace("/", "%2f")}/latest`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json();
  return { version: body?.version, integrity: body?.dist?.integrity };
}

/** Install the new release into a scratch prefix and run its `--version`:
 * null when it installs and starts, else why not. */
function verifyRelease(bump) {
  const prefix = mkdtempSync(join(tmpdir(), "sagax-engine-bump-"));
  try {
    const scripts = bump.installScripts ? [`--allow-scripts=${bump.package}`] : ["--ignore-scripts"];
    const install = spawnSync("npm", ["install", "-g", "--prefix", prefix, "--loglevel=error", "--include=optional", "--no-fund", "--no-audit", ...scripts, `${bump.package}@${bump.to}`], {
      encoding: "utf8",
      timeout: INSTALL_TIMEOUT_MS,
    });
    if (install.status !== 0) return `npm could not install it: ${(install.stderr || install.stdout || "").trim().split("\n").slice(-3).join(" ").slice(0, 300)}`;
    const bin = process.platform === "win32" ? join(prefix, `${bump.bin}.cmd`) : join(prefix, "bin", bump.bin);
    const started = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: VERSION_TIMEOUT_MS, env: { ...process.env, NO_COLOR: "1" } });
    if (started.status !== 0) return `it does not start: ${(started.stderr || started.stdout || String(started.error ?? "")).trim().slice(0, 300)}`;
    return null;
  } finally {
    rmSync(prefix, { recursive: true, force: true });
  }
}

export function parseArgs(argv) {
  const options = { lock: join(ROOT, "engines.lock.json"), doc: join(ROOT, "docs", "custom-engines.md"), group: "all", write: false, verify: false, summary: "", plan: "", apply: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--lock") options.lock = resolve(argv[++index] ?? "");
    else if (arg === "--group") options.group = argv[++index] ?? "";
    else if (arg === "--write") options.write = true;
    else if (arg === "--verify") options.verify = true;
    else if (arg === "--summary") options.summary = resolve(argv[++index] ?? "");
    else if (arg === "--plan") options.plan = resolve(argv[++index] ?? "");
    else if (arg === "--apply") options.apply = resolve(argv[++index] ?? "");
    else if (arg === "--doc") options.doc = resolve(argv[++index] ?? "");
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!["all", "hosts", "others"].includes(options.group)) throw new Error("--group is all, hosts or others");
  if (options.apply && (options.write || options.plan)) throw new Error("--apply writes the lock itself; it takes neither --write nor --plan");
  return options;
}

/** Install and start each bump on this machine; the ones that do not are
 * left out, with why. */
function verified(bumps) {
  const refused = [];
  const kept = bumps.filter((bump) => {
    const why = verifyRelease(bump);
    if (why) refused.push({ id: bump.id, to: bump.to, reason: why });
    return !why;
  });
  return { kept, refused };
}

/** --apply: move this checkout's lock and doc by a downloaded artifact's
 * plan, and return the pull request body, rebuilt from the checkout and the
 * registry (`releaseOf`, the public registry by default). */
export async function applyArtifact(options, releaseOf = registryRelease) {
  const text = readFileSync(options.lock, "utf8");
  const lock = JSON.parse(text);
  const plan = JSON.parse(readFileSync(join(options.apply, "plan.json"), "utf8"));
  let bumps = bumpsFromPlan(lock, plan);
  await checkIntegrity(bumps, releaseOf);
  const lists = listsFromLock(lock, plan, bumps);
  if (options.verify) {
    const result = verified(bumps);
    bumps = result.kept;
    for (const item of result.refused) console.error(`${item.id} ${item.to}: ${item.reason}`);
    lists.refused = [...lists.refused, ...result.refused.map(({ id, to }) => ({ id, to, reason: REFUSED_HERE }))];
  }
  if (bumps.length) {
    writeFileSync(options.lock, applyBumps(text, bumps));
    if (existsSync(options.doc)) writeFileSync(options.doc, applyDocBumps(readFileSync(options.doc, "utf8"), bumps));
  }
  return bumpSummary({ bumps, ...lists });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.apply) {
    const summary = await applyArtifact(options);
    if (options.summary) writeFileSync(options.summary, summary);
    console.log(summary);
    return;
  }
  const text = readFileSync(options.lock, "utf8");
  const plan = await planBumps(JSON.parse(text), registryLatest, options.group);
  let refused = [];
  if (options.verify) {
    const result = verified(plan.bumps);
    plan.bumps = result.kept;
    refused = result.refused;
  }
  if (options.write && plan.bumps.length) {
    writeFileSync(options.lock, applyBumps(text, plan.bumps));
    if (existsSync(options.doc)) writeFileSync(options.doc, applyDocBumps(readFileSync(options.doc, "utf8"), plan.bumps));
  }
  const summary = bumpSummary({ ...plan, refused });
  if (options.summary) writeFileSync(options.summary, summary);
  if (options.plan) writeFileSync(options.plan, `${JSON.stringify({ group: options.group, ...plan, refused }, null, 2)}\n`);
  console.log(summary);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
