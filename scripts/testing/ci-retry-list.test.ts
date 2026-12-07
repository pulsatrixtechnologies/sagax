import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { findRetryEntry, loadRetryList, retriesInCi, testIdentity } from "./ci-retry-list.mjs";
import { retrySummary } from "./ci-retry-summary.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const RUNNER = fileURLToPath(new URL("./ci-retry-runner.ts", import.meta.url));
const VITEST = join(ROOT, "node_modules", "vitest", "vitest.mjs");
const list = loadRetryList({});

const scratch: string[] = [];
afterEach(() => {
  for (const directory of scratch.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("the known-flaky list", () => {
  it("names an existing test, an owner and a reason for every entry, once", () => {
    // An empty list is valid: a flake leaves the list once it passes on the first run.
    for (const entry of list) {
      expect(Object.keys(entry).sort()).toEqual(["file", "owner", "reason", "since", "test"]);
      for (const value of Object.values(entry)) expect(value.trim()).not.toBe("");
      expect(entry.since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(existsSync(join(ROOT, entry.file)), entry.file).toBe(true);
      // Each part of the name is a describe or test title in that file.
      const source = readFileSync(join(ROOT, entry.file), "utf8");
      for (const title of entry.test.split(" > ")) expect(source, `${entry.file}: ${title}`).toContain(JSON.stringify(title).slice(1, -1));
    }
    const keys = list.map((entry) => `${entry.file} :: ${entry.test}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("retries only in CI", () => {
    expect(retriesInCi({ CI: "true" })).toBe(true);
    expect(retriesInCi({ CI: "1" })).toBe(true);
    for (const CI of [undefined, "", "false", "0"]) expect(retriesInCi({ CI })).toBe(false);
  });

  it("matches a test by its file and its full name, nothing looser", () => {
    const file = { filepath: join(ROOT, "server", "computer", "boat-included.test.ts") };
    const suite = { name: "waking a sleeping computer", suite: file, filepath: undefined as unknown as string };
    delete (suite as { filepath?: string }).filepath;
    const task = (name: string, parent: object = suite) => ({ name, file, suite: parent as never });
    const listed = testIdentity(ROOT, task("forgets a server error once a later resume is accepted"));
    expect(listed).toEqual({ file: "server/computer/boat-included.test.ts", test: "waking a sleeping computer > forgets a server error once a later resume is accepted" });
    // Match against a sample. The live list no longer retries this test.
    const sample = [{ ...listed, owner: "o", reason: "r", since: "2026-10-08" }];
    expect(findRetryEntry(sample, listed)?.owner).toBe("o");
    expect(list.some((entry) => entry.file === listed.file && entry.test === listed.test)).toBe(false);
    expect(findRetryEntry(sample, testIdentity(ROOT, task("reports the last server error, not a bare timeout, when the wait runs out on it")))).toBeUndefined();
    // the same title outside its describe block is another test
    expect(findRetryEntry(sample, testIdentity(ROOT, task("forgets a server error once a later resume is accepted", file)))).toBeUndefined();
  });
});

describe("the job summary", () => {
  it("lists each retried test with its owner, and warns about it", () => {
    const entry = { file: "server/computer/boat-included.test.ts", test: "waking a sleeping computer > forgets a server error once a later resume is accepted", owner: "o", reason: "r", since: "2026-10-08" };
    const log = [
      JSON.stringify({ file: entry.file, test: entry.test, retries: 1, state: "pass", platform: "win32" }),
      JSON.stringify({ file: "server/x.test.ts", test: "a > b", retries: 2, state: "fail", platform: "linux" }),
      "not json",
    ].join("\n");
    const { markdown, annotations } = retrySummary(log, [entry]);
    expect(markdown).toContain("### Flaky tests that needed a retry");
    expect(markdown).toContain(`| \`${entry.file}\` > ${entry.test.replace(/\\/g, "\\\\").replace(/\|/g, "\\|")} | 1 | passed on a retry | ${entry.owner} |`);
    expect(markdown).toContain("| `server/x.test.ts` > a > b | 2 | failed every attempt | unlisted |");
    expect(annotations).toHaveLength(2);
    expect(annotations[0]!.startsWith(`::warning file=${entry.file},title=Flaky test retried::`)).toBe(true);
  });

  it("escapes a backslash before a pipe, so a test name cannot split its table row", () => {
    const log = JSON.stringify({ file: "server/x.test.ts", test: "a \\| b", retries: 1, state: "pass", platform: "linux" });
    const { markdown } = retrySummary(log, list);
    expect(markdown).toContain("| `server/x.test.ts` > a \\\\\\| b | 1 |");
  });

  it("reports an unreadable list as a warning, apart from the retries", () => {
    const log = `${JSON.stringify({ listError: "the flaky-test list could not be read, so no test is retried: boom" })}\n${JSON.stringify({ listError: "the flaky-test list could not be read, so no test is retried: boom" })}\n`;
    const { markdown, annotations } = retrySummary(log, list);
    expect(annotations).toHaveLength(1);
    expect(annotations[0]).toMatch(/^::warning title=Flaky-test list unreadable::/);
    expect(markdown).toContain("The flaky-test list could not be read");
    expect(markdown).not.toContain("needed a retry");
  });

  it("says nothing when no test needed a retry", () => {
    expect(retrySummary("", list)).toEqual({ markdown: "", annotations: [] });
  });
});

describe("the runner", () => {
  /** A one-file vitest project: a listed test that fails its first attempt. */
  function project() {
    const directory = mkdtempSync(join(tmpdir(), "omb-ci-retry-"));
    scratch.push(directory);
    writeFileSync(join(directory, "flaky.test.mjs"), [
      'import { existsSync, writeFileSync } from "node:fs";',
      'const marker = new URL("./attempted", import.meta.url);',
      'describe("group", () => {',
      '  it("fails once", () => { if (!existsSync(marker)) { writeFileSync(marker, ""); throw new Error("first attempt"); } });',
      '  it("fails always", () => { throw new Error("unlisted"); });',
      "});",
      "",
    ].join("\n"));
    writeFileSync(join(directory, "vitest.config.mjs"), `export default { test: { globals: true, include: ["flaky.test.mjs"], runner: ${JSON.stringify(RUNNER)} } };\n`);
    writeFileSync(join(directory, "list.json"), JSON.stringify({ tests: [{ file: "flaky.test.mjs", test: "group > fails once", owner: "o", reason: "r", since: "2026-10-08" }] }));
    return directory;
  }

  async function vitest(directory: string, env: Record<string, string | undefined>) {
    const childEnv: Record<string, string | undefined> = { ...process.env, SAGAX_VITEST_RETRY_LIST: join(directory, "list.json"), SAGAX_VITEST_RETRY_LOG: join(directory, "retries.jsonl"), ...env };
    for (const [key, value] of Object.entries(childEnv)) if (value === undefined) delete childEnv[key];
    return new Promise<{ code: number; output: string }>((resolve) => {
      // vitest 5 writes the JSON report to a file, not stdout: read it back.
      const report = join(directory, "report.json");
      execFile(process.execPath, [VITEST, "run", "--config", join(directory, "vitest.config.mjs"), "--reporter=json", `--outputFile=${report}`], { cwd: directory, env: childEnv as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000 },
        (error, stdout, stderr) => resolve({ code: error ? Number(error.code ?? 1) : 0, output: `${stderr}\n${existsSync(report) ? readFileSync(report, "utf8") : stdout}` }));
    });
  }

  const results = (output: string) => {
    const report = JSON.parse(output.slice(output.indexOf("{"), output.lastIndexOf("}") + 1));
    return Object.fromEntries(report.testResults[0].assertionResults.map((test: { title: string; status: string }) => [test.title, test.status]));
  };

  it("retries a listed test in CI, records it, and leaves other tests alone", async () => {
    const directory = project();
    const { output } = await vitest(directory, { CI: "true" });
    expect(results(output)).toEqual({ "fails once": "passed", "fails always": "failed" });
    const lines = readFileSync(join(directory, "retries.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(lines).toEqual([{ file: "flaky.test.mjs", test: "group > fails once", retries: 1, state: "pass", platform: process.platform }]);
  }, 60_000);

  it("stops retrying a file's listed tests once one of them fails every attempt", async () => {
    // A broken fixture, not a flake: three attempts of every listed test
    // would multiply the shard's time past its job cap.
    const directory = mkdtempSync(join(tmpdir(), "omb-ci-retry-"));
    scratch.push(directory);
    writeFileSync(join(directory, "broken.test.mjs"), [
      'import { appendFileSync } from "node:fs";',
      'const attempt = (name) => appendFileSync(new URL("./attempts", import.meta.url), `${name}\\n`);',
      'it("first", () => { attempt("first"); throw new Error("broken"); });',
      'it("second", () => { attempt("second"); throw new Error("broken"); });',
      "",
    ].join("\n"));
    writeFileSync(join(directory, "vitest.config.mjs"), `export default { test: { globals: true, include: ["broken.test.mjs"], runner: ${JSON.stringify(RUNNER)} } };\n`);
    writeFileSync(join(directory, "list.json"), JSON.stringify({ tests: ["first", "second"].map((test) => ({ file: "broken.test.mjs", test, owner: "o", reason: "r", since: "2026-10-08" })) }));
    const { output } = await vitest(directory, { CI: "true" });
    expect(results(output)).toEqual({ first: "failed", second: "failed" });
    expect(readFileSync(join(directory, "attempts"), "utf8").trim().split("\n")).toEqual(["first", "first", "first", "second"]);
  }, 60_000);

  it("reads its own list in a happy-dom test file, where the global URL is the DOM's", async () => {
    // Every vitest job failed in CI once: `new URL(…)` built the default list
    // path with the DOM's URL, which fs refuses. Beside node_modules so happy-dom
    // resolves without placing the fixture inside Vitest's excluded dependency tree.
    const directory = mkdtempSync(join(ROOT, ".omb-ci-retry-"));
    scratch.push(directory);
    writeFileSync(join(directory, "dom.test.mjs"), 'it("runs in a DOM", () => { expect(typeof document).toBe("object"); });\n');
    writeFileSync(join(directory, "vitest.config.mjs"), `export default { test: { globals: true, environment: "happy-dom", include: ["dom.test.mjs"], runner: ${JSON.stringify(RUNNER)} } };\n`);
    const { code, output } = await vitest(directory, { CI: "true", SAGAX_VITEST_RETRY_LIST: undefined });
    expect(output).not.toContain("Unhandled");
    expect(results(output)).toEqual({ "runs in a DOM": "passed" });
    expect(code).toBe(0);
    // the list really loaded: the runner records nothing when it can read it
    expect(existsSync(join(directory, "retries.jsonl"))).toBe(false);
  }, 60_000);

  it("runs every test without retries when the list cannot be read", async () => {
    const directory = project();
    const { output } = await vitest(directory, { CI: "true", SAGAX_VITEST_RETRY_LIST: join(directory, "missing.json") });
    expect(output).not.toContain("Unhandled");
    expect(results(output)).toEqual({ "fails once": "failed", "fails always": "failed" });
    const logged = readFileSync(join(directory, "retries.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(logged).toEqual([{ listError: expect.stringContaining("the flaky-test list could not be read") }]);
  }, 60_000);

  it("never retries outside CI", async () => {
    const directory = project();
    const { output } = await vitest(directory, { CI: undefined });
    expect(results(output)).toEqual({ "fails once": "failed", "fails always": "failed" });
    expect(existsSync(join(directory, "retries.jsonl"))).toBe(false);
  }, 60_000);
});
