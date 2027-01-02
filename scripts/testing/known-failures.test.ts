import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  classify,
  closingEvidence,
  coversEveryPlatform,
  entryPlatforms,
  EVERY_PLATFORM,
  extractResults,
  failingSwiftTests,
  filesRunOn,
  github,
  GROUP_ABOVE,
  GUARD_FOLDERS,
  greenEvidence,
  jobsWithoutRunner,
  identityKey,
  listedGuardTests,
  onlyShrinks,
  openRegressionIssues,
  openSwiftRegressionIssue,
  planRegressionUpdates,
  recoverFailedOn,
  regressionMarker,
  reportRendererSmoke,
  RUN_MARKER,
  seedList,
  shrink,
  SWIFT_IDENTITY,
  swiftOutcome,
  updateRegressionIssues,
  updateSightings,
  VITEST_RUN,
  WHOLE_FILE,
  maskPrivateDetails,
} from "./known-failures.mjs";

const script = fileURLToPath(new URL("./known-failures.mjs", import.meta.url));
const listPath = new URL("./known-failures.json", import.meta.url);
const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "known-failures-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const root = "/repo";
/** A vitest JSON report in the shape `--reporter=json` writes. */
const report = (files: { name: string; status: string; message?: string; tests: [string[], string, string][] }[]) => ({
  testResults: files.map((file) => ({
    name: `${root}/${file.name}`,
    status: file.status,
    message: file.message ?? "",
    assertionResults: file.tests.map(([ancestorTitles, title, status]) => ({ ancestorTitles, title, status, fullName: [...ancestorTitles, title].join(" "), failureMessages: [] as string[] })),
  })),
});
const entry = (file: string, test: string) => ({ file, test, owner: "unassigned", reason: "r", since: "2026-11-10" });
/** A job's steps as ci.yml reads them from the Actions API: one step ran. */
const RAN = [{ status: "completed", conclusion: "success" }];

describe("the known-failures list", () => {
  it("is committed in the shape of the flaky-test list, and starts empty until the first run on GitHub fills it", () => {
    const list = JSON.parse(readFileSync(listPath, "utf8"));
    expect(typeof list.$comment).toBe("string");
    expect(Array.isArray(list.tests)).toBe(true);
    for (const test of list.tests) expect(Object.keys(test).sort()).toEqual(["file", "owner", "platforms", "reason", "since", "test"]);
  });

  it("names the runners each entry fails on, from the runs, never every platform by default (#3569)", () => {
    const list = JSON.parse(readFileSync(listPath, "utf8"));
    for (const test of list.tests) {
      expect(test.platforms.length, identityKey(test)).toBeGreaterThan(0);
      expect(test.platforms, identityKey(test)).toEqual([...new Set(test.platforms as string[])].sort());
      for (const os of test.platforms) expect(EVERY_PLATFORM, identityKey(test)).toContain(os);
    }
  });

  it("names no guard test: a guard test is fixed on every platform, never listed (#3558)", () => {
    expect(listedGuardTests(JSON.parse(readFileSync(listPath, "utf8")))).toEqual([]);
  });

  it("refuses a list that names a file of the guard tests list, whatever the test", () => {
    const list = { tests: [entry("server/a.test.ts", "breaks"), entry("scripts/testing/agents-md.guard.test.ts", WHOLE_FILE)] };
    expect(listedGuardTests(list)).toEqual([
      "scripts/testing/agents-md.guard.test.ts > (whole file) is a guard test: fix it, never list it in scripts/testing/known-failures.json",
    ]);
    expect(listedGuardTests(list, ["server/a.test.ts"])).toHaveLength(1);
  });

  it("refuses every test of the safety folder, guard tests list or not (#3569)", () => {
    expect(GUARD_FOLDERS).toContain("server/safety/");
    const list = { tests: [entry("server/safety/sensitive-path.test.ts", "refuses /proc secrets"), entry("server/safety-net.test.ts", "x")] };
    expect(listedGuardTests(list, [])).toEqual([
      "server/safety/sensitive-path.test.ts > refuses /proc secrets is a guard test: fix it, never list it in scripts/testing/known-failures.json",
    ]);
  });
});

describe("extractResults", () => {
  it("names each test by its file relative to the root and its describe blocks joined with ' > '", () => {
    const results = extractResults(report([
      { name: "server/a.test.ts", status: "failed", tests: [[["outer", "inner"], "breaks", "failed"], [[], "works", "passed"], [[], "later", "skipped"]] },
    ]), root, 1);
    expect(results).toEqual([
      { file: "server/a.test.ts", test: "outer > inner > breaks", state: "fail" },
      { file: "server/a.test.ts", test: "works", state: "pass" },
      { file: "server/a.test.ts", test: WHOLE_FILE, state: "pass" },
      { ...VITEST_RUN, state: "pass" },
    ]);
  });

  it("counts a file that failed to load as one failure of the whole file", () => {
    const results = extractResults(report([{ name: "server/b.test.ts", status: "failed", message: "SyntaxError", tests: [] }]), root, 1);
    expect(results).toEqual([{ file: "server/b.test.ts", test: WHOLE_FILE, state: "fail", message: "SyntaxError" }, { ...VITEST_RUN, state: "pass" }]);
  });

  it("keeps the first lines of a failure's first error, for the run's issue (#4037)", () => {
    const failed = report([{ name: "server/a.test.ts", status: "failed", tests: [[[], "breaks", "failed"]] }]);
    failed.testResults[0]!.assertionResults[0]!.failureMessages = ["AssertionError: expected 1 to be 2\n\n  at a.test.ts:3:5\n  at more\n  at even more"];
    expect(extractResults(failed, root, 1)[0]).toEqual({ file: "server/a.test.ts", test: "breaks", state: "fail", message: "AssertionError: expected 1 to be 2\n  at a.test.ts:3:5\n  at more" });
  });

  it("turns a non-zero vitest exit with no failing test into a failure, so an unhandled error is never green", () => {
    const results = extractResults(report([{ name: "server/c.test.ts", status: "passed", tests: [[[], "ok", "passed"]] }]), root, 1);
    expect(results.filter((result) => result.state === "fail")).toEqual([{ ...VITEST_RUN, state: "fail", message: "vitest exited with code 1" }]);
    expect(extractResults(report([{ name: "server/c.test.ts", status: "passed", tests: [[[], "ok", "passed"]] }]), root, 0).every((result) => result.state === "pass")).toBe(true);
  });
});

describe("classify and shrink", () => {
  const list = [entry("a.test.ts", "listed and still failing"), entry("a.test.ts", "listed and fixed"), entry("b.test.ts", "listed, not run")];
  const results = [
    { file: "a.test.ts", test: "listed and still failing", state: "fail" },
    { file: "a.test.ts", test: "listed and fixed", state: "pass" },
    { file: "a.test.ts", test: "new failure", state: "fail" },
    { file: "a.test.ts", test: "new failure", state: "fail" },
  ];

  it("is green only when every failure is in the list", () => {
    const verdict = classify(list, results);
    expect(verdict.newFailures).toEqual([{ file: "a.test.ts", test: "new failure" }]);
    expect(verdict.listedFailing.map(identityKey)).toEqual([identityKey(list[0]!)]);
    expect(verdict.fixed.map(identityKey)).toEqual([identityKey(list[1]!)]);
    expect(classify(list, results.slice(0, 2)).newFailures).toEqual([]);
  });

  it("drops a listed test that passed and keeps one that did not run", () => {
    const { fixed } = classify(list, results);
    expect(shrink({ $comment: "c", tests: list }, fixed).tests.map((test: { test: string }) => test.test)).toEqual(["listed and still failing", "listed, not run"]);
  });

  it("lets a test fail on one platform and pass on another without leaving the list", () => {
    const both = [{ file: "a.test.ts", test: "listed and fixed", state: "pass" }, { file: "a.test.ts", test: "listed and fixed", state: "fail" }];
    expect(classify(list, both).fixed).toEqual([]);
  });

  it("takes a failure on a runner its entry does not name as a new failure (#3569)", () => {
    const windowsOnly = [{ ...entry("a.test.ts", "fails on windows"), platforms: ["windows-latest"] }];
    const onWindows = classify(windowsOnly, [{ file: "a.test.ts", test: "fails on windows", state: "fail", os: "windows-latest" }]);
    expect(onWindows.newFailures).toEqual([]);
    expect(onWindows.listedFailing).toHaveLength(1);
    const onLinux = classify(windowsOnly, [
      { file: "a.test.ts", test: "fails on windows", state: "fail", os: "windows-latest" },
      { file: "a.test.ts", test: "fails on windows", state: "fail", os: "ubuntu-latest" },
    ]);
    expect(onLinux.newFailures).toEqual([{ file: "a.test.ts", test: "fails on windows" }]);
    // An entry from before #3569 names no runner: every platform.
    expect(entryPlatforms(entry("a.test.ts", "old"))).toEqual(EVERY_PLATFORM);
    expect(classify([entry("a.test.ts", "old")], [{ file: "a.test.ts", test: "old", state: "fail", os: "ubuntu-latest" }]).newFailures).toEqual([]);
  });

  it("drops the runners a listed test passed on, and the entry once none is left (#3569)", () => {
    const tests = [{ ...entry("a.test.ts", "two runners"), platforms: ["macos-latest", "windows-latest"] }, { ...entry("a.test.ts", "one runner"), platforms: ["windows-latest"] }];
    const run = [
      { file: "a.test.ts", test: "two runners", state: "pass" as const, os: "windows-latest" },
      { file: "a.test.ts", test: "two runners", state: "pass" as const, os: "ubuntu-latest" },
      { file: "a.test.ts", test: "one runner", state: "pass" as const, os: "windows-latest" },
    ];
    const { fixed } = classify(tests, run);
    expect(fixed.map((item: { test: string; passedOn: string[] }) => [item.test, item.passedOn])).toEqual([["two runners", ["windows-latest"]], ["one runner", ["windows-latest"]]]);
    expect(shrink({ $comment: "c", tests }, fixed).tests).toEqual([{ ...tests[0], platforms: ["macos-latest"] }]);
  });
});

