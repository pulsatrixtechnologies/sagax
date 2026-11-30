import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { CONNECTOR_HOSTS, applyBumps, applyDocBumps, bumpSummary, bumpsFromPlan, inGroup, isNewerStable, parseArgs, planBumps } from "./bump-engines-lock.mjs";

const text = readFileSync(join(import.meta.dirname, "..", "engines.lock.json"), "utf8");
const lock = JSON.parse(text);
const INTEGRITY = `sha512-${"A".repeat(86)}==`;

describe("which releases move the lock", () => {
  it("moves up to a stable release only", () => {
    expect(isNewerStable("2.1.318", "2.1.332")).toBe(true);
    expect(isNewerStable("0.160.0", "0.161.0")).toBe(true);
    expect(isNewerStable("1.9.9", "1.10.0")).toBe(true);
    expect(isNewerStable("2.1.318", "2.1.318")).toBe(false);
    expect(isNewerStable("2.1.318", "2.1.300")).toBe(false);
    expect(isNewerStable("2.1.318", "2.2.0-beta.1")).toBe(false);
    expect(isNewerStable("2026.10.01-e373342", "2026.11.01")).toBe(false);
  });

  it("plans the npm engines with a newer release, and lists the others", async () => {
    const latest = { "@anthropic-ai/claude-code": { version: "99.0.0", integrity: INTEGRITY } };
    const plan = await planBumps(lock, async (pkg) => latest[pkg] ?? { version: "0.0.1", integrity: INTEGRITY });
    expect(plan.bumps).toEqual([expect.objectContaining({ id: "claude", package: "@anthropic-ai/claude-code", to: "99.0.0", integrity: INTEGRITY, installScripts: true })]);
    // grok and cursor are native archives, hermes a Python source: by hand
    expect(plan.manual.map((item) => item.id).sort()).toEqual(["cursor", "grok", "hermes"]);
    expect(plan.unchanged.map((item) => item.id)).toContain("codex");
  });

  it("splits the connector hosts from the engines that move without a capture", async () => {
    const newer = async () => ({ version: "99.0.0", integrity: INTEGRITY });
    expect((await planBumps(lock, newer, "hosts")).bumps.map((bump) => bump.id).sort()).toEqual(["claude", "codex"]);
    const others = (await planBumps(lock, newer, "others")).bumps.map((bump) => bump.id);
    expect(others).toContain("pi");
    expect(others).not.toContain("claude");
    expect(inGroup("all", "claude")).toBe(true);
    expect(inGroup("hosts", "grok")).toBe(true);
    expect(inGroup("others", "grok")).toBe(false);
  });

  it("keeps an engine whose registry does not answer or whose release has no sha512", async () => {
    const plan = await planBumps(lock, async (pkg) => {
      if (pkg === "@openai/codex") throw new Error("timeout");
      return { version: "99.0.0", integrity: pkg === "@google/gemini-cli" ? "sha1-abc" : INTEGRITY };
    });
    expect(plan.bumps.map((bump) => bump.id)).not.toContain("codex");
    expect(plan.bumps.map((bump) => bump.id)).not.toContain("gemini");
    expect(plan.unchanged.find((item) => item.id === "codex").reason).toContain("did not answer");
    expect(plan.unchanged.find((item) => item.id === "gemini").reason).toContain("no sha512");
  });
});

describe("writing the lock", () => {
  it("changes only the moved engines' version and integrity lines", () => {
    const claude = lock.engines.find((engine) => engine.id === "claude");
    const pi = lock.engines.find((engine) => engine.id === "pi");
    const out = applyBumps(text, [
      { id: "claude", from: claude.version, to: "99.0.0", integrity: INTEGRITY },
      { id: "pi", from: pi.version, to: "98.0.0", integrity: INTEGRITY },
    ]);
    const before = text.split("\n");
    const after = out.split("\n");
    expect(after).toHaveLength(before.length);
    const changed = after.flatMap((line, index) => (line === before[index] ? [] : [line.trim()]));
    expect(changed).toEqual([
      '"version": "99.0.0",',
      `"integrity": "${INTEGRITY}",`,
      '"version": "98.0.0",',
      `"integrity": "${INTEGRITY}",`,
    ]);
    const parsed = JSON.parse(out);
    expect(parsed.engines.find((engine) => engine.id === "claude").version).toBe("99.0.0");
    expect(parsed.engines.find((engine) => engine.id === "codex").version).toBe(lock.engines.find((engine) => engine.id === "codex").version);
  });

  it("moves the Pinned cell of each moved engine in docs/custom-engines.md", () => {
    const doc = readFileSync(join(import.meta.dirname, "..", "docs", "custom-engines.md"), "utf8");
    const claude = lock.engines.find((engine) => engine.id === "claude");
    const out = applyDocBumps(doc, [{ id: "claude", package: claude.package, from: claude.version, to: "99.0.0" }]);
    const changed = out.split("\n").filter((line, index) => line !== doc.split("\n")[index]);
    expect(changed).toEqual([`| Claude Code | \`claudeAgent\` | npm \`@anthropic-ai/claude-code\` | 99.0.0 | Anthropic Commercial Terms |`]);
  });

  it("refuses a bump that does not match the lock", () => {
    expect(() => applyBumps(text, [{ id: "claude", from: "0.0.0", to: "99.0.0", integrity: INTEGRITY }])).toThrow("no \"version\": \"0.0.0\"");
    expect(() => applyBumps(text, [{ id: "nobody", from: "1.0.0", to: "2.0.0", integrity: INTEGRITY }])).toThrow("not in the lock");
  });
});

