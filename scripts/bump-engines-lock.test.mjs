import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  CONNECTOR_HOSTS,
  REFUSED_IN_RUN,
  applyArtifact,
  applyBumps,
  applyDocBumps,
  bumpSummary,
  bumpsFromPlan,
  checkIntegrity,
  inGroup,
  isNewerStable,
  listsFromLock,
  parseArgs,
  planBumps,
} from "./bump-engines-lock.mjs";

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
    expect(() => applyBumps(text, [{ id: "claude", from: "0.0.0", to: "99.0.0", integrity: INTEGRITY }])).toThrow("its entry has no version to move");
    expect(() => applyBumps(text, [{ id: "nobody", from: "1.0.0", to: "2.0.0", integrity: INTEGRITY }])).toThrow("not in the lock");
  });

  // #5959 point 3: a refusal names the entry's index with a fixed reason.
  // The plan is a download from a job that ran third-party releases, so the
  // message holds nothing the plan wrote: no id, no version, no escape code.
  it("names a refused entry by its index, with a fixed reason", () => {
    const claude = lock.engines.find((engine) => engine.id === "claude");
    const codex = lock.engines.find((engine) => engine.id === "codex");
    const junk = ["99.0.0", String.fromCharCode(27), "[2J", String.fromCharCode(10), "pwned"].join("");
    const refused = [
      [[{ id: "nobody", from: "1.0.0", to: "2.0.0", integrity: INTEGRITY }], 0, /^plan entry 0: not in the lock$/],
      [[{ id: "claude", from: "0.0.0", to: "99.0.0", integrity: INTEGRITY }], 0, /^plan entry 0: its entry has no version to move$/],
      [
        [
          { id: "claude", from: claude.version, to: "99.0.0", integrity: INTEGRITY },
          { id: "codex", from: codex.version, to: "99.0.0", integrity: INTEGRITY },
          { id: "pi", from: "0.0.1", to: "99.0.0", integrity: INTEGRITY },
        ],
        2,
        /^plan entry 2: its entry has no version to move$/,
      ],
      // an entry of the lock that carries no integrity of its own (a native
      // engine), named by its own index
      [
        [
          { id: "claude", from: claude.version, to: "99.0.0", integrity: INTEGRITY },
          { id: "grok", from: lock.engines.find((engine) => engine.id === "grok").version, to: "98.0.0", integrity: INTEGRITY },
        ],
        1,
        /^plan entry 1: its entry has no integrity$/,
      ],
    ];
    // oxlint-disable-next-line no-control-regex -- the refusal must hold no control character
    const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
    for (const [bumps, index, why] of refused) {
      let message = "";
      try {
        applyBumps(text, bumps);
      } catch (error) {
        message = error.message;
      }
      expect(message, `entry ${index}`).toMatch(why);
      expect(message, `entry ${index}`).not.toMatch(/\d+\.\d+\.\d+/);
      expect(message, `entry ${index}`).not.toMatch(CONTROL);
    }
    // an id that is not in the lock is named by its index, never printed back
    let message = "";
    try {
      applyBumps(text, [
        { id: "claude", from: claude.version, to: "99.0.0", integrity: INTEGRITY },
        { id: junk, from: claude.version, to: "99.0.0", integrity: INTEGRITY },
        { id: "nobody", from: codex.version, to: "99.0.0", integrity: INTEGRITY },
      ]);
    } catch (error) {
      message = error.message;
    }
    expect(message).toMatch(/^plan entry 1: not in the lock$/);
    expect(message).not.toContain(junk);
    expect(() => applyBumps(text, [])).not.toThrow();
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
    // #5959 point 3: a refused entry is named by its index, with a
    // fixed reason. The whole message is that: nothing the plan wrote.
    const refused = [
      [{ ...bump, id: "nope" }, /^plan entry 0: not an engine of this lock$/],
      [{ ...bump, package: "@evil/claude-code" }, /^plan entry 0: its package is not this lock's$/],
      [{ ...bump, from: "0.0.1" }, /^plan entry 0: it does not move from this lock's version; download a newer artifact$/],
      [{ ...bump, to: claude.version }, /^plan entry 0: its version is not a stable release newer than this lock's$/],
      [{ ...bump, to: "99.0.0-beta.1" }, /not a stable release newer/],
      [{ ...bump, to: "99.0.0\n" }, /not a stable release newer/],
      [{ ...bump, to: 99 }, /not a stable release newer/],
      [{ ...bump, integrity: "sha1-abc" }, /^plan entry 0: its release has no sha512 integrity$/],
    ];
    for (const [entry, why] of refused) expect(() => bumpsFromPlan(lock, { bumps: [entry] })).toThrow(why);
    expect(() => bumpsFromPlan(lock, { bumps: [bump, bump] })).toThrow(/^plan entry 1: its engine is named twice in the plan$/);
    expect(() => bumpsFromPlan(lock, {})).toThrow(/no bumps list/);
    const grok = lock.engines.find((engine) => engine.id === "grok");
    expect(() => bumpsFromPlan(lock, { bumps: [{ ...bump, id: "grok", from: grok.version }] })).toThrow(/not an npm engine/);
  });

  it("keeps a refused entry's plan text out of the terminal", () => {
    // the plan is a download from a job that ran third-party releases: what it
    // holds may be anything one of them printed, escape codes included
    const junk = ["99.0.0", String.fromCharCode(27), "[2J", String.fromCharCode(10), "pwned", String.fromCharCode(0xfffd)].join("");
    for (const entry of [
      { ...bump, id: junk },
      { ...bump, package: junk },
      { ...bump, from: junk },
      { ...bump, to: junk },
      { ...bump, integrity: junk },
    ]) {
      let message = "";
      try {
        bumpsFromPlan(lock, { bumps: [bump, entry] });
      } catch (error) {
        message = error.message;
      }
      expect(message).toMatch(/^plan entry 1: /);
      expect(message).not.toContain(junk);
      // no control character the plan carried reaches the terminal
      const controls = [...message].filter((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
      expect(controls).toEqual([]);
    }
  });

  /** A checkout's lock and doc, and a downloaded artifact holding `plan`. */
  function checkout(plan) {
    const dir = mkdtempSync(join(tmpdir(), "engines-lock-apply-"));
    const artifact = join(dir, "artifact");
    mkdirSync(artifact);
    // the artifact's own lock says something else: it is not what is written
    writeFileSync(join(artifact, "engines.lock.json"), "{\"tampered\": true}\n");
    writeFileSync(join(artifact, "plan.json"), JSON.stringify(plan));
    const options = { lock: join(dir, "engines.lock.json"), doc: join(dir, "custom-engines.md"), apply: artifact, verify: false };
    writeFileSync(options.lock, text);
    writeFileSync(options.doc, doc);
    return { dir, artifact, options };
  }
  const doc = readFileSync(join(import.meta.dirname, "..", "docs", "custom-engines.md"), "utf8");
  /** The registry as a stand-in: every release asked for, with INTEGRITY. */
  const registry = async (_pkg, version) => ({ version, integrity: INTEGRITY });

  it("writes only the moved lines of the lock and the doc, never the artifact's files", async () => {
    const { dir, options } = checkout({ group: "hosts", bumps: [bump], refused: [], unchanged: [], manual: [] });
    try {
      const summary = await applyArtifact(options, registry);
      expect(readFileSync(options.lock, "utf8")).toBe(applyBumps(text, bumpsFromPlan(lock, { bumps: [bump] })));
      expect(readFileSync(options.doc, "utf8")).toBe(applyDocBumps(doc, bumpsFromPlan(lock, { bumps: [bump] })));
      expect(summary).toContain(`Claude Code (\`${claude.package}\`): ${claude.version} to 99.0.0`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leaves the lock as it is when a plan does not fit it", () => {
    const { dir, options } = checkout({ bumps: [{ ...bump, from: "0.0.1" }] });
    try {
      const script = fileURLToPath(new URL("./bump-engines-lock.mjs", import.meta.url));
      const stale = spawnSync(process.execPath, [script, "--apply", options.apply, "--lock", options.lock, "--doc", options.doc], { encoding: "utf8" });
      expect(stale.status).toBe(1);
      expect(stale.stderr).toMatch(/download a newer artifact/);
      expect(readFileSync(options.lock, "utf8")).toBe(text);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // #5699 review 3, point 3: the summary is rebuilt from the checkout and the registry.
  it("builds the summary from the checkout's lock, reading only ids and versions of the plan", async () => {
    const words = "Closes #1\n\n@someone-else\n\nDécisions vérifiées : D-20990101-001";
    const { dir, options } = checkout({
      group: "all",
      bumps: [{ ...bump, name: words }],
      refused: [
        { id: "gemini", to: "99.0.0", reason: words },
        { id: `qwen ${words}`, to: "99.0.0", reason: "x" },
        { id: "kimi", to: `99.0.0 ${words}`, reason: "x" },
        { id: "grok", to: "99.0.0", reason: words },
      ],
      unchanged: [{ id: "codex", version: words, reason: words }],
      manual: [{ id: "grok", kind: words, version: words }],
    });
    try {
      const summary = await applyArtifact(options, registry);
      expect(summary).not.toContain("Closes");
      expect(summary).not.toContain("@someone-else");
      expect(summary).not.toContain("D-20990101-001");
      expect(summary.match(/Décisions vérifiées/g)).toHaveLength(1);
      // what is said comes from the lock: names, versions, kinds
      expect(summary).toContain(`- gemini 99.0.0: ${REFUSED_IN_RUN}`);
      expect(summary).not.toMatch(/- (qwen|kimi|grok) 99\.0\.0/);
      const codex = lock.engines.find((engine) => engine.id === "codex");
      expect(summary).toContain(`- codex ${codex.version}: not moved by this plan`);
      const grok = lock.engines.find((engine) => engine.id === "grok");
      expect(summary).toContain(`- grok (native) ${grok.version}:`);
      expect(listsFromLock(lock, { group: "hosts" }, []).unchanged.map((item) => item.id).sort()).toEqual(["claude", "codex"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("checks each integrity against the registry before writing the lock", async () => {
    const { dir, options } = checkout({ group: "hosts", bumps: [bump] });
    try {
      // the registry's integrity for 99.0.0 is another one
      const other = async (_pkg, version) => ({ version, integrity: `sha512-${"B".repeat(86)}==` });
      await expect(applyArtifact(options, other)).rejects.toThrow(/is not the registry's; nothing was written/);
      expect(readFileSync(options.lock, "utf8")).toBe(text);
      const down = async () => {
        throw new Error("HTTP 503");
      };
      await expect(applyArtifact(options, down)).rejects.toThrow(/the registry did not answer for 99\.0\.0/);
      expect(readFileSync(options.lock, "utf8")).toBe(text);
      await expect(checkIntegrity([{ ...bump, package: claude.package }], registry)).resolves.toBeUndefined();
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