describe("filesRunOn and jobsWithoutRunner (#3672)", () => {
  it("names the files that ran on every platform, a row without a runner counting for each", () => {
    const results = [
      { file: "a.test.ts", test: WHOLE_FILE, state: "pass" as const, os: "ubuntu-latest" },
      { file: "a.test.ts", test: WHOLE_FILE, state: "pass" as const, os: "macos-latest" },
      { file: "b.test.ts", test: WHOLE_FILE, state: "pass" as const, os: "ubuntu-latest" },
      { file: "c.test.ts", test: WHOLE_FILE, state: "pass" as const },
    ];
    expect([...filesRunOn(results, ["macos-latest", "ubuntu-latest"])].sort()).toEqual(["a.test.ts", "c.test.ts"]);
  });

  it("lists the vitest jobs with no step and no results, and only those", () => {
    const jobs = [
      { name: "vitest (macos-latest, shard 4/20)", conclusion: "cancelled", steps: [] },
      { name: "vitest (macos-latest, shard 3/20)", conclusion: "success", steps: RAN },
      { name: "vitest (windows-latest, shard 1/20)", conclusion: "cancelled", steps: RAN },
      { name: "vitest (macos-latest, shard 9/20)", conclusion: "skipped", steps: [] },
      { name: "vitest (macos-latest, shard 8/20)", conclusion: "cancelled", steps: [] },
      // listed steps that never started: the release gate's neverStarted rule
      { name: "vitest (macos-latest, shard 11/20)", conclusion: "failure", steps: [{ status: "queued", conclusion: null }] },
      { name: "Swift tests + iOS build", conclusion: "cancelled", steps: [] },
    ];
    expect(jobsWithoutRunner(jobs, ["macos-latest-3"])).toEqual([{ os: "macos-latest", shard: 4 }, { os: "macos-latest", shard: 8 }, { os: "macos-latest", shard: 11 }]);
    expect(jobsWithoutRunner(jobs, ["macos-latest-4", "macos-latest-8", "macos-latest-11"])).toEqual([]);
  });
});

describe("onlyShrinks", () => {
  const base = { $comment: "c", seeded: "run 1", tests: [entry("a.test.ts", "one"), entry("a.test.ts", "two")] };

  it("accepts a list that lost entries and refuses one that gained an entry", () => {
    expect(onlyShrinks(base, { ...base, tests: [base.tests[0]] })).toEqual([]);
    expect(onlyShrinks(base, { ...base, tests: [...base.tests, entry("b.test.ts", "added by hand")] })).toEqual([
      "b.test.ts > added by hand was added to scripts/testing/known-failures.json; the list can only shrink",
    ]);
  });

  it("allows the one first fill from a run, recognised by its seeded field", () => {
    const unseeded = { $comment: "c", tests: [] };
    expect(onlyShrinks(unseeded, base)).toEqual([]);
    expect(onlyShrinks(unseeded, { $comment: "c", tests: [entry("a.test.ts", "one")] })).toHaveLength(1);
    expect(onlyShrinks(base, { ...base, seeded: "run 2", tests: [...base.tests, entry("c.test.ts", "again")] })).toHaveLength(1);
  });

  it("refuses an entry that gained a runner, and accepts one that names fewer than before (#3569)", () => {
    const old = { $comment: "c", seeded: "run 1", tests: [entry("a.test.ts", "one")] };
    const narrowed = { ...old, tests: [{ ...entry("a.test.ts", "one"), platforms: ["windows-latest"] }] };
    expect(onlyShrinks(old, narrowed)).toEqual([]);
    expect(onlyShrinks(narrowed, { ...old, tests: [{ ...entry("a.test.ts", "one"), platforms: ["ubuntu-latest", "windows-latest"] }] })).toEqual([
      "a.test.ts > one gained ubuntu-latest in scripts/testing/known-failures.json; the list can only shrink",
    ]);
    expect(onlyShrinks(narrowed, old)).toHaveLength(1);
  });

  it("refuses a list file that was removed", () => {
    expect(onlyShrinks(base, null)).toEqual(["scripts/testing/known-failures.json was removed"]);
  });
});

describe("seedList", () => {
  it("lists every failure once, with the run that saw it", () => {
    const seeded = seedList({ $comment: "c", tests: [] }, [{ file: "a.test.ts", test: "x" }, { file: "a.test.ts", test: "x" }], { runUrl: "https://example.test/run/1", since: "2026-11-10" });
    expect(seeded.seeded).toBe("https://example.test/run/1");
    expect(seeded.tests).toEqual([{ file: "a.test.ts", test: "x", platforms: EVERY_PLATFORM, owner: "unassigned", reason: "Failing when the list was first filled by https://example.test/run/1.", since: "2026-11-10" }]);
  });

  it("records the runners each failure was seen on (#3569)", () => {
    const seeded = seedList({ $comment: "c", tests: [] }, [
      { file: "a.test.ts", test: "x", os: "windows-latest" },
      { file: "a.test.ts", test: "x", os: "macos-latest" },
      { file: "a.test.ts", test: "x", os: "windows-latest" },
    ], { runUrl: "u", since: "2026-11-13" });
    expect(seeded.tests.map((test: { platforms: string[] }) => test.platforms)).toEqual([["macos-latest", "windows-latest"]]);
  });
});

describe("updateSightings", () => {
  it("makes a new failure due for an issue the second time it is seen, and forgets it once it passes", () => {
    const failure = { file: "a.test.ts", test: "x" };
    const first = updateSightings(null, { newFailures: [failure], results: [{ ...failure, state: "fail" }], sha: "s1" });
    expect(first.due).toEqual([]);
    expect(first.sightings.lastSha).toBe("s1");
    const second = updateSightings(first.sightings, { newFailures: [failure], results: [{ ...failure, state: "fail" }], sha: "s2" });
    expect(second.due).toEqual([{ file: "a.test.ts", test: "x", count: 2, firstSha: "s1", lastSha: "s2", good: null, issue: null }]);
    const notRun = updateSightings(second.sightings, { newFailures: [], results: [], sha: "s3" });
    expect(notRun.sightings.tests[identityKey(failure)].count).toBe(2);
    const passed = updateSightings(notRun.sightings, { newFailures: [], results: [{ ...failure, state: "pass" }], sha: "s4", platforms: EVERY_PLATFORM });
    expect(passed.sightings.tests).toEqual({});
  });

  it("keeps a sighting through a Linux-only push that passes it; only a run on every platform forgets it", () => {
    const failure = { file: "a.test.ts", test: "windows only" };
    const fail = [{ ...failure, state: "fail" as const }];
    const pass = [{ ...failure, state: "pass" as const }];
    const nightly = updateSightings(null, { newFailures: [failure], results: fail, sha: "n1", platforms: EVERY_PLATFORM });
    expect(nightly.sightings.tests[identityKey(failure)].count).toBe(1);
    const push = updateSightings(nightly.sightings, { newFailures: [], results: pass, sha: "p1", platforms: ["ubuntu-latest"] });
    expect(push.sightings.tests[identityKey(failure)].count).toBe(1);
    const noPlatforms = updateSightings(push.sightings, { newFailures: [], results: pass, sha: "p2" });
    expect(noPlatforms.sightings.tests[identityKey(failure)].count).toBe(1);
    const nextNightly = updateSightings(noPlatforms.sightings, { newFailures: [failure], results: fail, sha: "n2", platforms: EVERY_PLATFORM });
    expect(nextNightly.due).toEqual([{ ...failure, count: 2, firstSha: "n1", lastSha: "n2", good: null, issue: null }]);
    const fixed = updateSightings(nightly.sightings, { newFailures: [], results: pass, sha: "n3", platforms: EVERY_PLATFORM });
    expect(fixed.sightings.tests).toEqual({});
  });

  it("does not count a second run on the same commit as a second sighting", () => {
    const failure = { file: "a.test.ts", test: "x" };
    const fail = [{ ...failure, state: "fail" as const }];
    const first = updateSightings(null, { newFailures: [failure], results: fail, sha: "s1", platforms: ["ubuntu-latest"] });
    const again = updateSightings(first.sightings, { newFailures: [failure], results: fail, sha: "s1", platforms: EVERY_PLATFORM });
    expect(again.sightings.tests[identityKey(failure)].count).toBe(1);
    expect(again.due).toEqual([]);
  });

  it("remembers the commit of the run before the first sighting as the last good one", () => {
    const before = updateSightings(null, { newFailures: [], results: [], sha: "good" });
    const failure = { file: "a.test.ts", test: "x" };
    const seen = updateSightings(before.sightings, { newFailures: [failure], results: [{ ...failure, state: "fail" }], sha: "bad" });
    expect(seen.sightings.tests[identityKey(failure)].good).toBe("good");
  });

  it("never makes a test due again once its issue is open", () => {
    const failure = { file: "a.test.ts", test: "x" };
    const prev = { lastSha: "s2", tests: { [identityKey(failure)]: { ...failure, count: 2, firstSha: "s1", lastSha: "s2", good: null, issue: 12 } } };
    expect(updateSightings(prev, { newFailures: [failure], results: [{ ...failure, state: "fail" }], sha: "s3" }).due).toEqual([]);
    expect(updateSightings(prev, { newFailures: [failure], results: [{ ...failure, state: "fail" }], sha: "s3", openIssues: new Set([12]) }).due).toEqual([]);
  });

  it("counts a test again once its issue is closed, and opens a new one when it is seen twice more (#3672)", () => {
    // Main's runs of 2026-11-11: the peer inbox test kept failing while its
    // sighting still named issue #3650, closed by its fix. A failure after
    // the fix would never have opened an issue again.
    const failure = { file: "a.test.ts", test: "x" };
    const fail = [{ ...failure, state: "fail" as const }];
    const prev = { lastSha: "s7", tests: { [identityKey(failure)]: { ...failure, count: 7, firstSha: "s1", lastSha: "s7", good: "s0", issue: 3650 } } };
    const after = updateSightings(prev, { newFailures: [failure], results: fail, sha: "s8", openIssues: new Set() });
    expect(after.due).toEqual([]);
    expect(after.sightings.tests[identityKey(failure)]).toEqual({ ...failure, count: 1, firstSha: "s8", lastSha: "s8", good: "s7", issue: null });
    const again = updateSightings(after.sightings, { newFailures: [failure], results: fail, sha: "s9", openIssues: new Set() });
    expect(again.due).toEqual([{ ...failure, count: 2, firstSha: "s8", lastSha: "s9", good: "s7", issue: null }]);
  });

  it("keeps a sighting whose file did not run on every platform of a nightly run (#3672)", () => {
    const failure = { file: "a.test.ts", test: "mac only" };
    const first = updateSightings(null, { newFailures: [failure], results: [{ ...failure, state: "fail", os: "macos-latest" }], sha: "n1", platforms: EVERY_PLATFORM });
    const pass = (os: string) => ({ ...failure, state: "pass" as const, os });
    const noMacRunner = updateSightings(first.sightings, { newFailures: [], results: [pass("ubuntu-latest"), pass("windows-latest")], sha: "n2", platforms: EVERY_PLATFORM });
    expect(noMacRunner.sightings.tests[identityKey(failure)].count).toBe(1);
    const everywhere = updateSightings(noMacRunner.sightings, { newFailures: [], results: EVERY_PLATFORM.map(pass), sha: "n3", platforms: EVERY_PLATFORM });
    expect(everywhere.sightings.tests).toEqual({});
  });
});