describe("the pull request body", () => {
  it("names what moved, the connector hosts to check again and what stays by hand", () => {
    const body = bumpSummary({
      bumps: [
        { id: "claude", name: "Claude Code", package: "@anthropic-ai/claude-code", from: "2.1.318", to: "2.1.332" },
        { id: "pi", name: "pi", package: "@earendil-works/pi-coding-agent", from: "1.0.1", to: "1.0.4" },
      ],
      unchanged: [{ id: "codex", version: "0.160.0", reason: "latest is 0.160.0" }],
      manual: [{ id: "grok", kind: "native", version: "1.0.46" }],
      refused: [{ id: "gemini", to: "0.63.0", reason: "it does not start: Error" }],
    });
    expect(body).toContain("Claude Code (`@anthropic-ai/claude-code`): 2.1.318 to 2.1.332");
    expect(body).toContain("claude 2.1.332: check the launch profile");
    expect(body).not.toContain("pi 1.0.4: check the launch profile");
    expect(body).toContain("gemini 0.63.0: it does not start");
    expect(body).toContain("grok (native) 1.0.46");
    expect(CONNECTOR_HOSTS).toEqual(["claude", "codex", "grok"]);
    expect(body).not.toMatch(/[\u2013\u2014]/);
  });
});

// #5699 review 2, point 3: the workflow no longer pushes nor opens a pull
// request. It hands the proposal over as an artifact (plan.json among it);
// a developer or an agent moves a checkout's lock with --apply.
describe("applying a downloaded artifact (--apply)", () => {
  const claude = lock.engines.find((engine) => engine.id === "claude");
  const bump = { id: "claude", package: claude.package, from: claude.version, to: "99.0.0", integrity: INTEGRITY };

  it("takes each bump only when it fits the lock in the checkout", () => {
    expect(bumpsFromPlan(lock, { bumps: [bump] })).toEqual([expect.objectContaining({ id: "claude", from: claude.version, to: "99.0.0", integrity: INTEGRITY })]);
    const refused = [
      [{ ...bump, id: "nope" }, /not an engine of this lock/],
      [{ ...bump, package: "@evil/claude-code" }, /the plan names @evil\/claude-code/],
      [{ ...bump, from: "0.0.1" }, /download a newer artifact/],
      [{ ...bump, to: claude.version }, /not a stable release newer/],
      [{ ...bump, to: "99.0.0-beta.1" }, /not a stable release newer/],
      [{ ...bump, integrity: "sha1-abc" }, /no sha512 integrity/],
    ];
    for (const [entry, why] of refused) expect(() => bumpsFromPlan(lock, { bumps: [entry] })).toThrow(why);
    expect(() => bumpsFromPlan(lock, { bumps: [bump, bump] })).toThrow(/named twice/);
    expect(() => bumpsFromPlan(lock, {})).toThrow(/no bumps list/);
    const grok = lock.engines.find((engine) => engine.id === "grok");
    expect(() => bumpsFromPlan(lock, { bumps: [{ ...bump, id: "grok", from: grok.version }] })).toThrow(/not an npm engine/);
  });

  it("writes only the moved lines of the lock and the doc, never the artifact's files", () => {
    const dir = mkdtempSync(join(tmpdir(), "engines-lock-apply-"));
    try {
      const artifact = join(dir, "artifact");
      mkdirSync(artifact);
      // the artifact's own lock says something else: it is not what is written
      writeFileSync(join(artifact, "engines.lock.json"), "{\"tampered\": true}\n");
      writeFileSync(join(artifact, "plan.json"), JSON.stringify({ group: "hosts", bumps: [bump], refused: [], unchanged: [], manual: [] }));
      const lockCopy = join(dir, "engines.lock.json");
      const docCopy = join(dir, "custom-engines.md");
      writeFileSync(lockCopy, text);
      const doc = readFileSync(join(import.meta.dirname, "..", "docs", "custom-engines.md"), "utf8");
      writeFileSync(docCopy, doc);
      const script = fileURLToPath(new URL("./bump-engines-lock.mjs", import.meta.url));
      const run = spawnSync(process.execPath, [script, "--apply", artifact, "--lock", lockCopy, "--doc", docCopy, "--summary", join(dir, "pr.md")], { encoding: "utf8" });
      expect(run.status, run.stderr).toBe(0);
      expect(readFileSync(lockCopy, "utf8")).toBe(applyBumps(text, bumpsFromPlan(lock, { bumps: [bump] })));
      expect(readFileSync(docCopy, "utf8")).toBe(applyDocBumps(doc, bumpsFromPlan(lock, { bumps: [bump] })));
      expect(readFileSync(join(dir, "pr.md"), "utf8")).toContain(`Claude Code (\`${claude.package}\`): ${claude.version} to 99.0.0`);
      // a plan that does not fit leaves the lock as it is
      writeFileSync(join(artifact, "plan.json"), JSON.stringify({ bumps: [{ ...bump, from: "0.0.1" }] }));
      writeFileSync(lockCopy, text);
      const stale = spawnSync(process.execPath, [script, "--apply", artifact, "--lock", lockCopy, "--doc", docCopy], { encoding: "utf8" });
      expect(stale.status).toBe(1);
      expect(stale.stderr).toMatch(/download a newer artifact/);
      expect(readFileSync(lockCopy, "utf8")).toBe(text);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses --apply with --write or --plan", () => {
    expect(() => parseArgs(["--apply", "x", "--write"])).toThrow(/neither --write nor --plan/);
    expect(() => parseArgs(["--apply", "x", "--plan", "p.json"])).toThrow(/neither --write nor --plan/);
    expect(parseArgs(["--plan", "p.json", "--write"]).plan).toMatch(/p\.json$/);
  });
});
