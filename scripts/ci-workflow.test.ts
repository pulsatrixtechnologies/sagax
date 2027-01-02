import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { browserSlice } from "./testing/nightly-browser.mjs";

const workflow = parse(readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"));
const requiredRuntimeJobs = ["vitest", "vitest-macos", "known-failures", "behavior-evals", "packaged-server", "windows-cua", "electron-smokes", "voice-acceptance"];

function runGate(needs: Record<string, unknown>) {
  // Execute the actual gate, not a duplicate of its success/failure logic.
  const command = workflow.jobs.gate.steps[0].run as string;
  const script = command.match(/node --input-type=module -e '([\s\S]+)'/);
  expect(script).not.toBeNull();
  const check = spawnSync(process.execPath, ["--input-type=module", "-e", script![1]], {
    env: { ...process.env, NEEDS: JSON.stringify(needs) },
    encoding: "utf8",
    timeout: 5_000,
  });
  expect(check.error).toBeUndefined();
  return check;
}

function gateNeeds(runtime: string) {
  return {
    static: { result: "success", outputs: { runtime } },
    ...Object.fromEntries(requiredRuntimeJobs.map((job) => [job, { result: runtime === "true" ? "success" : "skipped" }])),
  };
}

describe("nightly browser coverage", () => {
  it("builds and plays every remaining browser file once on Linux, even if another slice fails", () => {
    const job = workflow.jobs["nightly-browser"];
    expect(job.needs).toBe("static");
    expect(job.if).toBe("needs.static.outputs.runtime == 'true' && github.event_name == 'schedule' && github.ref == 'refs/heads/main'");
    expect(job["runs-on"]).toBe("ubuntu-latest");
    expect(job.strategy["fail-fast"]).toBe(false);
    const slices: number[] = job.strategy.matrix.slice;
    expect(slices.length).toBeGreaterThan(1);
    const steps = job.steps as { run?: string; env?: Record<string, string> }[];
    const play = steps.find(step => step.env?.SAGAX_UI_E2E === "1")!;
    expect(steps.slice(0, steps.indexOf(play)).some(step => step.run === "pnpm exec vite build")).toBe(true);
    expect(play.run).toContain("xvfb-run");
    expect(play.run).toContain("--maxWorkers=1");
    const smoke = workflow.jobs["ui-smoke"].steps.find((step: { id?: string }) => step.id === "renderer").run;
    expect(play.run).toContain('node scripts/testing/nightly-browser.mjs "$SLICE"');
    const files = ["a-ui.e2e.test.ts", "b.browser-check.ts", ...smoke.split(/\s+/).filter((file: string) => file.endsWith(".test.ts"))];
    const covered = slices.flatMap(slice => browserSlice(workflow, files, slice));
    expect(covered.sort()).toEqual(["a-ui.e2e.test.ts", "b.browser-check.ts"]);
    const report = workflow.jobs["nightly-browser-report"];
    expect(report.permissions).toEqual({ contents: "read", issues: "write" });
    expect(report.needs).toBe("nightly-browser");
    expect(report.if).toContain("!cancelled()");
    expect(JSON.stringify(report)).toContain("renderer-smoke --nightly");
    // a slice past its time limit is cancelled, never a reason to stay silent
    expect(JSON.stringify(report)).toContain("needs.nightly-browser.result == 'success' && 'success' || 'failure'");
    expect(JSON.stringify([job, report])).not.toContain("secrets.");
  });
});

describe("CI concurrency", () => {
  it("runs every test after each merge to main and nightly, never on a PR or the merge queue (Owner 2026-11-09, #3482)", () => {
    expect(Object.keys(workflow.on).sort()).toEqual(["push", "schedule", "workflow_dispatch"]);
    // A push to main only: no tag, so a release tag starts nothing here.
    expect(workflow.on.push).toEqual({ branches: ["main"] });
    expect(workflow.on.schedule).toEqual([{ cron: "17 7 * * *" }]);
    expect(workflow.on.workflow_dispatch.inputs.fill_known_failures).toMatchObject({ type: "boolean", default: false, required: false });
    expect(workflow.on).not.toHaveProperty("pull_request");
    expect(workflow.on).not.toHaveProperty("merge_group");
    expect(workflow.concurrency["cancel-in-progress"]).toBe("${{ github.event_name == 'pull_request' }}");
  });

  it("keeps main to one running and one waiting run, apart from PR and merge-queue groups", () => {
    // One group for every main push: GitHub keeps the running run and only
    // the newest waiting one, so a burst of merges cannot pile up full runs.
    expect(workflow.concurrency.group).toBe(
      "ci-${{ github.event_name == 'merge_group' && github.event.merge_group.head_ref || github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number) || github.event_name == 'schedule' && 'nightly' || github.ref }}",
    );
  });

  it("keeps the nightly run out of main's lane, where its macOS shards held every merge for hours", () => {
    const [before, after] = workflow.concurrency.group.split("github.event_name == 'schedule' && 'nightly'");
    expect(before).toContain("'pull_request'");
    expect(after).toBe(" || github.ref }}");
  });

  it("stops a closed PR's run by joining ci.yml's PR group", () => {
    const stop = parse(readFileSync(new URL("../.github/workflows/ci-stop-closed.yml", import.meta.url), "utf8"));
    expect(stop.on).toEqual({ pull_request: { types: ["closed"] } });
    expect(stop.concurrency).toEqual({ group: "ci-pr-${{ github.event.pull_request.number }}", "cancel-in-progress": true });
    // For pull_request events ci.yml's group expression reduces to pr-<number>.
    expect(workflow.concurrency.group).toContain("github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number)");
  });

  it("never lets a merged PR's stop run join main's group", () => {
    // A merged PR's closed event reports the base branch as github.ref, so any
    // ref-named group here cancelled main's CI on every merge (Oct 3 2026).
    const stop = parse(readFileSync(new URL("../.github/workflows/ci-stop-closed.yml", import.meta.url), "utf8"));
    expect(stop.concurrency.group).not.toContain("github.ref");
    expect(stop.concurrency.group).toContain("github.event.pull_request.number");
    expect(stop.permissions).toEqual({});
  });

  it("allows cancelled summary jobs to stop without skipping failure reporting", () => {
    expect(workflow.jobs.gate.if).toBe("${{ !cancelled() }}");
    expect(workflow.jobs.gate.needs).toEqual(["static", ...requiredRuntimeJobs]);
  });

  it("schedules one read-only final gate over the selected platform matrix", () => {
    expect(workflow.jobs.gate.name).toBe("CI");
    expect(workflow.jobs.gate.strategy).toBeUndefined();
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.vitest.strategy.matrix).toEqual({
      os: "${{ fromJSON(needs.static.outputs.vitest_os) }}", shard: Array.from({ length: 24 }, (_, i) => i + 1),
      exclude: [{ os: "macos-latest" }],
    });
    expect(workflow.jobs.vitest["timeout-minutes"]).toBe("${{ matrix.os == 'ubuntu-latest' && 30 || (matrix.os == 'windows-latest' && 75 || 45) }}");
    // Ubuntu 26.04 (today's ubuntu-latest) lets bubblewrap box the Cloud e2e fixtures; the Linux shards keep 24.04.
    expect(workflow.jobs.vitest["runs-on"]).toBe("${{ matrix.os == 'ubuntu-latest' && 'ubuntu-24.04' || matrix.os }}");
  });

  it("writes the same shard count in the matrix, the --shard flag, the job name and the expected result count (#3521)", () => {
    // A count changed in one place only would run some files twice or never,
    // or turn every run red for missing results.
    const count = workflow.jobs.vitest.strategy.matrix.shard.length;
    expect(workflow.jobs.vitest.strategy.matrix.shard).toEqual(Array.from({ length: count }, (_, i) => i + 1));
    expect(workflow.jobs.vitest.name).toBe(`vitest (\${{ matrix.os }}, shard \${{ matrix.shard }}/${count})`);
    const run = workflow.jobs.vitest.steps.find((step: { name?: string }) => step.name === "Run tests").run as string;
    expect(run).toContain(`--shard=\${{ matrix.shard }}/${count} `);
    const verdict = workflow.jobs["known-failures"].steps.find((step: { name?: string }) => step.name === "Every failure is a known failure").run as string;
    expect(verdict).toContain(`JSON.parse(process.env.VITEST_OS).length * ${count})`);
  });

  it("runs the macOS shards a few at a time, with the same shards and steps as the other platforms (#3672)", () => {
    // Twenty macOS shards (the count of the time) asked for at once against five hosted macOS
    // runners: GitHub dropped six of them unstarted after an hour.
    const mac = workflow.jobs["vitest-macos"];
    expect(mac.strategy).toEqual({ "fail-fast": false, "max-parallel": 3, matrix: { os: ["macos-latest"], shard: workflow.jobs.vitest.strategy.matrix.shard } });
    expect(mac.steps).toEqual(workflow.jobs.vitest.steps);
    expect(mac.name).toBe(workflow.jobs.vitest.name);
    expect(mac["runs-on"]).toBe("${{ matrix.os }}");
    expect(mac["timeout-minutes"]).toBe(45);
    expect(mac.needs).toBe("static");
    expect(mac.if).toBe("${{ !cancelled() && needs.static.outputs.runtime == 'true' && contains(needs.static.outputs.vitest_os, 'macos-latest') }}");
    // The other macOS jobs of a run on every platform keep a runner each
    // within the five. The Swift package job runs on a push only (#3678),
    // where no other macOS job runs.
    const others = Object.entries(workflow.jobs as Record<string, { "runs-on"?: string }>)
      .filter(([name, job]) => job["runs-on"] === "macos-latest" && name !== "swift-package");
    expect(mac.strategy["max-parallel"] + others.length).toBeLessThanOrEqual(5);
    expect(workflow.jobs["swift-package"].if).toContain("needs.static.outputs.swift == 'true'");
  });

  it("retries the package smoke's tool install and bounds it, in every Linux package job (#3672)", () => {
    const script = readFileSync(new URL("./ci/install-linux-smoke-tools.sh", import.meta.url), "utf8");
    expect(script).toContain("Acquire::Retries=3");
    expect(script).toContain("for attempt in 1 2 3; do");
    expect(script).toMatch(/timeout \d+ sudo apt-get "\$\{apt\[@\]\}" update/);
    expect(script).toMatch(/timeout \d+ sudo apt-get "\$\{apt\[@\]\}" install -y/);
    // A release or a manual package build fetches the same packages: one
    // failed fetch must not end those jobs either.
    let jobs = 0;
    for (const name of ["ci.yml", "package-linux.yml", "release.yml"]) {
      const flow = parse(readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8"));
      for (const [id, job] of Object.entries(flow.jobs as Record<string, { "timeout-minutes"?: number; steps?: { name?: string; run?: string; "timeout-minutes"?: number }[] }>)) {
        for (const step of job.steps ?? []) {
          if (!/\bapt-get\b[\s\S]*\bxdotool\b/.test(step.run ?? "") && step.name !== "Install package validation and native smoke tools") continue;
          jobs += 1;
          expect(step.run, `${name} ${id}`).toBe("bash scripts/ci/install-linux-smoke-tools.sh");
          expect(step["timeout-minutes"], `${name} ${id}`).toBeLessThan(job["timeout-minutes"] ?? 360);
        }
      }
    }
    expect(jobs).toBe(3);
  });

  it("keeps each PR to one macOS job unless native code changed", () => {
    const macosJobs = Object.entries(workflow.jobs as Record<string, { "runs-on": string; strategy?: { matrix?: { os?: unknown } } }>)
      .filter(([, job]) => job["runs-on"] === "macos-latest" || JSON.stringify(job.strategy?.matrix?.os ?? "").includes("macos"))
      .map(([name]) => name);
    // Sagax keeps its native apps: the iOS build runs only when ios/ changed.
    expect(macosJobs.sort()).toEqual(["electron-smokes", "ios", "swift-package", "vitest-macos"]);
    const smokes = workflow.jobs["electron-smokes"].steps.map((step: { run?: string }) => step.run);
    expect(smokes).toContain("pnpm test:packaged-server");
  });

  it("checks delegated approval modes on the receipt's work thread, not the selected sibling", () => {
    const smoke = readFileSync(new URL("./smoke-approval-modes.cjs", import.meta.url), "utf8");
    const delegated = smoke.slice(smoke.indexOf("const peerTarget ="), smoke.indexOf("const customCalls ="));
    expect(delegated).toContain("const peerWorkThreadId = peerResponse.body.receipts[0].threadId;");
    expect(delegated).toContain("assert.notEqual(peerWorkThreadId, peerThread.threadId);");
    expect(delegated).toContain("task.threadId === peerWorkThreadId)?.busy === false");
    expect(delegated).toContain("/tasks/${peerWorkThreadId}`");
    expect(delegated).toContain("assert.equal(askPeerResponse.body.receipts[0].threadId, peerWorkThreadId);");
    expect(delegated).toContain("/api/threads/${peerWorkThreadId}/messages");
    expect(delegated).toContain("/api/threads/${peerWorkThreadId}/respond");
    expect(delegated).toContain("const customThreadId = customResponse.body.receipts[0].threadId;");
    expect(delegated).toContain("/api/threads/${customThreadId}/messages");
    expect(delegated).toContain("/api/threads/${customThreadId}/respond");
    expect(delegated).not.toContain("pendingCard((await api(\"/api/bots\"))");
    expect(delegated).not.toContain("/tasks/${peerThread.threadId}`");
  });

  it("makes a release wait for its commit's CI gate before any draft", () => {
    const release = parse(readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"));
    expect(release.jobs.assemble.needs).toContain("ci");
    expect(release.jobs.assemble.needs).toContain("voice-acceptance");
    expect(release.jobs["voice-acceptance"].needs).toBe("prepare");
    expect(release.jobs["voice-acceptance"].uses).toBe("./.github/workflows/voice-release-acceptance.yml");
    expect(release.jobs["voice-acceptance"].with.ref).toBe("${{ needs.prepare.outputs.sha }}");
    expect(release.jobs["voice-acceptance"].secrets).toBe("inherit");
    expect(release.jobs["voice-acceptance"].if).toBe("needs.prepare.outputs.should_release == 'true'");
    const voice = parse(readFileSync(new URL("../.github/workflows/voice-release-acceptance.yml", import.meta.url), "utf8"));
    expect(voice.on).toHaveProperty("workflow_call");
    expect(voice.on).toHaveProperty("workflow_dispatch");
    // No schedule: CI runs once, on the release candidate.
    expect(voice.on).not.toHaveProperty("schedule");
    const accept = voice.jobs.accept;
    expect(accept.steps.some((step: { run?: string }) => step.run === "pnpm voice:acceptance:real -- --enforce --out \"$RUNNER_TEMP/voice-acceptance\"")).toBe(true);
    expect(accept.steps.some((step: { env?: Record<string, string> }) =>
      step.env?.SAGAX_XAI_VOICE_KEY === "${{ secrets.SAGAX_XAI_VOICE_KEY }}"
      && step.env?.XAI_API_KEY === "${{ secrets.SAGAX_XAI_VOICE_KEY }}",
    )).toBe(true);
    expect(accept.steps.some((step: { if?: string; uses?: string }) => step.if === "always()" && step.uses?.startsWith("actions/upload-artifact@"))).toBe(true);
    expect(JSON.stringify(accept)).toContain("espeak-ng");
    expect(JSON.stringify(voice)).not.toContain("ship_without_ci");
    expect(release.jobs.ci.needs).toBe("prepare");
    expect(release.jobs.ci.permissions).toEqual({ actions: "write", contents: "write" });
    const wait = release.jobs.ci.steps.find((step: { run?: string }) => step.run === "node scripts/release-ci.mjs");
    expect(wait.if).toBe("${{ !inputs.ship_without_ci }}");
    expect(wait.env).toMatchObject({ SHA: "${{ needs.prepare.outputs.sha }}", VERSION: "${{ needs.prepare.outputs.version }}" });
    // The script reads ci.yml's gate by its job name.
    expect(readFileSync(new URL("./release-ci.mjs", import.meta.url), "utf8")).toContain(`job.name === "${workflow.jobs.gate.name}"`);
    // The release lane is a branch, so its runs get their own concurrency group.
    expect(workflow.on).toHaveProperty("workflow_dispatch");
  });

  it("checks out every module the release gate imports", () => {
    const release = parse(readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"));
    const checkout = release.jobs.ci.steps.find((step: { uses?: string }) => step.uses?.startsWith("actions/checkout@"));
    const sparse = (checkout.with["sparse-checkout"] as string).split("\n").map((line) => line.trim()).filter(Boolean);
    const imports = [...readFileSync(new URL("./release-ci.mjs", import.meta.url), "utf8").matchAll(/^import .* from "\.\/([^"]+)";$/gm)]
      .map((match) => `scripts/${match[1]}`);
    expect(imports).toContain("scripts/ci-scope.mjs");
    expect(sparse.sort()).toEqual(["scripts/release-ci.mjs", ...imports].sort());
  });

  it("lets push scoping read the previous commit's CI, and nothing more", () => {
    // ci-scope.mjs runs a push's docs- or version-only diff without the runtime
    // jobs only when the commit before it has its own green run.
    expect(workflow.jobs.static.permissions).toEqual({ contents: "read", actions: "read" });
    const scope = workflow.jobs.static.steps.find((step: { id?: string }) => step.id === "scope");
    expect(scope.env).toEqual({ GH_TOKEN: "${{ github.token }}" });
    // known-failures reads the previous main run's sightings and opens the
    // regression issues; ui-smoke's tracking step does the same for renderer
    // smoke results, as does the nightly browser report; nothing else gets more than the workflow's read.
    expect(workflow.jobs["known-failures"].permissions).toEqual({ contents: "read", actions: "read", issues: "write" });
    expect(workflow.jobs["ui-smoke"].permissions).toEqual({ contents: "read", issues: "write" });
    for (const [name, job] of Object.entries(workflow.jobs) as [string, { permissions?: unknown }][]) {
      if (name !== "static" && name !== "known-failures" && name !== "ui-smoke" && name !== "nightly-browser-report") expect(job.permissions, name).toBeUndefined();
    }
  });

  it("reports every known flaky test that needed a retry in the vitest job summary", () => {
    const steps = workflow.jobs.vitest.steps as { name?: string; run?: string; if?: string; env?: Record<string, string> }[];
    const tests = steps.findIndex((step) => step.name === "Run tests");
    const report = steps.findIndex((step) => step.run === "node scripts/testing/ci-retry-summary.mjs");
    expect(report).toBe(tests + 1);
    expect(steps[report]!.if).toBe("${{ !cancelled() }}");
    // The runner context exists only at step level, never in a job's env.
    expect(workflow.jobs.vitest.env).toBeUndefined();
    for (const step of [steps[tests]!, steps[report]!]) {
      expect(step.env).toEqual({ SAGAX_VITEST_RETRY_LOG: "${{ runner.temp }}/vitest-retries.jsonl" });
    }
    expect(readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8")).toContain('runner: "./scripts/testing/ci-retry-runner.ts"');
  });

  it.each(requiredRuntimeJobs)("fails closed for every required %s outcome", (job) => {
    for (const result of ["success", "failure", "cancelled", "skipped"]) {
      const check = runGate({ ...gateNeeds("true"), [job]: { result } });
      expect(check.status, check.stderr).toBe(result === "success" ? 0 : 1);
    }
  });

  it("accepts only deliberately unselected jobs on docs-only PRs", () => {
    expect(runGate(gateNeeds("false")).status).toBe(0);
    for (const result of ["success", "failure", "cancelled"]) {
      expect(runGate({ ...gateNeeds("false"), vitest: { result } }).status).toBe(1);
    }
  });

  it("accepts skipped Windows/macOS jobs only when platforms are deselected", () => {
    const pr = (extra: object) => {
      const base = gateNeeds("true");
      return { ...base, static: { ...base.static, outputs: { ...base.static.outputs, platforms: "false" } }, ...extra };
    };
    const skipped = { "windows-cua": { result: "skipped" }, "electron-smokes": { result: "skipped" }, "vitest-macos": { result: "skipped" } };
    expect(runGate(pr(skipped)).status).toBe(0);
    expect(runGate(pr({ ...skipped, vitest: { result: "skipped" } })).status).toBe(1);
  });

  it("rejects failed preflight and missing or malformed selection", () => {
    for (const result of ["failure", "cancelled", "skipped"]) {
      expect(runGate({ ...gateNeeds("false"), static: { result, outputs: { runtime: "false" } } }).status).toBe(1);
    }
    for (const runtime of ["", "yes", "TRUE"]) expect(runGate(gateNeeds(runtime)).status).toBe(1);
    expect(runGate({ ...gateNeeds("false"), static: { result: "success", outputs: {} } }).status).toBe(1);
  });

  it("runs the vitest shards after a red static check and keeps the CI gate red (#3493)", () => {
    // One red quick check must not hide every test result: the shards run
    // whenever the selection step set its outputs, and only a cancel stops them.
    expect(workflow.jobs.vitest.needs).toBe("static");
    expect(workflow.jobs.vitest.if).toBe("${{ !cancelled() && needs.static.outputs.runtime == 'true' }}");
    expect(workflow.jobs["known-failures"].if).toBe("${{ !cancelled() && needs.static.outputs.runtime == 'true' }}");
    const staticRed = { ...gateNeeds("true"), static: { result: "failure", outputs: { runtime: "true" } } };
    expect(runGate(staticRed).status).toBe(1);
  });

  it("always starts the workflow and validates selection and docs before fanout", () => {
    expect(workflow.on.pull_request).toBeUndefined();
    expect(workflow.jobs.static.if).toBeUndefined();
    expect(workflow.jobs.static.steps[0].with["fetch-depth"]).toBe(0);
    expect(workflow.jobs.static.steps.find((step: { id?: string }) => step.id === "scope").run).toBe("node scripts/ci-scope.mjs");
    expect(workflow.jobs.static.outputs).toEqual({
      runtime: "${{ steps.scope.outputs.runtime }}", mobile: "${{ steps.scope.outputs.mobile }}",
      vitest_os: "${{ steps.scope.outputs.vitest_os }}", platforms: "${{ steps.scope.outputs.platforms }}",
      swift: "${{ steps.scope.outputs.swift }}",
    });
    expect(workflow.jobs.static.steps.some((step: { run?: string }) =>
      step.run === "pnpm exec vitest run scripts/ci-scope.test.ts scripts/ci-workflow.test.ts scripts/testing/verification-docs.test.ts",
    )).toBe(true);
    for (const [name, job] of Object.entries(workflow.jobs) as [string, { needs?: string | string[]; if?: string }][]) {
      if (["static", "gate", "known-failures", "vitest", "vitest-macos", "swift-package", "nightly-browser", "nightly-browser-report"].includes(name)) continue;
      expect(job.needs).toBe("static");
      const selector = `needs.static.outputs.${["ios", "android"].includes(name) ? "mobile" : "runtime"} == 'true'`;
      // Windows, macOS and iOS jobs run on main pushes and merge groups only.
      expect(job.if).toBe(["windows-cua", "electron-smokes", "ios"].includes(name)
        ? `${selector} && needs.static.outputs.platforms == 'true'` : selector);
      if (name === "ios") {
        const ios = job as { "runs-on"?: string; steps?: { run?: string }[] };
        expect(ios["runs-on"]).toBe("macos-latest");
        expect(ios.steps?.some((step) => step.run?.includes("swift test --package-path ios"))).toBe(true);
      }
    }
  });

  it("runs the Swift package tests alone after a merge that touches them, blocking nothing (#3678)", () => {
    type Step = { name?: string; run?: string; uses?: string; if?: string; with?: Record<string, unknown> };
    const swift = workflow.jobs["swift-package"] as { needs: string; if: string; name: string; "runs-on": string; steps: Step[]; permissions?: unknown; "continue-on-error"?: boolean };
    expect(swift.needs).toBe("static");
    expect(swift.if).toBe("${{ !cancelled() && needs.static.outputs.swift == 'true' }}");
    expect(swift["runs-on"]).toBe("macos-latest");
    // GitHub drops a queued hosted job it cannot place after about fifteen
    // minutes, whatever the job's own cap is (#10431): that wait must not
    // report the whole run red, and no other job of the run may hide it.
    expect(swift["continue-on-error"]).toBe(true);
    expect(Object.entries(workflow.jobs).filter(([, job]) => (job as { "continue-on-error"?: boolean })["continue-on-error"]).map(([name]) => name))
      .toEqual(["swift-package"]);
    // The release gate and the issue reader find it by this name.
    expect(readFileSync(new URL("./release-ci.mjs", import.meta.url), "utf8")).toContain(`export const SWIFT_AFTER_MERGE = "${swift.name}";`);
    // Only the package tests: the same steps as the nightly's ios job, no simulator, no screenshot.
    const ios = workflow.jobs.ios.steps as Step[];
    const test = ios.find((step) => step.name === "Swift package tests")!;
    const log = ios.find((step) => step.with?.name === "ios-swift-test")!;
    expect(swift.steps.slice(1)).toEqual([test, log]);
    expect(test.run).toContain("swift test --package-path ios 2>&1 | tee \"$RUNNER_TEMP/swift-test.txt\"");
    expect(JSON.stringify(swift.steps)).not.toMatch(/xcodebuild|simctl|xcodegen/);
    // The gate waits for it only through known-failures (the issue reader),
    // and its result never changes the gate: no other job needs it.
    expect(workflow.jobs.gate.needs).not.toContain("swift-package");
    for (const [name, job] of Object.entries(workflow.jobs) as [string, { needs?: string | string[] }][]) {
      if (name !== "known-failures") expect([job.needs ?? []].flat(), name).not.toContain("swift-package");
    }
  });

  it("keeps the redundant Windows workflow available only for manual debugging", () => {
    const smoke = parse(readFileSync(new URL("../.github/workflows/shared-terminal-smoke.yml", import.meta.url), "utf8"));
    expect(smoke.on).toEqual({ workflow_dispatch: null });
    const commands = smoke.jobs.windows.steps.map((step: { run?: string }) => step.run);
    expect(commands).toContain("node --test electron/shared-computer-access.node-test.mjs");
    expect(commands).toContain("pnpm exec vitest run server/computer/shared-computers.e2e.test.ts");
  });

  it("keeps a dedicated Windows install smoke on main, without replacing shared-terminal-smoke (#5322)", () => {
    const shared = parse(readFileSync(new URL("../.github/workflows/shared-terminal-smoke.yml", import.meta.url), "utf8"));
    expect(shared.name).toBe("Shared terminal smoke");
    expect(JSON.stringify(shared)).not.toContain("windows-candidate-smoke.ps1");
    expect(JSON.stringify(shared)).not.toContain("CANDIDATE_READ_URL");

    const install = parse(readFileSync(new URL("../.github/workflows/desktop-install-smoke.yml", import.meta.url), "utf8"));
    expect(install.name).toBe("Desktop install smoke");
    expect(install.on).toHaveProperty("workflow_dispatch");
    expect(install.on).not.toHaveProperty("schedule");
    expect(install.jobs.windows.environment).toBe("desktop-install-smoke");
    expect(install.jobs.windows.strategy.matrix.include).toEqual([
      { runner: "windows-2025", arch: "x64" },
      { runner: "windows-11-arm", arch: "arm64" },
    ]);
    const steps = install.jobs.windows.steps as { name?: string; run?: string; env?: Record<string, string>; if?: string; id?: string; "continue-on-error"?: boolean }[];
    expect(steps.some((step) => step.name === "Resolve published reference")).toBe(true);
    expect(steps.some((step) => step.run?.includes("releases/latest/download/latest.yml"))).toBe(true);
    expect(steps.some((step) => step.run?.includes("windows-install-smoke.mjs"))).toBe(true);
    const reference = steps.find((step) => step.name === "Verify published reference")!;
    expect(reference.id).toBe("reference");
    expect(reference["continue-on-error"]).toBe(true);
    expect(reference.run).toBe("./scripts/verify/release/windows-candidate-smoke.ps1");
    expect(reference.env?.EXPECTED_VERSION).toBe("${{ steps.reference_meta.outputs.version }}");
    expect(steps.some((step) => step.env?.CANDIDATE_READ_URL === "${{ secrets.CANDIDATE_READ_URL }}")).toBe(true);
    expect(steps.some((step) => step.name === "Verify signature, installation and packaged launch" && step.env?.EXPECTED_VERSION === "${{ inputs.version }}")).toBe(true);
    expect(steps.some((step) => step.if === "always() && steps.reference.outcome != 'success'")).toBe(true);
    expect(JSON.stringify(install)).not.toContain("qa/desktop-install-smoke");
    expect(JSON.stringify(install)).not.toContain("0.8.170");
  });

  it("starts on a release candidate: required dispatch inputs, published reference first, guide says where (#10337)", () => {
    const install = parse(readFileSync(new URL("../.github/workflows/desktop-install-smoke.yml", import.meta.url), "utf8"));
    // A dispatch from a tag or a version branch runs the workflow file at that
    // ref, so the inputs a candidate needs must all stay required.
    const inputs = install.on.workflow_dispatch.inputs as Record<string, { required?: boolean; type?: string }>;
    for (const name of ["sha512", "version", "publisher_hash"]) {
      expect(inputs[name]?.required).toBe(true);
      expect(inputs[name]?.type).toBe("string");
    }
    // The published reference is installed and verified before the candidate,
    // and the reference is removed before the candidate goes in.
    const steps = install.jobs.windows.steps as { name?: string }[];
    const order = [
      "Resolve published reference",
      "Download published reference",
      "Verify published reference",
      "Remove reference before installing candidate",
      "Download private candidate",
      "Verify signature, installation and packaged launch",
      "Require successful reference",
    ].map((name) => steps.findIndex((step) => step.name === name));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Check the dispatch refs together in the smoke instructions, independent of wording.
    const guide = readFileSync(new URL("../docs/releasing.md", import.meta.url), "utf8");
    const dispatch = guide.split(/\n\s*\n/).find((paragraph) => paragraph.includes("Desktop install smoke"));
    // The later environment troubleshooting notes repeat the branch pattern.
    const startingRefs = dispatch?.split("`desktop-install-smoke`")[0];
    for (const ref of ["`main`", "`release/*`", "`pulsa-vX.Y.Z`"]) {
      expect(startingRefs).toContain(ref);
    }
  });
});

describe("known failures after each merge (#3482)", () => {
  type Step = { name?: string; run?: string; if?: string; uses?: string; shell?: string; env?: Record<string, string>; with?: Record<string, unknown> };
  const vitestSteps = workflow.jobs.vitest.steps as Step[];
  const job = workflow.jobs["known-failures"] as { needs: string[]; if: string; steps: Step[]; "runs-on": string };
  const onMain = "${{ !cancelled() && github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'schedule') }}";

  it("lets each vitest job finish on a test failure and hand its results to the verdict", () => {
    const tests = vitestSteps.find((step) => step.name === "Run tests")!;
    expect(tests.shell).toBe("bash");
    expect(tests.run).toContain("set +e");
    expect(tests.run).toContain('--reporter=json --outputFile.json="$RUNNER_TEMP/vitest-report.json"');
    expect(tests.run).toContain('echo "$?" > "$RUNNER_TEMP/vitest-exit"');
    const extract = vitestSteps.find((step) => step.run?.includes("known-failures.mjs extract"))!;
    expect(extract.if).toBe("${{ !cancelled() }}");
    const upload = vitestSteps.find((step) => step.with?.name === "vitest-results-${{ matrix.os }}-${{ matrix.shard }}")!;
    expect(upload.uses).toMatch(/^actions\/upload-artifact@[a-f\d]{40}$/);
    expect(vitestSteps.indexOf(upload)).toBe(vitestSteps.indexOf(extract) + 1);
  });

  it("gives the verdict once, after every vitest job, and the CI gate requires it", () => {
    expect(job.needs).toEqual(["static", "vitest", "vitest-macos", "swift-package", "ios"]);
    expect(job.if).toBe("${{ !cancelled() && needs.static.outputs.runtime == 'true' }}");
    expect(job["runs-on"]).toBe("ubuntu-latest");
    const verdict = job.steps.find((step) => step.name === "Every failure is a known failure")!;
    expect(verdict.run).toContain("known-failures.mjs report");
    expect(verdict.run).toContain('--expect "$expected"');
    // A job with no runner is told apart from a crash (#3672).
    expect(verdict.run).toContain('--jobs "$RUNNER_TEMP/vitest-jobs.jsonl"');
    const jobs = job.steps.find((step) => step.name === "Read this run's test jobs")!;
    expect(jobs.if).toBe("${{ !cancelled() }}");
    expect(jobs.env).toEqual({ GH_TOKEN: "${{ github.token }}" });
    expect(job.steps.indexOf(jobs)).toBe(job.steps.indexOf(verdict) - 1);
    // A failed shrink check must not hide this run's own failures.
    expect(verdict.if).toBe("${{ !cancelled() }}");
    const download = job.steps.find((step) => step.with?.pattern === "vitest-results-*")!;
    expect(download.if).toBe("${{ !cancelled() }}");
    // The list shrinks runner by runner, from the rows each runner sent (#3569).
    expect(verdict.run).not.toContain("--platforms");
    expect(verdict.env?.VITEST_OS).toBe("${{ needs.static.outputs.vitest_os }}");
    expect(verdict.env?.SEED).toBe("${{ inputs.fill_known_failures == true }}");
    expect(workflow.jobs.gate.needs).toContain("known-failures");
    const shrink = job.steps.find((step) => step.run?.includes("check-shrink"))!;
    expect(shrink.if).toBe("github.event_name == 'push'");
    expect(shrink.env).toEqual({ BEFORE: "${{ github.event.before }}" });
  });

  it("reads the sightings of the last run to finish, which the nightly run is when a push started after it", () => {
    const step = workflow.jobs["known-failures"].steps.find((entry: { name?: string }) => entry.name === "Read the previous main run's sightings");
    const program = /--jq '([^']+)'/.exec(step.run)![1];
    const runs = [
      { databaseId: 3, status: "in_progress", event: "push", updatedAt: "2027-01-02T12:30:00Z" },
      { databaseId: 2, status: "completed", event: "push", updatedAt: "2027-01-02T10:00:00Z" },
      { databaseId: 9, status: "completed", event: "workflow_dispatch", updatedAt: "2027-01-02T12:00:00Z" },
      { databaseId: 1, status: "completed", event: "schedule", updatedAt: "2027-01-02T11:00:00Z" },
    ];
    const out = spawnSync("jq", ["-r", program], { input: JSON.stringify(runs), encoding: "utf8" });
    expect(out.stdout.trim().split("\n")).toEqual(["1", "2"]);
  });

  it("opens regression issues and keeps sightings only for main's pushes and nightly runs", () => {
    const issues = job.steps.find((step) => step.run?.includes("known-failures.mjs open-issues"))!;
    expect(issues.if).toBe(onMain);
    expect(issues.env?.GH_TOKEN).toBe("${{ github.token }}");
    // Only a run on every platform forgets a sighting whose test passed.
    expect(issues.env?.VITEST_OS).toBe("${{ needs.static.outputs.vitest_os }}");
    expect(issues.run).toContain('--platforms "$VITEST_OS"');
    for (const name of ["Read the previous main run's sightings", "Keep this run's sightings for the next run"]) {
      expect(job.steps.find((step) => step.name === name)?.if).toBe(onMain);
    }
    // Red Swift package tests open their issue from the same command (#3678):
    // it reads the jobs' step names and the Swift log of this run.
    expect(issues.run).toContain('--jobs "$RUNNER_TEMP/vitest-jobs.jsonl" --swift-log "$RUNNER_TEMP/swift-test/swift-test.txt"');
    const jobs = job.steps.find((step) => step.name === "Read this run's test jobs")!;
    expect(jobs.run).toContain("steps: [.steps[]? | {name, status, conclusion}]");
    const swiftLog = job.steps.find((step) => step.with?.pattern === "ios-swift-test")!;
    expect(swiftLog.if).toBe(onMain);
    expect(swiftLog.with?.path).toBe("${{ runner.temp }}/swift-test");
    expect(job.steps.indexOf(swiftLog)).toBeLessThan(job.steps.indexOf(issues));
    // The job uses the run's own token. Its only repository secrets are the two
    // masking word lists (#5911): the step that writes the issues reads them,
    // so a regression issue never carries a private detail; no other step does.
    expect(job.steps.filter((step) => /secrets\./.test(JSON.stringify(step)))).toEqual([issues]);
    expect(Object.entries(issues.env ?? {}).filter(([, value]) => value.includes("secrets."))).toEqual([
      ["FORBIDDEN_TERMS", "${{ secrets.FORBIDDEN_TERMS }}"],
      ["LEAK_GUARD_TERMS", "${{ secrets.LEAK_GUARD_TERMS }}"],
    ]);
    expect(JSON.stringify({ ...job, steps: [] })).not.toMatch(/secrets\./);
  });
});

describe("public server image (install.sh, docs/install.md)", () => {
  const release = parse(readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"));
  const job = release.jobs["server-image"];

  it("builds once per published release: no new push or pull-request trigger (Owner 2026-10-14)", () => {
    expect(Object.keys(release.on).sort()).toEqual(["push", "release", "workflow_dispatch"]);
    expect(release.on.release.types).toEqual(["published"]);
    expect(release.on.push.branches).toEqual(["main"]);
    expect(release.on.push.paths).toEqual(["package.json"]);
    expect(release.on).not.toHaveProperty("pull_request");
    expect(release.on).not.toHaveProperty("schedule");
    expect(job.needs).toBe("prepare");
    expect(job.if).toBe("needs.prepare.outputs.server_image == 'true'");
    const decide = release.jobs.prepare.steps.find((step: { id?: string }) => step.id === "image");
    expect(decide.run).toContain("^pulsa-v([0-9]+\\.[0-9]+\\.[0-9]+)$");
    // A release event never rebuilds the installers.
    const pin = release.jobs.prepare.steps.find((step: { id?: string }) => step.id === "pin");
    expect(pin.run).toContain('if [ "$GITHUB_EVENT_NAME" = release ] || [ -n "$SERVER_IMAGE_TAG" ]; then');
  });

  it("never delays the installers: no release job waits for it", () => {
    for (const [name, other] of Object.entries(release.jobs) as [string, { needs?: string | string[] }][]) {
      if (name === "server-image") continue;
      expect([other.needs ?? []].flat()).not.toContain("server-image");
    }
  });

  it("publishes amd64 and arm64 from the tagged commit, scanned and signed, with no deployment config", () => {
    const steps = JSON.stringify(job.steps);
    const build = job.steps.find((step: { id?: string }) => step.id === "build");
    expect(build.with.platforms).toBe("linux/amd64,linux/arm64");
    expect(build.with.context).toBe(".");
    expect(build.with).not.toHaveProperty("file");
    expect(build.with["build-args"]).toContain("ENGINE_SET=all");
    expect(job.steps[0].with.ref).toBe("${{ needs.prepare.outputs.sha }}");
    expect(job.permissions).toEqual({ contents: "read", "id-token": "write", packages: "write" });
    expect(steps).toContain("node scripts/vuln-attestation.mjs vuln.json vuln-amd64.json vuln-arm64.json");
    expect(steps).toContain('cosign sign --yes \\"${STAGING}@${DIGEST}\\"');
    expect(steps).toContain("IMAGE=ghcr.io/${GITHUB_REPOSITORY,,}");
    expect(steps).toContain("type=raw,value=latest,enable=${{ needs.prepare.outputs.image_latest == 'true' }}");
    expect(steps).not.toMatch(/secrets\.(?!GITHUB_TOKEN|TRIVYIGNORE_PRIVATE)/);
  });

  it("attaches one Android APK and does not invent signing material", () => {
    const apk = release.jobs["android-apk"];
    expect(release.jobs.assemble.needs).toContain("android-apk");
    expect(apk.needs).toBe("prepare");
    expect(apk.if).toBe("needs.prepare.outputs.should_release == 'true'");
    const text = JSON.stringify(apk);
    for (const name of ["SAGAX_KEYSTORE_FILE", "SAGAX_KEYSTORE_PASSWORD", "SAGAX_KEY_ALIAS", "SAGAX_KEY_PASSWORD"]) {
      expect(text).toContain(name);
    }
    expect(text).toContain("Sagax.apk");
    expect(text).toContain("Sagax-unsigned.apk");
    expect(text).toContain("No password was invented.");
    expect(text).not.toMatch(/storePassword["']?\s*[:=]\s*["'][^"']+["']/);
    const assemble = JSON.stringify(release.jobs.assemble);
    expect(assemble).toContain("Sagax-unsigned.apk");
    expect(assemble).toContain("Sagax.apk");
  });
});

// #5699 review 2, point 3: the job that installs and starts new third-party
// releases reads the repository and nothing more, and keeps no token on
// disk; a separate job that runs none of their code keeps one issue. The
// workflow pushes nothing and opens no pull request.
describe("engines lock bump (M-20261124-042, #5699)", () => {
  const source = readFileSync(new URL("../.github/workflows/engines-lock-bump.yml", import.meta.url), "utf8");
  const bump = parse(source);
  type Step = { uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, unknown> };

  it("grants nothing by default and only reads in the job that runs the new releases", () => {
    expect(bump.permissions).toEqual({});
    const propose = bump.jobs.propose;
    expect(propose.permissions).toEqual({ contents: "read" });
    const checkout = (propose.steps as Step[]).find((step) => step.uses?.startsWith("actions/checkout@"))!;
    expect(checkout.with?.["persist-credentials"]).toBe(false);
    const runs = (propose.steps as Step[]).map((step) => step.run ?? "").join("\n");
    expect(runs).toContain("node scripts/bump-engines-lock.mjs --group \"$GROUP\" --write --verify");
    expect(runs).toContain("--plan \"$OUT/plan.json\"");
    expect(runs).not.toMatch(/GH_TOKEN|github\.token|gh (pr|issue|api|workflow)/);
    const upload = (propose.steps as Step[]).find((step) => step.uses?.startsWith("actions/upload-artifact@"))!;
    expect(upload.with).toMatchObject({ name: "engines-lock-${{ matrix.group }}", path: "${{ runner.temp }}/engines-lock/" });
  });

  it("keeps one issue from a job that only writes issues and runs no package code", () => {
    const report = bump.jobs.report;
    expect(report.needs).toBe("propose");
    expect(report.permissions).toEqual({ issues: "write" });
    const steps = report.steps as Step[];
    expect(steps.map((step) => step.uses?.split("@")[0]).filter(Boolean)).toEqual(["actions/download-artifact"]);
    const run = steps.map((step) => step.run ?? "").join("\n");
    // no package tool is run (the issue's text may name one for the developer)
    expect(run).not.toMatch(/^\s*(?:node|npm|npx|pnpm|yarn|bun)\b|[;&|(]\s*(?:node|npm|npx|pnpm|yarn|bun)\b/m);
    expect(steps.find((step) => step.run)?.env).toMatchObject({ TITLE: "Engines lock: versions to bump" });
    // rows are kept only when shaped as an id, a package and two versions
    expect(run).toContain("select((.id | isid) and (.package | ispkg) and (.from | isver) and (.to | isver))");
    // and none of them may hold a newline, which test()'s $ lets through
    for (const shape of ["isid", "ispkg", "isver"]) {
      expect(run, `${shape} rejects a newline before its shape`).toContain(`def ${shape}: isline and test(`);
    }
    expect(run).toContain('def isline: type == "string" and (index("\\n") == null);');
  });

  // #5959 point 2: a plan value holding a newline would break the
  // row or the bullet it is written into, and test()'s $ also matches before a
  // final newline, so the shape alone lets one through.
  const hasJq = spawnSync("jq", ["--version"]).status === 0;
  it.runIf(hasJq)("keeps no plan value that holds a newline (#5959 point 2)", () => {
    const run = (bump.jobs.report.steps as Step[]).map((step) => step.run ?? "").join("\n");
    const programs = [...run.matchAll(/jq -r[^\n]*'([\s\S]*?)'/g)].map((match) => match[1]!);
    expect(programs).toHaveLength(2);
    const ask = (program: string, newline: boolean) => {
      const plan = {
        bumps: [{ id: "claude", package: "@acme/claude-code", from: "1.0.0", to: newline ? "1.0.1\n" : "1.0.1" }],
        refused: [{ id: "codex", to: newline ? "2.0.0\n" : "2.0.0" }],
      };
      const out = spawnSync("jq", ["-r", "--arg", "group", "others", "--arg", "matrix", "green", program], {
        input: JSON.stringify(plan), encoding: "utf8", timeout: 5_000,
      });
      expect(out.stderr).toBe("");
      return out.stdout;
    };
    for (const program of programs) {
      expect(ask(program, false).trim(), "a shaped value is kept").not.toBe("");
      expect(ask(program, true), "the same value with a newline is dropped").toBe("");
    }
  });

  it("pushes nothing and opens no pull request", () => {
    expect(source).not.toMatch(/git push|gh pr create|pull-requests:|contents: write|actions: write/);
  });

  it("pins every action to a full commit, as the other workflows do", () => {
    const uses = [...source.matchAll(/uses: (\S+)/g)].map((match) => match[1]!);
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action, action).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
  });

  // #5699 review 3, point 6: nothing the third-party install scripts write
  // is saved for another run.
  it("keeps no package cache in the job that runs third-party install scripts", () => {
    const steps = bump.jobs.propose.steps as Step[];
    expect(steps.find((step) => step.uses?.startsWith("actions/setup-node@"))).toBeDefined();
    for (const step of steps) {
      expect(step.with?.cache, step.uses ?? step.run).toBeUndefined();
      expect(step.uses ?? "", "no cache action").not.toMatch(/^actions\/cache\b/);
    }
  });

  // #5699 review 3, point 4: an issue of the same title opened by someone
  // else is never updated nor closed.
  it("updates or closes only an issue this workflow's own account opened", () => {
    const step = (bump.jobs.report.steps as Step[]).find((candidate) => candidate.run)!;
    expect(step.env).toMatchObject({ BOT: "github-actions[bot]" });
    expect(step.run).toContain("is:issue is:open author:app/github-actions in:title");
    expect(step.run).toContain('select(.title == \\"$TITLE\\" and .user.login == \\"$BOT\\" and .user.type == \\"Bot\\")');
  });

  // #5699 review 3, point 3: the pull request body is the summary --apply
  // rebuilds from the checkout and the registry, never a text the job that
  // ran the new releases wrote.
  it("has the developer write the pull request body with --apply --summary", () => {
    const run = (bump.jobs.report.steps as Step[]).map((step) => step.run ?? "").join("\n");
    expect(run).toContain("bump-engines-lock.mjs --apply <folder> --summary <file>");
    expect(run).toContain("\\`<file>\\` as its body");
    expect(run).not.toMatch(/bump\.md\\?` as its body/);
  });
});