describe("openRegressionIssues", () => {
  const due = [{ file: "a.test.ts", test: "x", count: 2, firstSha: "s1", lastSha: "s2", good: "s0", issue: null }];

  function fakeGitHub(openIssues: { number: number; body: string }[]) {
    const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
    const fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
      const path = new URL(url).pathname + new URL(url).search;
      const method = init.method ?? "GET";
      calls.push({ method, path, body: init.body ? JSON.parse(init.body) : undefined });
      if (method === "GET") return new Response(JSON.stringify(openIssues), { status: 200 });
      if (method === "PATCH") return new Response("{}", { status: 200 });
      if (path.endsWith("/labels")) return new Response("{}", { status: 422 });
      return new Response(JSON.stringify({ number: 77 }), { status: 201 });
    };
    return { calls, fetch };
  }

  const renderer = { repo: "owner/repo", token: "t", sha: "abc123456", runUrl: "https://example.test/run/1" };
  const smokeReport = (status: string) => ({
    testResults: [{ name: join(process.cwd(), "settings.test.ts"), assertionResults: [{ title: "opens settings", status }] }],
  });

  it("ends with exit code 0 from the command line on a green smoke (the answer is a list, not a code)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "renderer-smoke-cli-"));
    writeFileSync(join(dir, "renderer.json"), JSON.stringify(smokeReport("passed")));
    const server = createServer((_request, response) => { response.end("[]"); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const env = { ...process.env, GITHUB_STEP_SUMMARY: "", GITHUB_REPOSITORY: "o/r", GH_TOKEN: "t", GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
      const ended = await new Promise<{ code: number | null; err: string }>((resolve) => {
        const child = execFile(process.execPath, [script, "renderer-smoke", "--report", join(dir, "renderer.json"), "--outcome", "success", "--sha", "s1", "--run-url", "https://example.test/run/1"],
          { env, encoding: "utf8", timeout: 20_000 }, (_error, _out, err) => resolve({ code: child.exitCode, err }));
      });
      expect(ended.err).not.toContain("ERR_INVALID_ARG_TYPE");
      expect(ended.code).toBe(0);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps the nightly browser checklist open across green push smokes and closes it on a green night", async () => {
    const red = fakeGitHub([]);
    await reportRendererSmoke(smokeReport("failed"), "failure", { ...renderer, nightly: true, fetch: red.fetch });
    const issue = red.calls.find(call => call.path.endsWith("/issues"))!.body!;
    expect(issue.labels).toEqual(["regression"]);
    expect(issue.title).toContain("nightly browser");
    const open = [{ number: 77, body: String(issue.body) }];
    const green = fakeGitHub(open);
    await reportRendererSmoke(smokeReport("passed"), "success", { ...renderer, fetch: green.fetch });
    expect(green.calls.slice(1)).toEqual([]);
    await reportRendererSmoke(smokeReport("passed"), "success", { ...renderer, nightly: true, fetch: green.fetch });
    expect(green.calls.at(-1)?.body).toMatchObject({ state: "closed" });
  });

  it("opens a renderer smoke checklist on the first red main run and updates it on another failure", async () => {
    const github = fakeGitHub([]);
    await reportRendererSmoke(smokeReport("failed"), "failure", { ...renderer, fetch: github.fetch });
    const create = github.calls.find((call) => call.path.endsWith("/issues"))!.body!;
    expect(create.title).toBe("Regression: renderer smoke failed on main at abc1234");
    expect(create.labels).toEqual(["regression"]);
    expect(create.body).toContain("Commit: abc123456");
    expect(create.body).toContain(renderer.runUrl);
    expect(create.body).toContain("- [ ] `opens settings`");
    const open = [{ number: 77, body: String(create.body) }];
    expect(planRegressionUpdates(open, { results: extractResults(smokeReport("passed"), process.cwd(), 0) })).toEqual([]);
    const retry = fakeGitHub(open);
    await reportRendererSmoke(null, "failure", { ...renderer, fetch: retry.fetch, sha: "def5678" });
    expect(retry.calls.slice(1)).toMatchObject([{ method: "PATCH", path: "/repos/owner/repo/issues/77" }]);
    expect(retry.calls[1]?.body?.body).toContain(VITEST_RUN.test);
  });

  it("ticks and closes only the renderer issue when smoke is green again on main", async () => {
    const red = fakeGitHub([]);
    await reportRendererSmoke(smokeReport("failed"), "failure", { ...renderer, fetch: red.fetch });
    const body = String(red.calls.find((call) => call.path.endsWith("/issues"))!.body!.body);
    const green = fakeGitHub([{ number: 77, body }, { number: 78, body: regressionMarker(VITEST_RUN) }]);
    await reportRendererSmoke(smokeReport("passed"), "success", { ...renderer, fetch: green.fetch, runUrl: "https://example.test/run/2" });
    expect(green.calls.slice(1)).toMatchObject([
      { method: "PATCH", path: "/repos/owner/repo/issues/77", body: { body: expect.stringContaining("- [x] `opens settings`") } },
      { method: "POST", path: "/repos/owner/repo/issues/77/comments", body: { body: expect.stringContaining("run/2") } },
      { method: "PATCH", path: "/repos/owner/repo/issues/77", body: { state: "closed" } },
    ]);
  });

  it("opens one issue per test with the label regression, naming the pull request the bisect found", async () => {
    const github = fakeGitHub([]);
    const opened = await openRegressionIssues(due, {
      repo: "owner/repo", token: "t", fetch: github.fetch, runUrl: "https://example.test/run/2", apiUrl: "https://api.example.test",
      bisect: () => ({ verdict: "found", sha: "abc1234", subject: "feat: change (#42)", pullRequest: 42, runs: 3 }),
    });
    expect(opened).toEqual([{ key: identityKey(due[0]!), issue: 77, created: true }]);
    const create = github.calls.find((call) => call.method === "POST" && call.path === "/repos/owner/repo/issues");
    expect(create?.body?.labels).toEqual(["regression"]);
    expect(create?.body?.title).toBe("Regression: a.test.ts > x (broken by #42)");
    expect(String(create?.body?.body)).toContain(regressionMarker(due[0]!));
    expect(String(create?.body?.body)).toContain("https://example.test/run/2");
  });

  it("bisects a file once for all of its due tests, however many broke in one merge", async () => {
    const github = fakeGitHub([]);
    const many = ["x", "y", "z"].map((test) => ({ ...due[0]!, test }));
    const files: string[] = [];
    const opened = await openRegressionIssues([...many, { ...due[0]!, file: "b.test.ts" }], {
      repo: "owner/repo", token: "t", fetch: github.fetch, runUrl: "u", apiUrl: "https://api.example.test",
      bisect: (entry: { file: string }) => {
        files.push(entry.file);
        return { verdict: "found", sha: "abc1234", subject: "feat: change (#42)", pullRequest: 42, runs: 3 };
      },
    });
    expect(files).toEqual(["a.test.ts", "b.test.ts"]);
    expect(opened).toHaveLength(4);
    const titles = github.calls.filter((call) => call.method === "POST" && call.path.endsWith("/issues")).map((call) => call.body?.title);
    expect(titles.slice(0, 3)).toEqual(["x", "y", "z"].map((test) => `Regression: a.test.ts > ${test} (broken by #42)`));
  });

  it("still opens every issue once the bisect budget is spent, without naming a pull request", async () => {
    const github = fakeGitHub([]);
    let clock = 0;
    const deadlines: number[] = [];
    const opened = await openRegressionIssues([due[0]!, { ...due[0]!, file: "b.test.ts" }], {
      repo: "owner/repo", token: "t", fetch: github.fetch, runUrl: "u", apiUrl: "https://api.example.test",
      budgetMs: 60_000, now: () => clock,
      bisect: (_entry: unknown, { deadline }: { deadline: number }) => {
        deadlines.push(deadline);
        clock += 61_000; // this bisect used the whole budget
        return { verdict: "out-of-time", runs: 2, detail: "the time ran out." };
      },
    });
    expect(deadlines).toEqual([60_000]);
    expect(opened.map((item) => item.created)).toEqual([true, true]);
    const bodies = github.calls.filter((call) => call.method === "POST" && call.path.endsWith("/issues")).map((call) => call.body!);
    expect(bodies.map((body) => body.title)).toEqual(["Regression: a.test.ts > x", "Regression: b.test.ts > x"]);
    expect(String(bodies[1]!.body)).toContain("Bisect could not name a merge (out-of-time)");
    expect(String(bodies[1]!.body)).toContain("node scripts/stability/bisect.mjs --file b.test.ts");
  });

  it("does not open a second issue for a test that already has one", async () => {
    const github = fakeGitHub([{ number: 5, body: `text ${regressionMarker(due[0]!)}` }]);
    const opened = await openRegressionIssues(due, { repo: "owner/repo", token: "t", fetch: github.fetch, runUrl: "u", apiUrl: "https://api.example.test", bisect: () => null });
    expect(opened).toEqual([{ key: identityKey(due[0]!), issue: 5, created: false }]);
    expect(github.calls.filter((call) => call.method === "POST" && call.path.endsWith("/issues"))).toEqual([]);
  });

  it("opens one issue for a run whose many tests failed together: commit, tests by file, first failing assertion (#4037)", async () => {
    const github = fakeGitHub([]);
    const fifty = Array.from({ length: 50 }, (_, i) => ({ ...due[0]!, file: `f${i % 3}.test.ts`, test: `t${i}`, firstSha: "aaaaaaa1", lastSha: "bbbbbbbbb2" }));
    const results = [
      { file: "f0.test.ts", test: "t0", state: "fail", message: "Error: server did not start", os: "ubuntu-latest" },
      { file: "f1.test.ts", test: "t1", state: "fail", message: "TypeError: x is undefined", os: "ubuntu-latest" },
    ];
    const bisected: string[] = [];
    const opened = await openRegressionIssues(fifty, {
      repo: "owner/repo", token: "t", fetch: github.fetch, runUrl: "https://example.test/run/9", apiUrl: "https://api.example.test", results,
      bisect: (entry: { file: string }) => {
        bisected.push(entry.file);
        return { verdict: "found", sha: "abc1234", subject: "feat: change (#42)", pullRequest: 42, runs: 3 };
      },
    });
    const creates = github.calls.filter((call) => call.method === "POST" && call.path === "/repos/owner/repo/issues");
    expect(creates).toHaveLength(1);
    expect(bisected).toEqual(["f0.test.ts"]);
    expect(opened).toHaveLength(50);
    expect(new Set(opened.map((item) => item.issue))).toEqual(new Set([77]));
    const { title, body, labels } = creates[0]!.body as { title: string; body: string; labels: string[] };
    expect(labels).toEqual(["regression"]);
    expect(title).toBe("Regression: 50 tests failing on main at bbbbbbb (broken by #42)");
    expect(title).not.toContain(" > ");
    expect(body).toContain("Commit: bbbbbbbbb2");
    expect(body).toContain("https://example.test/run/9");
    expect(body).toContain("### `f0.test.ts` (17)");
    expect(body).toContain("Error: server did not start");
    expect(body).toContain("TypeError: x is undefined");
    expect(body).toContain(RUN_MARKER);
    for (const entry of fifty) expect(body).toContain(`- [ ] \`${entry.test}\` ${regressionMarker(entry)}`);
  });

  it("keeps one issue per test up to a handful", async () => {
    const github = fakeGitHub([]);
    const few = Array.from({ length: GROUP_ABOVE }, (_, i) => ({ ...due[0]!, test: `t${i}` }));
    await openRegressionIssues(few, { repo: "owner/repo", token: "t", fetch: github.fetch, runUrl: "u", apiUrl: "https://api.example.test", bisect: () => null });
    const titles = github.calls.filter((call) => call.method === "POST" && call.path.endsWith("/issues")).map((call) => call.body?.title);
    expect(titles).toEqual(few.map((entry) => `Regression: a.test.ts > ${entry.test}`));
  });

  it("keeps a run's issue under GitHub's body limit and counts the tests it leaves out", async () => {
    const github = fakeGitHub([]);
    const many = Array.from({ length: 900 }, (_, i) => ({ ...due[0]!, file: `server/some/rather/long/path/to/a/folder/file${i}.test.ts`, test: `a describe block > a fairly long test name number ${i}` }));
    await openRegressionIssues(many, { repo: "owner/repo", token: "t", fetch: github.fetch, runUrl: "u", apiUrl: "https://api.example.test", bisect: () => null });
    const body = String(github.calls.find((call) => call.method === "POST" && call.path.endsWith("/issues"))?.body?.body);
    expect(body.length).toBeLessThan(65_536);
    expect(body).toMatch(/- `server\/some\/rather\/long\/path\/to\/a\/folder\/file\d+\.test\.ts`: 1 failing test not listed \(GitHub limits an issue's length\); see the run\./);
    expect(body).toMatch(/- \d+ more failing tests in other files, not listed; see the run\./);
    expect(body).toContain(RUN_MARKER);
  });
});

describe("updateRegressionIssues (#4037)", () => {
  const test = (n: number) => ({ file: `f${n % 2}.test.ts`, test: `t${n}` });
  function fakeGitHub() {
    const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
    const fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
      const method = init.method ?? "GET";
      calls.push({ method, path: new URL(url).pathname, body: init.body ? JSON.parse(init.body) : undefined });
      return new Response("{}", { status: method === "POST" ? 201 : 200 });
    };
    return { calls, fetch };
  }
  const options = (fetch: unknown, results: unknown[], platforms: string[], sightings?: unknown) =>
    ({ results, platforms, sightings, runUrl: "https://example.test/run/10", sha: "c0ffee", repo: "owner/repo", token: "t", fetch, apiUrl: "https://api.example.test" });
  const runIssueBody = (tests: { file: string; test: string }[]) =>
    ["intro", ...tests.map((entry) => `- [ ] \`${entry.test}\` ${regressionMarker(entry)}`), "", RUN_MARKER].join("\n");

  it("a red run with fifty failing tests opens one issue, and the next green run closes it", async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => test(i));
    // The red run: seen twice, so all fifty are due at once.
    let sightings = updateSightings(null, { newFailures: fifty, results: fifty.map((entry) => ({ ...entry, state: "fail", os: "ubuntu-latest" })), sha: "s1", platforms: ["ubuntu-latest"] }).sightings;
    const red = updateSightings(sightings, { newFailures: fifty, results: fifty.map((entry) => ({ ...entry, state: "fail", os: "ubuntu-latest" })), sha: "s2", platforms: ["ubuntu-latest"] });
    expect(red.due).toHaveLength(50);
    expect(red.due[0]!.failedOn).toEqual(["ubuntu-latest"]);
    const created: { title: string; body: string }[] = [];
    const opening = async (_url: string, init: { method?: string; body?: string } = {}) => {
      if (init.method === "POST" && init.body?.includes("title")) created.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ number: 300 }), { status: 201 });
    };
    const opened = await openRegressionIssues(red.due, { repo: "owner/repo", token: "t", fetch: opening, runUrl: "u", apiUrl: "https://api.example.test", bisect: () => null, open: [] });
    expect(created).toHaveLength(1);
    for (const { key, issue } of opened) red.sightings.tests[key].issue = issue;
    sightings = red.sightings;
    // The next run, on Linux like the red one, is green.
    const github = fakeGitHub();
    const green = fifty.flatMap((entry) => [{ ...entry, state: "pass", os: "ubuntu-latest" }]);
    const updates = await updateRegressionIssues([{ number: 300, body: created[0]!.body }], options(github.fetch, green, ["ubuntu-latest"], sightings));
    expect(updates).toEqual([{ issue: 300, ticked: 50, closed: true }]);
    const patch = github.calls.find((call) => call.method === "PATCH" && call.body?.body);
    expect(String(patch?.body?.body)).not.toContain("- [ ]");
    expect(github.calls.find((call) => call.method === "POST")?.body?.body).toContain("https://example.test/run/10");
    expect(github.calls.at(-1)).toEqual({ method: "PATCH", path: "/repos/owner/repo/issues/300", body: { state: "closed", state_reason: "completed" } });
  });

  it("ticks the tests that pass, unticks one that fails again, and leaves the issue open while one still fails", async () => {
    const tests = [test(1), test(2), test(3)];
    const body = runIssueBody(tests).replace(`- [ ] \`t3\``, `- [x] \`t3\``);
    const github = fakeGitHub();
    const results = [{ ...tests[0]!, state: "pass" }, { ...tests[2]!, state: "fail" }];
    const updates = await updateRegressionIssues([{ number: 8, body }], options(github.fetch, results, EVERY_PLATFORM));
    expect(updates).toEqual([{ issue: 8, ticked: 1, closed: false }]);
    const next = String(github.calls[0]!.body?.body);
    expect(next).toContain("- [x] `t1`");
    expect(next).toContain("- [ ] `t2`"); // did not run: as it was
    expect(next).toContain("- [ ] `t3`");
    expect(github.calls.some((call) => call.body?.state === "closed")).toBe(false);
  });

  it("closes an issue for one test that passes, with the run as evidence", async () => {
    const github = fakeGitHub();
    const updates = await updateRegressionIssues([{ number: 5, body: `text ${regressionMarker(test(1))}` }], options(github.fetch, [{ ...test(1), state: "pass" }], EVERY_PLATFORM));
    expect(updates).toEqual([{ issue: 5, ticked: 1, closed: true }]);
    expect(github.calls.map((call) => `${call.method} ${call.path}`)).toEqual(["POST /repos/owner/repo/issues/5/comments", "PATCH /repos/owner/repo/issues/5"]);
  });

  it("does not close for a Linux push when the test failed on Windows, nor when it did not run or still fails anywhere", async () => {
    const github = fakeGitHub();
    const issue = { number: 6, body: regressionMarker(test(1)) };
    const sightings = { tests: { [identityKey(test(1))]: { failedOn: ["windows-latest"] } } };
    expect(await updateRegressionIssues([issue], options(github.fetch, [{ ...test(1), state: "pass", os: "ubuntu-latest" }], ["ubuntu-latest"], sightings))).toEqual([]);
    // Unknown runners: only a run on every platform closes it.
    expect(await updateRegressionIssues([issue], options(github.fetch, [{ ...test(1), state: "pass", os: "ubuntu-latest" }], ["ubuntu-latest"]))).toEqual([]);
    expect(await updateRegressionIssues([issue], options(github.fetch, [], EVERY_PLATFORM))).toEqual([]);
    expect(await updateRegressionIssues([issue], options(github.fetch, [{ ...test(1), state: "pass", os: "ubuntu-latest" }, { ...test(1), state: "fail", os: "windows-latest" }], EVERY_PLATFORM))).toEqual([]);
    expect(github.calls).toEqual([]);
    // The Windows run passes it: closed.
    expect(await updateRegressionIssues([issue], options(github.fetch, [{ ...test(1), state: "pass", os: "windows-latest" }], ["windows-latest"], sightings))).toEqual([{ issue: 6, ticked: 1, closed: true }]);
  });

  it("closes a run's issue from the tests tied to it, listed in its body or not (#4052)", async () => {
    // One cause fails 270 tests of one big file and 6 of a small one: the big
    // file's block does not fit under GitHub's body limit.
    const big = Array.from({ length: 270 }, (_, i) => ({ file: "server/index.test.ts", test: `a describe block of the server > a rather long test name that says what it checks, number ${i}` }));
    const small = Array.from({ length: 6 }, (_, i) => ({ file: "server/small.test.ts", test: `s${i}` }));
    const all = [...big, ...small];
    const failAll = all.map((entry) => ({ ...entry, state: "fail", os: "ubuntu-latest" }));
    let sightings = updateSightings(null, { newFailures: all, results: failAll, sha: "s1", platforms: ["ubuntu-latest"] }).sightings;
    const red = updateSightings(sightings, { newFailures: all, results: failAll, sha: "s2", platforms: ["ubuntu-latest"] });
    const created: { body: string }[] = [];
    const opening = async (_url: string, init: { method?: string; body?: string } = {}) => {
      if (init.method === "POST" && init.body?.includes("title")) created.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ number: 300 }), { status: 201 });
    };
    for (const { key, issue } of await openRegressionIssues(red.due, { repo: "owner/repo", token: "t", fetch: opening, runUrl: "u", apiUrl: "https://api.example.test", bisect: () => null, open: [] })) red.sightings.tests[key].issue = issue;
    sightings = red.sightings;
    const body = created[0]!.body;
    expect(body.length).toBeLessThan(65_536);
    // The six listed tests pass, the 270 left out still fail: it stays open.
    const github = fakeGitHub();
    const halfGreen = [...small.map((entry) => ({ ...entry, state: "pass", os: "ubuntu-latest" })), ...big.map((entry) => ({ ...entry, state: "fail", os: "ubuntu-latest" }))];
    const half = await updateRegressionIssues([{ number: 300, body }], options(github.fetch, halfGreen, ["ubuntu-latest"], sightings));
    expect(half.map((update) => update.closed)).toEqual([false]);
    expect(github.calls.some((call) => call.body?.state === "closed")).toBe(false);
    // Every test passes: closed.
    const green = all.map((entry) => ({ ...entry, state: "pass", os: "ubuntu-latest" }));
    expect((await updateRegressionIssues([{ number: 300, body }], options(github.fetch, green, ["ubuntu-latest"], sightings)))[0]!.closed).toBe(true);
    // The left-out block still says, truthfully, what it holds.
    expect(body).toContain("- `server/index.test.ts`: 270 failing tests not listed (GitHub limits an issue's length); see the run.");
  });

  it("closes the issue of the '(vitest run)' failure once a job exits cleanly (#4052)", async () => {
    const clean = extractResults(report([{ name: "server/c.test.ts", status: "passed", tests: [[[], "ok", "passed"]] }]), root, 0).map((result) => ({ ...result, os: "ubuntu-latest" }));
    expect(clean).toContainEqual({ ...VITEST_RUN, state: "pass", os: "ubuntu-latest" });
    const sightings = { tests: { [identityKey(VITEST_RUN)]: { ...VITEST_RUN, failedOn: ["ubuntu-latest"], issue: 11 } } };
    const github = fakeGitHub();
    expect(await updateRegressionIssues([{ number: 11, body: regressionMarker(VITEST_RUN) }], options(github.fetch, clean, ["ubuntu-latest"], sightings))).toEqual([{ issue: 11, ticked: 1, closed: true }]);
  });

  it("closes the issue of a test that runs on one platform only, once a run on every platform passes it (#4052)", async () => {
    const windowsOnly = test(1);
    const sightingsBefore = { lastSha: "s2", tests: { [identityKey(windowsOnly)]: { ...windowsOnly, count: 2, firstSha: "s1", lastSha: "s2", good: null, issue: 12 } } };
    // The nightly: the file runs on every platform, the test only on Windows.
    const results = [
      ...EVERY_PLATFORM.map((os) => ({ file: windowsOnly.file, test: WHOLE_FILE, state: "pass", os })),
      { ...windowsOnly, state: "pass", os: "windows-latest" },
    ];
    // As open-issues does: the sightings of this run, then the issues.
    const { sightings } = updateSightings(sightingsBefore, { newFailures: [], results, sha: "n1", platforms: EVERY_PLATFORM });
    const github = fakeGitHub();
    expect(await updateRegressionIssues([{ number: 12, body: regressionMarker(windowsOnly) }], options(github.fetch, results, EVERY_PLATFORM, sightings))).toEqual([{ issue: 12, ticked: 1, closed: true }]);
  });

  it("leaves the Swift package tests' issue alone on a run without its Swift step", async () => {
    const github = fakeGitHub();
    expect(await updateRegressionIssues([{ number: 9, body: regressionMarker(SWIFT_IDENTITY) }], options(github.fetch, [{ ...test(1), state: "pass" }], EVERY_PLATFORM))).toEqual([]);
  });

  it("closes the Swift package tests' issue on a run whose Swift step passed, and keeps it on a red one (#4102)", async () => {
    const issue = { number: 9, body: regressionMarker(SWIFT_IDENTITY) };
    const github = fakeGitHub();
    expect(await updateRegressionIssues([issue], { ...options(github.fetch, [], ["ubuntu-latest"]), swift: "pass" })).toEqual([{ issue: 9, ticked: 1, closed: true }]);
    expect(planRegressionUpdates([issue], { results: [], platforms: ["ubuntu-latest"], sightings: null, swift: "fail" })[0]).toMatchObject({ close: false, reason: "fail" });
    expect(planRegressionUpdates([issue], { results: [], platforms: ["ubuntu-latest"], sightings: null, swift: "not-run" })[0]).toMatchObject({ close: false, reason: "not-green" });
  });

  it("closes an issue whose test no longer exists, with the commit that removed it, and never one whose test ran (#4102)", () => {
    const removed = test(1);
    const ran = test(2);
    const gone = new Map([[regressionMarker(removed), "abc123"], [regressionMarker(ran), "def456"]]);
    const results = [{ ...ran, state: "fail", os: "ubuntu-latest" }];
    const plans = planRegressionUpdates([{ number: 1, body: regressionMarker(removed) }, { number: 2, body: regressionMarker(ran) }], { results, platforms: ["ubuntu-latest"], sightings: null, gone });
    expect(plans[0]).toMatchObject({ close: true, gone: [{ test: identityKey(removed), commit: "abc123" }] });
    expect(plans[1]).toMatchObject({ close: false, reason: "fail" });
    expect(closingEvidence({ runUrl: "u", sha: "s", gone: plans[0]!.gone!, tests: 1 })).toContain(`\`${identityKey(removed)}\`: removed or renamed in commit abc123`);
    expect(closingEvidence({ runUrl: "u", sha: "s", gone: [], tests: 1 })).toBe(greenEvidence({ runUrl: "u", sha: "s" }));
  });
});

describe("recoverFailedOn (#4102)", () => {
  const key = (test: string) => identityKey({ file: "a.test.ts", test });
  const legacy = (test: string, firstSha: string, lastSha = firstSha, issue = 1) => ({ file: "a.test.ts", test, count: 2, firstSha, lastSha, issue });

  it("gives a sighting recorded without its runners the runners of the runs that saw it", () => {
    const sightings = { lastSha: "z", tests: {
      [key("linux push")]: legacy("linux push", "p1", "p2"),
      [key("nightly")]: legacy("nightly", "n1"),
      [key("kept")]: { ...legacy("kept", "p1"), failedOn: ["windows-latest"] },
      [key("no run")]: legacy("no run", "x1"),
    } };
    const runs: Record<string, { platforms: string[]; failing: Map<string, string[]> | null }[]> = {
      p1: [{ platforms: ["ubuntu-latest"], failing: null }],
      p2: [{ platforms: ["ubuntu-latest"], failing: null }],
      n1: [{ platforms: EVERY_PLATFORM, failing: new Map([[key("nightly"), ["windows-latest"]]]) }],
      x1: [{ platforms: EVERY_PLATFORM, failing: null }],
    };
    const recovered = recoverFailedOn(sightings, (sha: string) => runs[sha] ?? []);
    expect(recovered.tests[key("linux push")].failedOn).toEqual(["ubuntu-latest"]);
    expect(recovered.tests[key("nightly")].failedOn).toEqual(["windows-latest"]);
    expect(recovered.tests[key("kept")].failedOn).toEqual(["windows-latest"]);
    expect(recovered.tests[key("no run")].failedOn).toBeUndefined();
  });

  it("then closes its issue from a run on every platform whose macOS shards were cancelled", () => {
    const sightings = { tests: { [key("seen on a push")]: legacy("seen on a push", "p1") } };
    // macOS sent no result for this file: its shard was cancelled.
    const results = [
      ...["ubuntu-latest", "windows-latest"].map((os) => ({ file: "a.test.ts", test: "seen on a push", state: "pass", os })),
      { file: "other.test.ts", test: "x", state: "pass", os: "macos-latest" },
    ];
    const issue = { number: 1, body: regressionMarker({ file: "a.test.ts", test: "seen on a push" }) };
    expect(planRegressionUpdates([issue], { results, platforms: EVERY_PLATFORM, sightings })[0]).toMatchObject({ close: false, reason: "not-green" });
    const recovered = recoverFailedOn(sightings, () => [{ platforms: ["ubuntu-latest"], failing: null }]);
    expect(planRegressionUpdates([issue], { results, platforms: EVERY_PLATFORM, sightings: recovered })[0]).toMatchObject({ close: true });
  });
});

describe("the Swift package tests on main (#3678)", () => {
  const fixture = (name: string) => readFileSync(new URL(`./fixtures/swift-test/${name}.txt`, import.meta.url), "utf8");
  const step = (name: string, conclusion: string | null) => ({ name, status: "completed", conclusion });
  const job = (name: string, conclusion: string, steps: unknown[]) => ({ name, conclusion, steps });

  it("reads the Swift step of the job after a merge and of the nightly's ios job", () => {
    const ranRed = [step("Set up job", "success"), step("Swift package tests", "failure"), step("Upload the Swift test log", "success")];
    expect(swiftOutcome([job("Swift package tests", "failure", ranRed)])).toEqual({ state: "fail", job: "Swift package tests" });
    expect(swiftOutcome([job("Swift tests + iOS build", "failure", ranRed)])).toEqual({ state: "fail", job: "Swift tests + iOS build" });
    // the nightly's simulator build failed after green Swift tests: not a Swift failure
    const swiftGreen = [step("Set up job", "success"), step("Swift package tests", "success"), step("Build the simulator app", "failure")];
    expect(swiftOutcome([job("Swift tests + iOS build", "failure", swiftGreen)])).toEqual({ state: "pass", job: "Swift tests + iOS build" });
    // a timeout cancels the step: a failure
    expect(swiftOutcome([job("Swift package tests", "failure", [step("Set up job", "success"), step("Swift package tests", "cancelled")])])!.state).toBe("fail");
  });

  it("tells a runner that never came, a job stopped before the tests and a run without Swift from a failure", () => {
    expect(swiftOutcome([job("Swift package tests", "failure", [])])).toEqual({ state: "no-runner", job: "Swift package tests" });
    expect(swiftOutcome([job("Swift package tests", "failure", [step("Set up job", "success"), step("Run actions/checkout", "failure"), step("Swift package tests", "skipped")])])!.state).toBe("not-run");
    expect(swiftOutcome([job("Swift package tests", "skipped", []), job("Swift tests + iOS build", "skipped", [])])).toBeNull();
    expect(swiftOutcome([job("vitest (ubuntu-latest, shard 1/20)", "failure", RAN)])).toBeNull();
    expect(swiftOutcome(undefined)).toBeNull();
  });

  it("names the failing test cases of a recorded swift test log, with the assertion, paths cut to the repository", () => {
    expect(failingSwiftTests(fixture("test-failure"))).toEqual({
      tests: ["CompanionCoreTests.AccountAvatarTests.testAnOrganizationSessionNamesThePersonsVersionedAvatar"],
      errors: ["ios/Tests/CompanionCoreTests/AccountAvatarTests.swift:70: error: -[CompanionCoreTests.AccountAvatarTests testAnOrganizationSessionNamesThePersonsVersionedAvatar] : XCTAssertEqual failed: (\"Alex Martin\") is not equal to (\"Not The Name\")"],
    });
  });

  it("names no test and keeps the compiler's errors when the package did not build", () => {
    const { tests, errors } = failingSwiftTests(fixture("build-failure"));
    expect(tests).toEqual([]);
    expect(errors).toContain("ios/Tests/CompanionCoreTests/AccountAvatarTests.swift:70:27: error: cannot convert value of type 'String' to specified type 'Int'");
    expect(errors).toContain("error: Build failed");
    expect(errors.join("\n")).not.toContain(String.fromCharCode(27));
  });

  it("reads swift-testing's failures too", () => {
    const log = "✔ Test passes() passed after 0.001 seconds.\n✘ Test decodesTheTurn() recorded an issue at DecodingTests.swift:3:5: Expectation failed\n✘ Test decodesTheTurn() failed after 0.002 seconds with 1 issue.\n";
    expect(failingSwiftTests(log).tests).toEqual(["decodesTheTurn()"]);
  });

  function fakeGitHub(openIssues: { number: number; body: string }[]) {
    const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
    const fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
      const path = new URL(url).pathname + new URL(url).search;
      const method = init.method ?? "GET";
      calls.push({ method, path, body: init.body ? JSON.parse(init.body) : undefined });
      if (method === "GET") return new Response(JSON.stringify(openIssues), { status: 200 });
      if (path.endsWith("/labels")) return new Response("{}", { status: 422 });
      return new Response(JSON.stringify({ number: 88 }), { status: 201 });
    };
    return { calls, fetch };
  }
  const failure = { job: "Swift package tests", tests: ["CompanionCoreTests.AccountAvatarTests.testX"], errors: ["ios/Tests/A.swift:1: error: boom"] };

  it("opens one regression issue at the first failure, naming the commit, the job, the tests and the run", async () => {
    const github = fakeGitHub([]);
    const result = await openSwiftRegressionIssue(failure, { repo: "o/r", token: "t", fetch: github.fetch, runUrl: "https://example.test/run/3", sha: "abc123", apiUrl: "https://api.example.test" });
    expect(result).toEqual({ issue: 88, created: true });
    const create = github.calls.find((call) => call.method === "POST" && call.path === "/repos/o/r/issues")!;
    expect(create.body?.labels).toEqual(["regression"]);
    expect(create.body?.title).toBe("Regression: Swift package tests (swift test --package-path ios)");
    const body = String(create.body?.body);
    for (const text of ["abc123", "\"Swift package tests\"", "`CompanionCoreTests.AccountAvatarTests.testX`", "ios/Tests/A.swift:1: error: boom", "https://example.test/run/3", "first failure on main", regressionMarker(SWIFT_IDENTITY)]) {
      expect(body).toContain(text);
    }
  });

  it("comments on the open issue instead of opening a second one", async () => {
    const github = fakeGitHub([{ number: 12, body: `old ${regressionMarker(SWIFT_IDENTITY)}` }]);
    const result = await openSwiftRegressionIssue({ ...failure, tests: [], errors: [] }, { repo: "o/r", token: "t", fetch: github.fetch, runUrl: "u", sha: "def456", apiUrl: "https://api.example.test" });
    expect(result).toEqual({ issue: 12, created: false });
    expect(github.calls.filter((call) => call.method === "POST" && call.path === "/repos/o/r/issues")).toEqual([]);
    const comment = github.calls.find((call) => call.path === "/repos/o/r/issues/12/comments")!;
    expect(String(comment.body?.body)).toContain("def456");
    expect(String(comment.body?.body)).toContain("the package did not build");
  });

  /** open-issues against a local GitHub; the command runs asynchronously so it can answer. */
  async function openIssuesCli(jobs: unknown[], log: string | null) {
    const dir = tempDir();
    writeFileSync(join(dir, "results.json"), "[]");
    writeFileSync(join(dir, "new.json"), "[]");
    writeFileSync(join(dir, "jobs.jsonl"), jobs.map((item) => JSON.stringify(item)).join("\n"));
    if (log !== null) writeFileSync(join(dir, "swift-test.txt"), log);
    const posts: { path: string; body: Record<string, unknown> }[] = [];
    const server = createServer((request, response) => {
      let text = "";
      request.on("data", (chunk) => { text += chunk; });
      request.on("end", () => {
        if (request.method === "GET") { response.end("[]"); return; }
        posts.push({ path: request.url!, body: JSON.parse(text || "{}") });
        response.statusCode = 201;
        response.end(JSON.stringify({ number: 99 }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const env = { ...process.env, GITHUB_STEP_SUMMARY: "", GITHUB_REPOSITORY: "o/r", GH_TOKEN: "t", GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
      const stdout = await new Promise<string>((resolve, reject) => {
        execFile(process.execPath, [script, "open-issues", "--results", join(dir, "results.json"), "--new-failures", join(dir, "new.json"), "--sha", "s9",
          "--run-url", "https://example.test/run/9", "--out", join(dir, "sightings.json"), "--jobs", join(dir, "jobs.jsonl"), "--swift-log", join(dir, "swift-test.txt")],
        { env, encoding: "utf8", timeout: 20_000 }, (error, out, err) => (error ? reject(new Error(`${error.message}\n${err}`)) : resolve(out)));
      });
      return { stdout, posts };
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  it("opens the issue from the command line with the tests of the uploaded log", async () => {
    const red = [{ name: "Swift package tests", conclusion: "failure", steps: [step("Set up job", "success"), step("Swift package tests", "failure")] }];
    const { stdout, posts } = await openIssuesCli(red, fixture("test-failure"));
    expect(stdout).toContain("Opened #99 for the red Swift package tests.");
    const issue = posts.find((post) => post.path === "/repos/o/r/issues")!;
    expect(String(issue.body.body)).toContain("CompanionCoreTests.AccountAvatarTests.testAnOrganizationSessionNamesThePersonsVersionedAvatar");
    expect(String(issue.body.body)).toContain("s9");
    expect(String(issue.body.body)).toContain("https://example.test/run/9");
  });

  it("opens nothing for a Swift job that got no runner, or that passed", async () => {
    for (const jobs of [[{ name: "Swift package tests", conclusion: "failure", steps: [] }], [{ name: "Swift package tests", conclusion: "success", steps: [step("Swift package tests", "success")] }]]) {
      const { stdout, posts } = await openIssuesCli(jobs, null);
      expect(posts.filter((post) => post.path.endsWith("/issues") || post.path.endsWith("/comments"))).toEqual([]);
      if (jobs[0]!.conclusion === "failure") expect(stdout).toContain("got no runner");
    }
  });
});

describe("the command line", () => {
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "", ...env }, timeout: 20_000 });

  function shardResults(dir: string, name: string, results: unknown[]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.json`), JSON.stringify({ results }));
  }

  it("fails a run with an unlisted failure, names it, and writes the shrunk list", () => {
    const dir = tempDir();
    const list = join(dir, "list.json");
    writeFileSync(list, JSON.stringify({ $comment: "c", seeded: "s", tests: [entry("a.test.ts", "listed"), entry("a.test.ts", "fixed")] }));
    for (const os of EVERY_PLATFORM) {
      shardResults(join(dir, "results"), `${os}-1`, [
        { file: "a.test.ts", test: "listed", state: "fail" },
        { file: "a.test.ts", test: "fixed", state: "pass" },
        { file: "a.test.ts", test: "planted", state: "fail" },
      ]);
    }
    const out = join(dir, "out");
    const result = run(["report", "--results", join(dir, "results"), "--expect", "3", "--list", list, "--platforms", JSON.stringify(EVERY_PLATFORM), "--out", out]);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stdout).toContain("::error file=a.test.ts,title=Failure not in the known-failures list::planted");
    expect(JSON.parse(readFileSync(join(out, "known-failures.json"), "utf8")).tests.map((test: { test: string }) => test.test)).toEqual(["listed"]);
    expect(JSON.parse(readFileSync(join(out, "new-failures.json"), "utf8"))).toEqual([{ file: "a.test.ts", test: "planted" }]);
  });

  it("keeps a listed test that passed in a run on Linux only for the runners that run did not reach", () => {
    const dir = tempDir();
    const list = join(dir, "list.json");
    const tests = [entry("a.test.ts", "fails on windows only"), entry("a.test.ts", "still failing")];
    writeFileSync(list, JSON.stringify({ $comment: "c", seeded: "s", tests }));
    shardResults(join(dir, "results"), "ubuntu-latest-1", [
      { file: "a.test.ts", test: "fails on windows only", state: "pass" },
      { file: "a.test.ts", test: "still failing", state: "fail" },
    ]);
    const out = join(dir, "out");
    const result = run(["report", "--results", join(dir, "results"), "--expect", "1", "--list", list, "--platforms", '["ubuntu-latest"]', "--out", out]);
    expect(result.status, result.stderr).toBe(0);
    const after = JSON.parse(readFileSync(join(out, "known-failures.json"), "utf8")).tests;
    expect(after.map((test: { test: string }) => test.test)).toEqual(["fails on windows only", "still failing"]);
    expect(after[0].platforms).toEqual(["macos-latest", "windows-latest"]);
    expect(result.stdout).not.toContain("Known failure passed");
    expect(result.stdout).toContain("1 listed test(s) passed on some of their runners");
    expect(result.stdout).toContain("passed on ubuntu-latest, still listed for macos-latest, windows-latest");
    // The nightly run on every platform then sees it fail on Windows: still listed, still green.
    shardResults(join(dir, "results"), "windows-latest-1", [{ file: "a.test.ts", test: "fails on windows only", state: "fail" }]);
    const nightly = run(["report", "--results", join(dir, "results"), "--expect", "2", "--list", join(out, "known-failures.json"), "--platforms", JSON.stringify(EVERY_PLATFORM), "--out", join(dir, "nightly")]);
    expect(nightly.status, nightly.stdout).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "nightly", "new-failures.json"), "utf8"))).toEqual([]);
  });

  it("turns red when a test listed for one runner fails on another (#3569)", () => {
    const dir = tempDir();
    const list = join(dir, "list.json");
    writeFileSync(list, JSON.stringify({ $comment: "c", seeded: "s", tests: [{ ...entry("a.test.ts", "windows only"), platforms: ["windows-latest"] }] }));
    shardResults(join(dir, "results"), "windows-latest-1", [{ file: "a.test.ts", test: "windows only", state: "fail" }]);
    expect(run(["report", "--results", join(dir, "results"), "--expect", "1", "--list", list, "--out", join(dir, "o1")]).status).toBe(0);
    shardResults(join(dir, "results"), "ubuntu-latest-1", [{ file: "a.test.ts", test: "windows only", state: "fail" }]);
    const red = run(["report", "--results", join(dir, "results"), "--expect", "2", "--list", list, "--out", join(dir, "o2")]);
    expect(red.status).toBe(1);
    expect(red.stdout).toContain("| `a.test.ts` > windows only | ubuntu-latest |");
    expect(JSON.parse(readFileSync(join(dir, "o2", "new-failures.json"), "utf8"))).toEqual([{ file: "a.test.ts", test: "windows only" }]);
  });

  it("knows a run on every platform, the one that may forget a sighting", () => {
    expect(coversEveryPlatform(["ubuntu-latest"])).toBe(false);
    expect(coversEveryPlatform(["ubuntu-latest", "windows-latest"])).toBe(false);
    expect(coversEveryPlatform(undefined)).toBe(false);
    expect(coversEveryPlatform(["windows-latest", "ubuntu-latest", "macos-latest"])).toBe(true);
  });

  it("fails strict CI even when the only failure is listed and keeps the regression feed separate", () => {
    const dir = tempDir();
    const list = join(dir, "list.json");
    writeFileSync(list, JSON.stringify({ tests: [entry("a.test.ts", "listed")] }));
    const results = join(dir, "results");
    const out = join(dir, "out");
    const args = ["report", "--strict", "--results", results, "--expect", "1", "--list", list, "--out", out];
    shardResults(results, "linux-1", [{ file: "a.test.ts", test: "listed", state: "fail" }]);
    const failed = run(args);
    expect(failed.status).toBe(1);
    expect(failed.stdout).toContain("title=Listed failure::listed");
    expect(JSON.parse(readFileSync(join(out, "new-failures.json"), "utf8"))).toEqual([]);
    expect(run([...args, "--seed"]).status).toBe(1);
    shardResults(results, "linux-1", [{ file: "a.test.ts", test: "listed", state: "pass" }]);
    expect(run(args).status).toBe(0);
  });

  it("is green when every failure is listed, and red when a shard sent no results", () => {
    const dir = tempDir();
    const list = join(dir, "list.json");
    writeFileSync(list, JSON.stringify({ $comment: "c", seeded: "s", tests: [entry("a.test.ts", "listed")] }));
    shardResults(join(dir, "results"), "linux-1", [{ file: "a.test.ts", test: "listed", state: "fail" }]);
    expect(run(["report", "--results", join(dir, "results"), "--expect", "1", "--list", list, "--out", join(dir, "o1")]).status).toBe(0);
    const missing = run(["report", "--results", join(dir, "results"), "--expect", "2", "--list", list, "--out", join(dir, "o2")]);
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain("1 of 2 test jobs sent results");
  });

  it("tells a test job that got no runner from a crash, and keeps the listed tests it did not run (#3672)", () => {
    // The nightly run of 2026-11-11: six macOS shards never got a runner. Its
    // check called that a crash, and listed tests of those shards that passed
    // on Linux and Windows left the list without running on macOS.
    const dir = tempDir();
    const list = join(dir, "list.json");
    writeFileSync(list, JSON.stringify({ $comment: "c", seeded: "s", tests: [entry("one.test.ts", "passes everywhere"), entry("two.test.ts", "passes where it ran")] }));
    for (const os of EVERY_PLATFORM) shardResults(join(dir, "results"), `${os}-1`, [{ file: "one.test.ts", test: "passes everywhere", state: "pass" }, { file: "one.test.ts", test: WHOLE_FILE, state: "pass" }]);
    for (const os of ["ubuntu-latest", "windows-latest"]) shardResults(join(dir, "results"), `${os}-2`, [{ file: "two.test.ts", test: "passes where it ran", state: "pass" }]);
    const jobs = join(dir, "jobs.jsonl");
    writeFileSync(jobs, [
      { name: "vitest (macos-latest, shard 1/2)", conclusion: "success", steps: RAN },
      { name: "vitest (macos-latest, shard 2/2)", conclusion: "cancelled", steps: [] },
      { name: "vitest (ubuntu-latest, shard 2/2)", conclusion: "success", steps: RAN },
      { name: "known failures", conclusion: null, steps: RAN },
    ].map((job) => JSON.stringify(job)).join("\n"));
    const args = ["report", "--results", join(dir, "results"), "--expect", "6", "--list", list, "--platforms", JSON.stringify(EVERY_PLATFORM)];
    const nightly = run([...args, "--jobs", jobs, "--out", join(dir, "out")]);
    expect(nightly.status, nightly.stdout).toBe(0);
    expect(nightly.stdout).toContain("5 of 6 test jobs sent results.");
    expect(nightly.stdout).toContain("1 test job(s) of macos-latest got no runner (shard 2): GitHub never gave them a machine, so their tests did not run on macos-latest. This is not a test failure");
    expect(nightly.stdout).not.toContain("crashed");
    // The runner that got no machine stays on the entry; the others leave it (#3569).
    expect(nightly.stdout).toContain("passed on ubuntu-latest, windows-latest, still listed for macos-latest");
    expect(JSON.parse(readFileSync(join(dir, "out", "known-failures.json"), "utf8")).tests).toEqual([{ ...entry("two.test.ts", "passes where it ran"), platforms: ["macos-latest"] }]);
    // Without the run's job list, a missing job still reads as a crash: red.
    const crash = run([...args, "--out", join(dir, "crash")]);
    expect(crash.status).toBe(1);
    expect(crash.stdout).toContain("1 test job(s) crashed or timed out before writing their results, so this run is red.");
    // A job that ran and sent nothing is a crash even with the job list.
    writeFileSync(jobs, JSON.stringify({ name: "vitest (macos-latest, shard 2/2)", conclusion: "failure", steps: RAN }));
    expect(run([...args, "--jobs", jobs, "--out", join(dir, "ran")]).status).toBe(1);
  });

  it("fills the list from a run in seed mode and stays green", () => {
    const dir = tempDir();
    const list = join(dir, "list.json");
    writeFileSync(list, JSON.stringify({ $comment: "c", tests: [] }));
    shardResults(join(dir, "results"), "linux-1", [{ file: "a.test.ts", test: "red today", state: "fail" }]);
    const result = run(["report", "--results", join(dir, "results"), "--expect", "1", "--list", list, "--out", join(dir, "out"), "--seed", "--run-url", "https://example.test/run/9"]);
    expect(result.status, result.stderr).toBe(0);
    const seeded = JSON.parse(readFileSync(join(dir, "out", "known-failures.json"), "utf8"));
    expect(seeded.seeded).toBe("https://example.test/run/9");
    expect(seeded.tests.map((test: { test: string }) => test.test)).toEqual(["red today"]);
    expect(seeded.tests[0].platforms).toEqual(["linux"]);
  });

  it("extracts a shard's results from a vitest JSON report", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "report.json"), JSON.stringify(report([{ name: "server/a.test.ts", status: "failed", tests: [[["d"], "t", "failed"]] }])));
    const result = run(["extract", "--report", join(dir, "report.json"), "--root", root, "--exit", "1", "--out", join(dir, "shard.json")]);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "shard.json"), "utf8")).results).toContainEqual({ file: "server/a.test.ts", test: "d > t", state: "fail" });
  });

  it("still writes this run's sightings when the open issues cannot be listed (#3672)", () => {
    const dir = tempDir();
    const failure = { file: "a.test.ts", test: "red", os: "ubuntu" };
    writeFileSync(join(dir, "results.json"), JSON.stringify([{ ...failure, state: "fail" }]));
    writeFileSync(join(dir, "new.json"), JSON.stringify([failure]));
    const out = join(dir, "sightings.json");
    const result = run(
      ["open-issues", "--results", join(dir, "results.json"), "--new-failures", join(dir, "new.json"), "--sha", "s1", "--out", out],
      { GITHUB_REPOSITORY: "o/r", GH_TOKEN: "t", GITHUB_API_URL: "http://127.0.0.1:1" },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Open regression issues not listed");
    expect(Object.keys(JSON.parse(readFileSync(out, "utf8")).tests)).toEqual([identityKey(failure)]);
  });

  /** A fake GitHub API on a real socket: `drop(method, path, count)` says
   * whether to close the socket of that request without answering (as GitHub
   * did on run 43620631735, #4315); `count` is how many such requests came
   * before it. Answers like GitHub otherwise. */
  async function socketGitHub(open: { number: number; body: string }[], drop: (method: string, path: string, count: number) => boolean) {
    const seen = new Map<string, number>();
    const answered: { method: string; path: string; body: Record<string, unknown> }[] = [];
    const server = createServer((request, response) => {
      let text = "";
      request.on("data", (chunk) => { text += chunk; });
      request.on("end", () => {
        const key = `${request.method} ${request.url}`;
        const count = seen.get(key) ?? 0;
        seen.set(key, count + 1);
        if (drop(request.method!, request.url!, count)) { request.socket.destroy(); return; }
        answered.push({ method: request.method!, path: request.url!, body: JSON.parse(text || "{}") });
        if (request.method === "GET") { response.end(JSON.stringify(open)); return; }
        response.statusCode = request.method === "PATCH" ? 200 : 201;
        response.end(JSON.stringify({ number: 99 }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { server, answered, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  }

  /** open-issues as ci.yml runs it, for one failure of this run that the
   * previous run on main saw too (so it is due), against `api`. */
  async function openIssuesStep(api: string, { failing }: { failing: boolean }) {
    const dir = tempDir();
    // A file in parentheses is never bisected, so no git work runs here.
    const failure = { file: "(vitest run)", test: "exited non-zero with no failing test", os: "ubuntu-latest" };
    writeFileSync(join(dir, "results.json"), JSON.stringify([{ ...failure, state: failing ? "fail" : "pass" }]));
    writeFileSync(join(dir, "new.json"), JSON.stringify(failing ? [failure] : []));
    const key = identityKey(failure);
    writeFileSync(join(dir, "previous.json"), JSON.stringify({ lastSha: "s1", tests: { [key]: { file: failure.file, test: failure.test, count: 1, firstSha: "s1", lastSha: "s1", good: null, issue: null, failedOn: ["ubuntu-latest"] } } }));
    const summary = join(dir, "summary.md");
    writeFileSync(summary, "");
    const out = join(dir, "sightings.json");
    const env = { ...process.env, GITHUB_STEP_SUMMARY: summary, GITHUB_REPOSITORY: "o/r", GH_TOKEN: "t", GITHUB_API_URL: api };
    const args = [script, "open-issues", "--results", join(dir, "results.json"), "--new-failures", join(dir, "new.json"), "--sightings", join(dir, "previous.json"),
      "--sha", "s2", "--run-url", "https://example.test/run/2", "--platforms", '["ubuntu-latest"]', "--out", out];
    const { code, stdout } = await new Promise<{ code: number; stdout: string }>((resolve) => {
      execFile(process.execPath, args, { env, encoding: "utf8", timeout: 30_000 }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code ?? 1) : 0, stdout: `${stdout}${stderr}` }));
    });
    return { code, stdout, summary: readFileSync(summary, "utf8"), sightings: JSON.parse(readFileSync(out, "utf8")), key };
  }

  it("sends a GitHub call again when the API closes the socket once, and opens the issue (#4315)", async () => {
    const api = await socketGitHub([], (method, path, count) => method === "POST" && path === "/repos/o/r/issues" && count === 0);
    try {
      const { code, stdout, summary, sightings, key } = await openIssuesStep(api.url, { failing: true });
      expect(stdout).toContain(`Opened: #99 ${key}`);
      expect(stdout).not.toContain("fetch failed");
      expect(summary).not.toContain("WARNING");
      expect(api.answered.filter((call) => call.method === "POST" && call.path === "/repos/o/r/issues")).toHaveLength(1);
      expect(sightings.tests[key].issue).toBe(99);
      // A new failure seen twice still fails the step.
      expect(code, stdout).toBe(1);
    } finally {
      await new Promise((resolve) => api.server.close(resolve));
    }
  }, 30_000);

  it("reports a GitHub call that keeps failing as a warning in the summary, red only for the failing test (#4315)", async () => {
    const api = await socketGitHub([], (method) => method === "POST");
    try {
      const red = await openIssuesStep(api.url, { failing: true });
      expect(red.stdout).toContain("::warning title=Regression issues::");
      expect(red.summary).toContain("Regression issues: The regression issue of 1 failure(s) seen twice could not be opened; the next run on main opens it");
      expect(red.summary).toContain("other side closed");
      // Kept without an issue, so the next run opens it.
      expect(red.sightings.tests[red.key]).toMatchObject({ count: 2, issue: null });
      expect(red.code, red.stdout).toBe(1);
    } finally {
      await new Promise((resolve) => api.server.close(resolve));
    }
    // No test failed: the same broken API gives a warning and a green step.
    const passing = { file: "(vitest run)", test: "exited non-zero with no failing test" };
    const issue = { number: 7, body: regressionMarker(passing) };
    const down = await socketGitHub([issue], (method) => method !== "GET");
    try {
      const green = await openIssuesStep(down.url, { failing: false });
      expect(green.summary).toContain("Regression issues: The issues of tests that pass again were not all updated");
      expect(green.code, green.stdout).toBe(0);
    } finally {
      await new Promise((resolve) => down.server.close(resolve));
    }
  }, 60_000);

  it("tries a GitHub call three times in all, on a network error or a 5xx answer, and no more", async () => {
    let calls = 0;
    const flaky = async () => {
      calls += 1;
      if (calls === 1) throw new TypeError("fetch failed", { cause: new Error("other side closed") });
      if (calls === 2) return new Response("{}", { status: 502 });
      return new Response(JSON.stringify({ number: 5 }), { status: 201 });
    };
    expect(await github(flaky, "https://api.example.test", "t", "POST", "/repos/o/r/issues", { title: "x" }, { retryMs: 0 })).toEqual({ status: 201, json: { number: 5 } });
    expect(calls).toBe(3);
    calls = 0;
    const down = async () => { calls += 1; throw new TypeError("fetch failed"); };
    await expect(github(down, "https://api.example.test", "t", "GET", "/x", undefined, { retryMs: 0 })).rejects.toThrow("fetch failed");
    expect(calls).toBe(3);
    // A 4xx is GitHub's answer, not a hiccup: sent once.
    calls = 0;
    const refused = async () => { calls += 1; return new Response("{}", { status: 422 }); };
    expect((await github(refused, "https://api.example.test", "t", "POST", "/x", {}, { retryMs: 0 })).status).toBe(422);
    expect(calls).toBe(1);
  });

  it("checks against a git revision that the list only shrank", () => {
    const repo = tempDir();
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
    git("init", "-q");
    git("config", "user.email", "ci@example.test");
    git("config", "user.name", "ci");
    mkdirSync(join(repo, "scripts", "testing"), { recursive: true });
    const file = join(repo, "scripts", "testing", "known-failures.json");
    writeFileSync(file, JSON.stringify({ $comment: "c", seeded: "s", tests: [entry("a.test.ts", "one")] }));
    git("add", ".");
    git("commit", "-qm", "base");
    writeFileSync(file, JSON.stringify({ $comment: "c", seeded: "s", tests: [entry("a.test.ts", "one"), entry("a.test.ts", "two")] }));
    const grown = spawnSync(process.execPath, [script, "check-shrink", "--base", "HEAD"], { cwd: repo, encoding: "utf8" });
    expect(grown.status).toBe(1);
    expect(grown.stdout).toContain("a.test.ts > two was added");
    writeFileSync(file, JSON.stringify({ $comment: "c", seeded: "s", tests: [] }));
    expect(spawnSync(process.execPath, [script, "check-shrink", "--base", "HEAD"], { cwd: repo, encoding: "utf8" }).status).toBe(0);
  });
});


describe("maskPrivateDetails (#5911)", () => {
  const env = { FORBIDDEN_TERMS: "Widgetco\nwidget", LEAK_GUARD_TERMS: "myhost-01\nre:-p\\s*2222\\b" };
  const leaky = [
    "at /Users/alice/x on myhost-01 for Widgetco",
    "host 192.168.1.50/24 and 10.9.8.7",
    "box.my-net.ts.net and my-net.ts.net",
    "Reported by Ann (ann.lee@corp-mail.ca)",
    "C:\\Users\\carol\\x and /home/bob/y",
    "ssh -p 2222 and fd7a:115c:a1e0::1234:abcd",
    "for widgetco",
    "test 10.9.8.7 <!-- known-failures: a.test.ts > refuses 10.1.2.3 --> <!-- known-failures-run -->",
    "at file:///Users/alice/x/run.mjs:12:9 and file:///home/bob/x",
    "http://localhost:5173/@fs/Users/alice/x and clang -I/Users/alice/inc",
    "/System/Volumes/Data/Users/alice/x and /mnt/c/Users/carol/x",
    "c:\\users\\carol\\x and C:\\\\Users\\\\carol\\\\x and /Users/Élise/x",
    "Réjean.t@corp.ca and é10.1.2.3",
    "C:\\Users\\Marie Tremblay\\AppData\\x.log and C:/Users/Marie Tremblay/x and c:/users/carol/x",
    "\\\\srv\\Users\\carol\\x and \\Users\\carol\\x and C:\\\\\\Users\\\\\\carol",
    "http://localhost:5173/@fs/home/bob/x and gcc -I/home/bob/inc and /var/home/bob/x",
    "%2FUsers%2Falice%2Fx and \\/Users\\/alice\\/x and /Users/alice\u00a0done",
    "jérôme.côté@corp.ca",
    "C:\\Users\\Marie Tremblay>npm test and PS C:\\Users\\Marie Tremblay> npm test",
    '"C:\\Users\\Marie Tremblay" and (C:\\Users\\Marie Tremblay) and C:\\Users\\Marie Tremblay: denied',
    "cd C:\\Users\\Marie Tremblay",
    'docker run -v "C:\\Users\\Marie Tremblay:/data" img and - C:/Users/Marie Tremblay:/home/app',
    "C:\\Users\\carol c:/users/dave/x and copy C:\\Users\\carol D:/users/dave/f.txt",
    "at 10.1.2.3widget",
  ];
  const clean = [
    "ranges 100.64.0.0/10, 10.0.0.0/8, /home/runner/work, /api/users/123, /Users/Shared/x",
    "noreply@anthropic.com, no-reply@corp.ca, git@github.com:o/r.git, AppIcon@2x.png, pkg@1.0.0-rc.next",
    "a.example.ts.net and someone@example.com",
    "C:\\Users\\RUNNER~1\\Temp and /Users/[name]/x",
  ];

  it("masks private details and keeps generic text", () => {
    const out = leaky.map((t) => maskPrivateDetails(t, env));
    for (const secret of ["alice", "myhost-01", "Widgetco", "192.168.1.50", "10.9.8.7", "my-net", "ann.lee", "carol", "bob", "2222", "1234:abcd", "Élise", "jean.t@", "Tremblay", "côté", "dave"]) {
      expect(out.join("\n")).not.toContain(secret);
    }
    expect(out[6]).toBe("for [redacted]");
    expect(out[7]).toContain("<!-- known-failures: a.test.ts > refuses 10.1.2.3 -->");
    for (const text of clean) expect(maskPrivateDetails(text, env)).toBe(text);
  });

  it("changes nothing when it masks its own result again", () => {
    const inside = { LEAK_GUARD_TERMS: "home\nact\nre:ess" };
    const once = maskPrivateDetails("on home and act at /home/bob, 10.1.2.3, ann@corp.ca", inside);
    expect(once).toBe("on [redacted] and [redacted] at [home], [address], [email]");
    expect(maskPrivateDetails(once, inside)).toBe(once);
    expect(maskPrivateDetails("at 10.1.2.3widget", env)).toBe("at [address][redacted]");
  });

  it("stays fast on long runs", () => {
    for (const text of ["\\".repeat(65536), "%2F".repeat(21845), "<!-- known-failures: ".repeat(3120)]) {
      const start = performance.now();
      maskPrivateDetails(text, env);
      expect(performance.now() - start).toBeLessThan(2000);
    }
  });

  it("matches scripts/ci/leak-guard.py on the same cases (parity)", () => {
    const python = execFileSync("python3", [fileURLToPath(new URL("../ci/leak-guard.py", import.meta.url)), "--mask"], {
      input: JSON.stringify([...leaky, ...clean]),
      // Windows Python otherwise decodes the pipe as the ANSI code page, so
      // accented letters in the fixture no longer match the same patterns.
      env: { ...process.env, ...env, PYTHONUTF8: "1" },
      encoding: "utf8",
    });
    const fromPython = JSON.parse(python.trim().split("\n").pop() ?? "[]");
    expect([...leaky, ...clean].map((t) => maskPrivateDetails(t, env))).toEqual(fromPython);
  });

  it("masks every title and body sent to an issue, markers kept", async () => {
    const sent: { url: string; body: unknown }[] = [];
    const fake = async (url: string, init: { body?: string }) => {
      sent.push({ url, body: init.body ? JSON.parse(init.body) : null });
      return new Response("{}", { status: 201 });
    };
    const old = process.env.LEAK_GUARD_TERMS;
    process.env.LEAK_GUARD_TERMS = "myhost-01";
    try {
      await github(fake as typeof fetch, "https://api.test", "t", "POST", "/repos/o/r/issues", {
        title: "Regression on myhost-01",
        body: "error at /Users/alice/x\n<!-- known-failures: a.test.ts > b -->",
        labels: ["regression"],
      });
      await github(fake as typeof fetch, "https://api.test", "t", "POST", "/repos/o/r/labels", { name: "10.9.8.7" });
    } finally {
      if (old === undefined) delete process.env.LEAK_GUARD_TERMS;
      else process.env.LEAK_GUARD_TERMS = old;
    }
    expect(sent[0].body).toEqual({ title: "Regression on [redacted]", body: "error at [home]/x\n<!-- known-failures: a.test.ts > b -->", labels: ["regression"] });
    expect(sent[1].body).toEqual({ name: "10.9.8.7" });
  });
});
