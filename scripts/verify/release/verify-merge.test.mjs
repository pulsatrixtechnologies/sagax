import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, renameSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { contentCacheEnabled, contentKey, externalReadReason, isGreenFile, mayStamp, partitionFiles, passedFiles, readsOutsideClosure, readsWholeTree, recordable, stageStep, writeGreen } from "./content-cache.mjs";
import { areaTests, changedFiles, commitDrift, dependentTests, driftMessage, headMoved, IOS_NOT_RUN_NOTE, IOS_SKIPPED_LINE, iosPlan, paritySuites, queuedSeconds, reportBody, runIosStage, sanitizeGitEnv, stampPathFor, swiftProbe, swiftStringLiterals, swiftTestInputs } from "./verify-merge.mjs";

describe("sanitizeGitEnv", () => {
  it("strips every GIT_* key and leaves the rest", () => {
    const env = {
      PATH: "/bin",
      GIT_DIR: "/tmp/worktree.git",
      GIT_WORK_TREE: "/tmp/tree",
      GIT_COMMON_DIR: "/tmp/common.git",
      GIT_INDEX_FILE: "/tmp/index",
      GIT_AUTHOR_NAME: "Hook Leak",
      HOME: "/home/dev",
      SAGAX_SKIP_HOOKS: "",
    };
    sanitizeGitEnv(env);
    expect(env).toEqual({ PATH: "/bin", HOME: "/home/dev", SAGAX_SKIP_HOOKS: "" });
    expect(Object.keys(env).some((key) => key.startsWith("GIT_"))).toBe(false);
  });
});

describe("stampPathFor", () => {
  // the stamp is a path of this platform: "/" on Linux and macOS, "\\" and a
  // drive letter on Windows, where git also hands an absolute common dir
  const SHA = "abc123def456abc123def456abc123def456ab";
  it("puts the OK stamp under the common git dir for a full sha", () => {
    expect(stampPathFor("/repo/.git", SHA, "/repo")).toBe(join("/repo/.git", "sagax-verify-merge", `ok-${SHA}`));
  });

  it("keeps an absolute common dir of this platform as it is", () => {
    const common = resolve("repo", ".git");
    expect(stampPathFor(common, SHA, resolve("elsewhere"))).toBe(join(common, "sagax-verify-merge", `ok-${SHA}`));
  });

  it("resolves a relative common dir against the repo root", () => {
    expect(stampPathFor(".git", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "/work")).toBe(
      join("/work", ".git", "sagax-verify-merge", "ok-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
    );
  });

  it("refuses an empty or non-hex sha", () => {
    expect(stampPathFor("/repo/.git", "", "/repo")).toBeNull();
    expect(stampPathFor("/repo/.git", "HEAD", "/repo")).toBeNull();
    expect(stampPathFor("/repo/.git", "abc123", "/repo")).toBe(join("/repo/.git", "sagax-verify-merge", "ok-abc123"));
  });
});

// #5908 review: the stamp must name the commit the gate ran on. The pre-push
// hook hands its HEAD (SAGAX_VERIFY_SHA); a commit that lands while the gate
// waits or runs gets no stamp it was never gated for.
describe("the commit the gate runs on (#5908)", () => {
  const A = "a".repeat(40);
  const B = "b".repeat(40);
  it("lets the gate go while HEAD is the commit asked for, or when nobody asked", () => {
    expect(headMoved(A, A)).toBeNull();
    expect(headMoved("", A)).toBeNull();
    expect(headMoved(undefined, A)).toBeNull();
  });

  it("refuses, naming both commits, when HEAD is another commit or unknown", () => {
    expect(headMoved(A, B)).toContain("HEAD is bbbbbbbbbb, not aaaaaaaaaa");
    expect(headMoved(A, B)).toContain("No stamp");
    expect(headMoved(A, "")).toContain("HEAD is unknown, not aaaaaaaaaa");
  });

  it("checks HEAD at the start against SAGAX_VERIFY_SHA and again before the stamp, and stamps and reports the start commit", () => {
    const source = readFileSync(new URL("./verify-merge.mjs", import.meta.url), "utf8");
    expect(source).toContain("const startSha = headSha();");
    expect(source).toContain("headMoved((process.env.SAGAX_VERIFY_SHA ?? \"\").trim(), startSha)");
    expect(source).toContain("const movedDuring = headMoved(startSha, headSha());");
    // the end check comes before the stamp, and the stamp and the report name the start commit
    expect(source.indexOf("const movedDuring")).toBeLessThan(source.indexOf("writeOkStamp(startSha, notes);"));
    expect(source).toContain("report({ ok: true, seconds, stages: results, notes, queued }, startSha);");
    expect(source).not.toMatch(/writeOkStamp\(notes\)/);
  });
});

describe("areaTests (#3354)", () => {
  const matrix = ["server/connectors/connector-matrix.e2e.test.ts", "server/connectors/launch-profile.contract.test.ts"];
  it("runs the connector matrix and the launch contract for any path a connector call crosses", () => {
    for (const file of ["server/connectors/hub.ts", "server/drivers/acp/grok.ts", "server/turns/start-turn-setup.ts", "server/approvals/auto-approve.ts",
      "server/runtime-events/request-opened.ts", "server/harness/bus.ts", "shared/engine-connectors.ts"]) {
      expect(areaTests([file]), file).toEqual(matrix);
    }
  });
  it("runs nothing more for a change elsewhere", () => {
    expect(areaTests(["src/App.tsx", "server/routes/bots.ts", "shared/engine-connectors.test.ts", "docs/releasing.md"])).toEqual([]);
  });
});

describe("iOS stage without Swift (#3639)", () => {
  const ok = (label) => ({ label, ok: true, seconds: "1" });
  const setup = (swiftStatus, extra = {}) => {
    const ran = [];
    const logs = [];
    const stops = [];
    const spawn = (cmd) => {
      if (cmd === "swift") return swiftStatus === "missing" ? { error: Object.assign(new Error("ENOENT"), { code: "ENOENT" }), status: null } : { status: 0 };
      return { status: extra.xcode ? 0 : 1 };
    };
    const run = (label, command) => { ran.push(command[0]); return label.startsWith("swift test") && swiftStatus === "red" ? { label, ok: false, seconds: "1" } : ok(label); };
    const stop = (result) => stops.push(result);
    return { ran, logs, stops, args: { iosDir: "/x", selection: { full: true }, stop, run, spawn, log: (line) => logs.push(line) } };
  };

  it("selects the build for iOS changes and the full suite only for explicit --ios", () => {
    expect(iosPlan(["shared/wire.ts"], false)).toBeNull();
    expect(iosPlan(["ios/App/ChatView.swift"], false)).toMatchObject({ scheme: "Sagax", core: false, nativeSuites: [] });
    expect(iosPlan([], true)).toEqual({ full: true });
  });

  it("runs every suite in a changed package test file with one anchored filter", () => {
    const root = mkdtempSync(join(tmpdir(), "swift-gate-"));
    try {
      const dir = "ios/Tests/CompanionCoreTests";
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, dir, "ChatTests.swift"), "final class FirstTests: XCTestCase {}\nclass SecondTests : XCTest.XCTestCase {}");
      const selection = iosPlan([`${dir}/ChatTests.swift`, `${dir}/RemovedTests.swift`], false, root);
      const t = setup("green", { xcode: true });
      const commands = [];
      runIosStage({ ...t.args, selection, run(label, command) { commands.push(command); return ok(label); } });
      expect(commands).toEqual([["swift", "build"], ["swift", "test", "--filter", "^CompanionCoreTests\\.(FirstTests|SecondTests)/"]]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("selects the package suite beside a changed core source even when its tests are unchanged", () => {
    const selection = iosPlan(["ios/Sources/CompanionCore/CarScreen.swift"], false);
    expect(selection).toMatchObject({ core: true, scheme: null, suites: ["CarScreenTests"] });
  });

  it("discovers a source's XCTestCase in a differently named file without selecting its neighbors", () => {
    const root = mkdtempSync(join(tmpdir(), "swift-suites-"));
    try {
      const dir = join(root, "ios/Tests/CompanionCoreTests/Grouped");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "Bundle.swift"), "final class FirstTests: XCTestCase {}\nfinal class NeighborTests: XCTestCase {}");
      expect(iosPlan(["ios/Sources/CompanionCore/Nested/First.swift"], false, root).suites).toEqual(["FirstTests"]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it.each(["ComposerSend", "SurfaceGate", "VoiceCall/CallMachine"])("selects the declared suite for %s in the real target", (source) => {
    expect(iosPlan([`ios/Sources/CompanionCore/${source}.swift`], false).suites).toEqual([source.split("/").at(-1) + "Tests"]);
  });

  it("selects the existing suites when their filename differs from the core source", () => {
    const voice = iosPlan(["ios/Sources/CompanionCore/VoiceCall/VoiceModeSettings.swift"], false);
    expect(voice.suites).toContain("VoiceModeWireTests");
    expect(voice.suites).not.toContain("CarScreenTests");
    const vault = iosPlan(["ios/Sources/CompanionCore/CardScanReading.swift"], false);
    expect(vault.suites).toEqual(["CardScanReadingTests", "VaultLoginCardTests"]);
  });

  it("builds the app or watch scheme on a generic simulator for a source-only change", () => {
    for (const [path, scheme, platform] of [
      ["ios/App/CarAssist/CarPlaySceneDelegate.swift", "Sagax", "iOS Simulator"],
      ["ios/WatchSession/Session.swift", "SagaxWatch", "watchOS Simulator"],
    ]) {
      const commands = [];
      runIosStage({ ...setup("green").args, selection: iosPlan([path], false),
        run(label, command) { commands.push(command); return ok(label); } });
      expect(commands.map(([program]) => program)).toEqual(["xcodegen", "xcodebuild"]);
      expect(commands[1]).toEqual(expect.arrayContaining(["-scheme", scheme, `generic/platform=${platform}`, "build"]));
      expect(commands[1]).not.toContain("test");
    }
  });

  it("runs only the selected app-hosted and UI suites against an available iOS simulator", () => {
    const root = mkdtempSync(join(tmpdir(), "native-gate-"));
    try {
      const changed = ["ios/App/CarAssist/CarPlaySceneDelegate.swift"];
      for (const [dir, suite] of [["AppTests", "CarPlaySceneTests"], ["UITests", "HomeHeaderButtonsUITests"]]) {
        const file = `ios/${dir}/${suite}.swift`;
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), `@MainActor\nfinal class ${suite}: XCTestCase {}`);
        changed.push(file);
      }
      const selection = iosPlan(changed, false, root);
      const commands = [];
      const runtimes = [{ identifier: "com.apple.CoreSimulator.SimRuntime.iOS-18-0", isAvailable: true, version: "18.0",
        supportedDeviceTypes: [{ identifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-16" }] }];
      runIosStage({ ...setup("green").args, selection,
        spawn(cmd, args) {
          if (cmd === "swift") return { status: 0 };
          expect(args).toEqual(["simctl", "list", "runtimes", "--json"]);
          return { status: 0, stdout: JSON.stringify({ runtimes }) };
        },
        run(label, command) { commands.push(command); return ok(label); } });
      expect(commands.map(([program]) => program)).toEqual(["xcodegen", "bash"]);
      expect(commands[1][1]).toMatch(/test-on-fresh-simulator\.sh$/);
      expect(commands[1].filter((arg) => arg.startsWith("-only-testing:"))).toEqual([
        "-only-testing:SagaxAppTests/CarPlaySceneTests", "-only-testing:SagaxUITests/HomeHeaderButtonsUITests",
      ]);
      expect(commands[1].slice(2, 4)).toEqual([runtimes[0].supportedDeviceTypes[0].identifier, runtimes[0].identifier]);
      expect(commands[1].at(-1)).toBe("test");
      // Older simctl reports the installed types separately. The created
      // phone still has to be compatible with the selected runtime.
      const separate = [];
      runIosStage({ ...setup("green").args, selection,
        spawn(cmd, args) {
          if (cmd === "swift") return { status: 0 };
          return { status: 0, stdout: JSON.stringify(args[2] === "runtimes"
            ? { runtimes: [{ ...runtimes[0], supportedDeviceTypes: undefined }] }
            : { devicetypes: [...runtimes[0].supportedDeviceTypes, { name: "iPhone 17 Pro",
              identifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-later", minRuntimeVersionString: "26.0.0" }] }) };
        },
        run(label, command) { separate.push(command); return ok(label); } });
      expect(separate[1]).toEqual(commands[1]);
      const failed = setup("green");
      failed.args.spawn = () => ({ status: 0, stdout: '{"devices":{}}' });
      runIosStage({ ...failed.args, selection });
      expect(failed.stops.at(-1).ok).toBe(false);
      expect(failed.ran).toEqual(["xcodegen"]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it.each([0, 1])("cleans up only its own simulator when Xcode exits %i", (status) => {
    const root = mkdtempSync(join(tmpdir(), "simulator-gate-"));
    const id = "00000000-0000-4000-a000-000000000001";
    const trace = join(root, "commands");
    try {
      writeFileSync(join(root, "xcrun"), '#!/bin/sh\necho "$*" >> "$TRACE"\nif [ "$2" = create ]; then echo "$SIM_ID"; fi\n');
      writeFileSync(join(root, "xcodebuild"), '#!/bin/sh\necho "$*" >> "$TRACE"\nexit "$XCODE_STATUS"\n');
      for (const tool of ["xcrun", "xcodebuild"]) chmodSync(join(root, tool), 0o755);
      const result = spawnSync("bash", [resolve("scripts/verify/release/test-on-fresh-simulator.sh"), "gate-type", "gate-runtime",
        "-only-testing:SagaxUITests/ExampleTests", "test"], {
        env: { ...process.env, PATH: root + ":" + process.env.PATH, TRACE: trace, SIM_ID: id, XCODE_STATUS: String(status) },
      });
      expect(result.status).toBe(status);
      expect(readFileSync(trace, "utf8").trim().split("\n")).toEqual([
        expect.stringMatching(/^simctl create Sagax gate [0-9]+ gate-type gate-runtime$/),
        `-destination platform=iOS Simulator,id=${id} -only-testing:SagaxUITests/ExampleTests test`,
        `simctl shutdown ${id}`, `simctl delete ${id}`,
      ]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("builds without launching tests for an empty selection and propagates a failed build or selected test", () => {
    const commands = [];
    const t = setup("green");
    const run = (label, command) => { commands.push(command); return ok(label); };
    runIosStage({ ...t.args, selection: { full: false, core: true, suites: [] }, run });
    expect(commands).toEqual([["swift", "build"]]);
    for (const fail of ["build", "test"]) {
      const stages = [];
      expect(() => runIosStage({ ...t.args, selection: { full: false, core: true, suites: ["ChatTests"] },
        run(label, command) { stages.push(command[1]); return { ...ok(label), ok: command[1] !== fail }; },
        stop(result) { if (!result.ok) throw new Error(result.label); },
      })).toThrow(`swift ${fail}`);
      expect(stages).toEqual(fail === "build" ? ["build"] : ["build", "test"]);
    }
  });

  it("probes swift with no shell and a bound of 120 s", () => {
    let seen;
    swiftProbe((cmd, args, options) => { seen = [cmd, args, options]; return { status: 0 }; });
    expect(seen[0]).toBe("swift");
    expect(seen[1]).toEqual(["--version"]);
    expect(seen[2].timeout).toBe(120000);
    expect(seen[2].shell).toBeUndefined();
  });

  const failing = (swift) => {
    const t = setup("green");
    t.args.spawn = (cmd) => (cmd === "swift" ? swift : { status: 1 });
    return t;
  };
  it.each([
    ["timeout", { error: Object.assign(new Error("spawnSync swift ETIMEDOUT"), { code: "ETIMEDOUT" }), status: null }, "ETIMEDOUT"],
    ["status 1", { status: 1, stderr: "xcode-select: error: no developer tools\nmore" }, "status 1: xcode-select: error: no developer tools"],
    ["EACCES", { error: Object.assign(new Error("EACCES"), { code: "EACCES" }), status: null }, "EACCES"],
  ])("fails the gate, never skips, when the probe fails by %s", (_name, swift, why) => {
    const t = failing(swift);
    const notes = runIosStage(t.args);
    expect(t.ran).toEqual([]);
    expect(t.stops.map((r) => r.ok)).toEqual([false]);
    expect(notes).toEqual([]);
    expect(t.logs[0]).toContain("the Swift probe (swift --version) failed");
    expect(t.logs[0]).toContain(why);
    expect(t.logs).not.toContain(IOS_SKIPPED_LINE);
  });

  it("runs the stage when the probe answers with status 0", () => {
    const t = setup("green");
    runIosStage(t.args);
    expect(t.ran).toEqual(["swift"]);
  });

  it("skips the whole stage with one explicit line and a note when swift is missing", () => {
    const t = setup("missing");
    const notes = runIosStage(t.args);
    expect(t.ran).toEqual([]);
    expect(t.stops).toEqual([]);
    expect(t.logs).toEqual([IOS_SKIPPED_LINE]);
    expect(IOS_SKIPPED_LINE).toBe("\n== iOS stage: skipped, swift is not installed on this host (the Swift tests were not run here; they run after the merge)");
    expect(notes).toEqual([IOS_NOT_RUN_NOTE]);
  });

  it("carries the fact in the report, OK or not", () => {
    const body = reportBody({ ok: true, seconds: "5", stages: [ok("lint")], notes: [IOS_NOT_RUN_NOTE] }, "abc1234", "2026-11-11T00:00:00Z");
    expect(body).toContain("verify:merge OK");
    expect(body).toContain("Not run: iOS stage not run on this host");
    expect(body.startsWith("<!-- verify:merge -->")).toBe(true);
  });

  it("keeps the report unchanged when nothing was skipped", () => {
    const body = reportBody({ ok: true, seconds: "5", stages: [ok("lint")] }, "abc1234", "2026-11-11T00:00:00Z");
    expect(body).not.toContain("Not run");
  });

  // #9622: a long run says whether the wait for a lane or the gate took it.
  it("names the wait before the gate when the hook reported one", () => {
    const body = reportBody({ ok: true, seconds: "5", stages: [ok("lint")], queued: 612 }, "abc1234", "2026-11-11T00:00:00Z");
    expect(body).toContain("(2026-11-11T00:00:00Z, 5s, 612s queued before the gate)");
    const failed = reportBody({ ok: false, failed: "guard tests", seconds: "5", stages: [], queued: 612 }, "abc1234", "2026-11-11T00:00:00Z");
    expect(failed).toContain("612s queued before the gate");
  });

  it("reads the hook's wait and nothing else", () => {
    expect(queuedSeconds("612")).toBe(612);
    expect(queuedSeconds("0")).toBe(0);
    expect(queuedSeconds("")).toBeUndefined();
    expect(queuedSeconds(undefined)).toBeUndefined();
    expect(queuedSeconds("-3")).toBeUndefined();
    expect(queuedSeconds("12.5")).toBeUndefined();
  });

  it("runs swift test and fails the gate when it is red", () => {
    const t = setup("red");
    runIosStage(t.args);
    expect(t.ran).toEqual(["swift"]);
    expect(t.stops.map((r) => r.ok)).toEqual([false]);
  });

  it("runs swift test and notes nothing when it is green", () => {
    const t = setup("green");
    expect(runIosStage(t.args)).toEqual([]);
    expect(t.ran).toEqual(["swift"]);
    expect(t.logs).toEqual(["\n== iOS build: skipped, xcodegen or xcodebuild is not installed (swift test ran)"]);
    const full = setup("green", { xcode: true });
    const run = full.args.run;
    full.args.run = (label, command) => {
      if (command[0] === "xcodebuild") {
        expect(command).toContain("generic/platform=iOS Simulator");
        // Embedded watch targets select their own SDK.
        expect(command).not.toContain("-sdk");
      }
      return run(label, command);
    };
    expect(runIosStage(full.args)).toEqual([]);
    expect(full.ran).toEqual(["swift", "xcodegen", "xcodebuild"]);
  });
});

describe("the Swift parity suites a desktop change selects (D-20261202-005)", () => {
  const ok = (label) => ({ label, ok: true, seconds: "1" });
  const commandsFor = (selection) => {
    const commands = [];
    runIosStage({ iosDir: "/x", selection, stop() {}, spawn: () => ({ status: 0 }), log() {},
      run(label, command) { commands.push(command); return ok(label); } });
    return commands;
  };
  const filterOf = (suites) => ["swift", "test", "--filter", `^CompanionCoreTests\\.(${suites.join("|")})/`];

  it("selects the label parity suite for a desktop locale file alone, and only the suites that read it", () => {
    const selection = iosPlan(["src/locales/fr.json"], false);
    expect(selection).toMatchObject({ full: false, core: false, scheme: null, nativeSuites: [] });
    expect(selection.suites).toContain("StepLabelTests");
    expect(selection.suites).toContain("WatchListenCatalogTests");
    expect(selection.suites).not.toContain("ParityR1TriggersTests"); // reads en.json only
    expect(selection.suites).not.toContain("CarScreenTests");
    expect(selection.parity).toEqual(selection.suites);
    const readers = swiftTestInputs().filter(({ inputs }) => inputs.includes("src/locales/")).flatMap(({ suites }) => suites);
    expect([...selection.suites].sort()).toEqual([...new Set(readers)].sort());
    // swift test builds what the suites need: no package build, no Xcode
    expect(commandsFor(selection)).toEqual([filterOf(selection.suites)]);
  });

  it("selects nothing for a desktop file no Swift suite reads", () => {
    expect(iosPlan(["server/routes/account.ts"], false)).toBeNull();
    expect(iosPlan(["shared/wire.ts", "docs/releasing.md"], false)).toBeNull();
  });

  it("adds no parity suite to a Swift source change", () => {
    const selection = iosPlan(["ios/Sources/CompanionCore/CarScreen.swift"], false);
    expect(selection).toMatchObject({ core: true, scheme: null, suites: ["CarScreenTests"], parity: [] });
    expect(commandsFor(selection)).toEqual([["swift", "build"], filterOf(["CarScreenTests"])]);
  });

  it("still runs the full suite for an explicit --ios", () => {
    expect(iosPlan(["src/locales/fr.json"], true)).toEqual({ full: true });
  });

  it("selects the readers of one file, not the neighbors in its folder", () => {
    expect(iosPlan(["shared/permissions.ts"], false).parity).toContain("BotFieldRulesParityTests");
    expect(iosPlan(["electron/os-permissions.vectors.json"], false).parity).toContain("PhonePermissionsTests");
    expect(iosPlan(["electron/os-permissions.vectors.json"], false).parity).not.toContain("BotFieldRulesParityTests");
  });

  it("reads the plain string literals of Swift, not comments, raw or multi-line strings", () => {
    const text = [
      `// "commented/out.ts"`, `/* "block/out.ts" */`, `let a = "src/a.ts"`, `let b = #"{"raw":"shared/x.ts"}"#`,
      `let c = """`, `"multi/line.ts"`, `"""`, `let d = root.appendingPathComponent("src/locales/\\(name).json")`,
      `let e = "say \\"hi\\""`, `let f = #filePath`,
    ].join("\n");
    expect(swiftStringLiterals(text)).toEqual([
      { value: "src/a.ts", cut: false, tail: "", pathArgument: false },
      { value: "src/locales/", cut: true, tail: ".json", pathArgument: true },
      { value: "say \\\"hi\\\"", cut: false, tail: "", pathArgument: false },
    ]);
  });

  it("derives what a suite reads from its own code", () => {
    const root = mkdtempSync(join(tmpdir(), "swift-parity-"));
    try {
      for (const file of ["src/locales/en.json", "src/locales/fr.json", "src/styles.css", "shared/rules.ts", "shared/extra.ts", "shared/other.ts", "ios/App/View.swift"]) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), "x");
      }
      const tests = join(root, "ios/Tests/CompanionCoreTests");
      mkdirSync(join(tests, "Fixtures"), { recursive: true });
      writeFileSync(join(tests, "LabelsTests.swift"), [
        "import XCTest",
        `// a comment naming "shared/other.ts" is not a read`,
        "final class LabelsTests: XCTestCase {",
        "    private let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()",
        `    func catalog(_ name: String) throws -> Data { try Data(contentsOf: root.appendingPathComponent("src/locales/\\(name).json")) }`,
        `    func shared(_ name: String) throws -> String { try String(contentsOf: root.appendingPathComponent("shared").appendingPathComponent(name)) }`,
        "    func testIt() throws {",
        `        _ = try shared("rules.ts")`,
        `        _ = try shared("extra.ts")`,
        `        XCTAssertEqual(#"{"path":"shared/other.ts"}"#, "server")`,
        `        _ = try String(contentsOf: root.appendingPathComponent("ios/App/View.swift"))`,
        "    }",
        "}",
        "final class LabelsMoreTests: XCTestCase {}",
      ].join("\n"));
      // names a desktop path as data, never opens the repository
      writeFileSync(join(tests, "PlainTests.swift"), `final class PlainTests: XCTestCase { func testPath() { XCTAssertEqual(short("src/styles.css"), "x") } }`);
      writeFileSync(join(tests, "Fixtures/Copy.swift"), `let u = URL(fileURLWithPath: #filePath).appendingPathComponent("src/styles.css")`);
      expect(swiftTestInputs(root)).toEqual([{
        file: "ios/Tests/CompanionCoreTests/LabelsTests.swift",
        suites: ["LabelsMoreTests", "LabelsTests"],
        inputs: ["ios/App/View.swift", "shared/extra.ts", "shared/rules.ts", "src/locales/"],
        folders: ["shared/"],
        unresolved: [],
      }]);
      expect(paritySuites(["src/locales/fr.json"], root)).toEqual(["LabelsMoreTests", "LabelsTests"]);
      expect(paritySuites(["shared/rules.ts"], root)).toEqual(["LabelsMoreTests", "LabelsTests"]);
      expect(paritySuites(["shared/other.ts"], root)).toEqual([]);
      expect(paritySuites(["src/styles.css"], root)).toEqual([]);
      expect(paritySuites(["ios/App/View.swift"], root)).toEqual([]); // not a desktop file
      // a deleted or renamed-away file that a suite reads by folder and bare
      // name still selects that suite
      rmSync(join(root, "shared/rules.ts"));
      expect(paritySuites(["shared/rules.ts"], root)).toEqual(["LabelsMoreTests", "LabelsTests"]);
      expect(iosPlan(["shared/rules.ts"], false, root)?.parity).toEqual(["LabelsMoreTests", "LabelsTests"]);
      writeFileSync(join(root, "shared/rules.ts"), "x");
      renameSync(join(root, "shared/rules.ts"), join(root, "shared/renamed.ts"));
      expect(paritySuites(["shared/rules.ts", "shared/renamed.ts"], root)).toEqual(["LabelsMoreTests", "LabelsTests"]);
      expect(paritySuites(["shared/other.ts"], root)).toEqual([]);
      renameSync(join(root, "shared/renamed.ts"), join(root, "shared/rules.ts"));
      expect(iosPlan(["shared/rules.ts"], false, root)).toEqual({ full: false, core: false, suites: ["LabelsMoreTests", "LabelsTests"],
        parity: ["LabelsMoreTests", "LabelsTests"], scheme: null, nativeSuites: [] });
      // a path written from another base names nothing the gate can match
      writeFileSync(join(tests, "OtherBaseTests.swift"), [
        "final class OtherBaseTests: XCTestCase {",
        "    let src = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent(\"src\")",
        `    func testIt() throws { _ = try Data(contentsOf: src.appendingPathComponent("locales/en.json")) }`,
        "}",
      ].join("\n"));
      expect(swiftTestInputs(root).find((entry) => entry.suites.includes("OtherBaseTests")).unresolved).toEqual(["locales/en.json"]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it.each(["src/styles.css", "../src/styles.css"])("selects a suite that names a removed input as %s", (literal) => {
    const root = mkdtempSync(join(tmpdir(), "swift-parity-"));
    try {
      const tests = join(root, "ios/Tests/CompanionCoreTests");
      mkdirSync(tests, { recursive: true });
      writeFileSync(join(tests, "StylesTests.swift"), [
        "final class StylesTests: XCTestCase {",
        `    let input = URL(fileURLWithPath: #filePath).appendingPathComponent("${literal}")`,
        "}",
      ].join("\n"));

      expect(swiftTestInputs(root)[0].unresolved).toEqual([literal]);
      expect(paritySuites(["src/other.css"], root)).toEqual([]);
      const changed = ["src/styles.css"];
      expect(swiftTestInputs(root, changed)[0]).toMatchObject({ inputs: changed, unresolved: [] });
      expect(iosPlan(changed, false, root)?.parity).toEqual(["StylesTests"]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe("the gate verifies the commit, not the working tree (#3684)", () => {
  const repos = [];
  afterEach(() => { for (const dir of repos.splice(0)) rmSync(dir, { recursive: true, force: true }); });
  const env = { ...sanitizeGitEnv({ ...process.env }), GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  const sh = (root, ...args) => execFileSync("git", args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  const put = (root, file, text) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
  /** A repo with a base commit on main and one branch commit: a source, its
   * test (importing the source and a helper) and the helper. */
  const repo = () => {
    const root = mkdtempSync(join(tmpdir(), "verify-merge-3684-"));
    repos.push(root);
    sh(root, "init", "-q", "-b", "main");
    sh(root, "config", "commit.gpgsign", "false");
    sh(root, "config", "core.hooksPath", "/dev/null");
    put(root, ".gitignore", "*.log\nignored/\n");
    put(root, "server/base.ts", "export const base = 1;\n");
    sh(root, "add", "-A");
    sh(root, "commit", "-q", "-m", "base");
    sh(root, "checkout", "-q", "-b", "topic");
    put(root, "server/feature.ts", "export const feature = 2;\n");
    put(root, "server/feature.test.ts", 'import { feature } from "./feature";\nimport { helper } from "./helper.js";\nimport { util } from "@/lib/util";\n');
    put(root, "server/helper.ts", "export const helper = 3;\n");
    sh(root, "add", "-A");
    sh(root, "commit", "-q", "-m", "topic");
    return root;
  };

  it("takes the changed files from the commit, never from uncommitted or untracked files", () => {
    const root = repo();
    put(root, "server/base.ts", "export const base = 2; // uncommitted fix\n");
    put(root, "server/stray.test.ts", "untracked\n");
    expect(changedFiles("main", root)).toEqual(["server/feature.test.ts", "server/feature.ts", "server/helper.ts"]);
  });

  it("passes a clean commit", () => {
    const root = repo();
    expect(commitDrift(root, ["server/feature.test.ts"])).toEqual({ tracked: [], untrackedImported: [] });
  });

  it("names a tracked file that differs from HEAD, staged or not", () => {
    const root = repo();
    put(root, "server/feature.ts", "export const feature = 20; // the fix, not committed\n");
    put(root, "server/helper.ts", "export const helper = 30;\n");
    sh(root, "add", "server/helper.ts");
    sh(root, "rm", "-q", "--cached", "server/base.ts");
    expect(commitDrift(root, []).tracked).toEqual(["server/base.ts", "server/feature.ts", "server/helper.ts"]);
    const message = driftMessage(commitDrift(root, []));
    expect(message).toContain("server/feature.ts");
    expect(message).toContain("commit");
  });

  it("never blocks on an ignored file or an untracked scratch file nothing imports", () => {
    const root = repo();
    put(root, "debug.log", "x\n");
    put(root, "ignored/out.ts", "x\n");
    put(root, "NOTES.md", "scratch\n");
    put(root, "scratch.mjs", "console.log(1)\n");
    put(root, "server/unused-draft.ts", "export {}\n");
    expect(commitDrift(root, ["server/feature.test.ts", "server/feature.ts"])).toEqual({ tracked: [], untrackedImported: [] });
    expect(driftMessage(commitDrift(root, ["server/feature.test.ts"]))).toBe("");
  });

  it("blocks on an untracked file that a file of the diff imports (relative, .js for .ts, index, @/ alias)", () => {
    const root = repo();
    sh(root, "rm", "-q", "server/helper.ts");
    sh(root, "commit", "-q", "-m", "drop the helper from the commit");
    put(root, "server/helper.ts", "export const helper = 3;\n");
    put(root, "src/lib/util/index.ts", "export const util = 4;\n");
    put(root, "server/other-draft.ts", "export {}\n");
    const drift = commitDrift(root, ["server/feature.test.ts", "server/missing.ts"]);
    expect(drift).toEqual({ tracked: [], untrackedImported: ["server/helper.ts", "src/lib/util/index.ts"] });
    expect(driftMessage(drift)).toContain("server/helper.ts");
  });
});

// #4316: a change to a shared list, a locale key, a menu or a server module
// merged green and broke the tests that depend on it: verify:merge ran the
// tests beside the changed files only. It now runs the tests that import a
// changed source and those that reach it through other files, as the fast
// gate selects them (one selection), and names what the ceiling cut.
describe("the tests that depend on the commit (#4316)", () => {
  const repos = [];
  afterEach(() => { for (const dir of repos.splice(0)) rmSync(dir, { recursive: true, force: true }); });
  const env = { ...sanitizeGitEnv({ ...process.env }), GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  const sh = (root, ...args) => execFileSync("git", args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  const put = (root, file, text) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
  const repo = () => {
    const root = mkdtempSync(join(tmpdir(), "verify-merge-4316-"));
    repos.push(root);
    sh(root, "init", "-q", "-b", "main");
    sh(root, "config", "commit.gpgsign", "false");
    sh(root, "config", "core.hooksPath", "/dev/null");
    put(root, "package.json", "{}\n");
    put(root, "scripts/fast-gate.sh", readFileSync(resolve(import.meta.dirname, "../../fast-gate.sh"), "utf8"));
    put(root, "src/lib/list.ts", "export const list = [1];\n");
    put(root, "src/lib/list.test.ts", 'import { list } from "./list";\n');
    put(root, "src/components/Menu.tsx", 'import { list } from "../lib/list";\nexport const Menu = list;\n');
    put(root, "src/components/Menu.dom.test.ts", 'import { Menu } from "./Menu";\n');
    put(root, "src/components/Page.tsx", 'import { Menu } from "./Menu";\nexport const Page = Menu;\n');
    put(root, "src/components/Page.hover.dom.test.ts", 'import { Page } from "./Page";\n');
    put(root, "src/components/Heavy.dom.test.ts", 'import { Page } from "./Page";\n');
    put(root, "scripts/testing/vitest-shard-weights.json", JSON.stringify({ "src/components/Heavy.dom.test.ts": 900 }));
    put(root, "server/other.test.ts", "// unrelated\n");
    sh(root, "add", "-A");
    sh(root, "commit", "-q", "-m", "base");
    sh(root, "checkout", "-q", "-b", "topic");
    put(root, "src/lib/list.ts", "export const list = [1, 2];\n");
    sh(root, "commit", "-qam", "change the shared list");
    return root;
  };

  it("runs the tests that import a changed source and those that reach it through other files", () => {
    const root = repo();
    const dependent = dependentTests("main", root);
    expect(dependent.tests).toEqual(["src/lib/list.test.ts"]);
    expect(dependent.related).toEqual(["src/components/Menu.dom.test.ts", "src/components/Page.hover.dom.test.ts"]);
    expect(dependent.related).not.toContain("server/other.test.ts");
  });

  it("names the related tests the time ceiling cut, left to the run after the merge", () => {
    const root = repo();
    const dependent = dependentTests("main", root);
    expect(dependent.cut).toEqual(["src/components/Heavy.dom.test.ts"]);
    expect(dependent.notes.join("\n")).toContain("the ceiling cut 1, listed in related-cut.txt");
  });

  it("selects nothing in a repository without the fast gate", () => {
    const root = mkdtempSync(join(tmpdir(), "verify-merge-4316-none-"));
    repos.push(root);
    expect(dependentTests("main", root)).toEqual({ tests: [], related: [], cut: [], directCut: [], notes: [] });
  });

  it("budgets tests that directly import a changed source and names the cut (#6407)", () => {
    const root = mkdtempSync(join(tmpdir(), "verify-merge-6407-"));
    repos.push(root);
    sh(root, "init", "-q", "-b", "main");
    sh(root, "config", "commit.gpgsign", "false");
    sh(root, "config", "core.hooksPath", "/dev/null");
    put(root, "package.json", "{}\n");
    put(root, "scripts/fast-gate.sh", readFileSync(resolve(import.meta.dirname, "../../fast-gate.sh"), "utf8"));
    put(root, "src/leaf.ts", "export const leaf = 1;\n");
    put(root, "src/leaf.test.ts", 'import { leaf } from "./leaf";\n');
    put(root, "src/near.test.ts", 'import { leaf } from "./leaf";\n');
    put(root, "src/far.test.ts", 'import { leaf } from "./leaf";\n');
    put(root, "scripts/testing/vitest-shard-weights.json", JSON.stringify({ "src/far.test.ts": 200, "src/near.test.ts": 40 }));
    sh(root, "add", "-A");
    sh(root, "commit", "-q", "-m", "base");
    sh(root, "checkout", "-q", "-b", "topic");
    put(root, "src/leaf.ts", "export const leaf = 2;\n");
    sh(root, "commit", "-qam", "change the leaf");
    const dependent = dependentTests("main", root);
    expect(dependent.tests).toEqual(["src/leaf.test.ts", "src/near.test.ts"]);
    expect(dependent.directCut).toEqual(["src/far.test.ts"]);
    expect(dependent.related).toEqual([]);
    expect(dependent.notes.join("\n")).toContain("fast-gate: direct imports: 1 of 2 test file(s) that import a touched source run here (about 40s of the 150s ceiling); the ceiling cut 1");
  });
});

// #6408: a green test is reused only when the hash of what it reads is complete
// and unchanged. An incomplete hash is not a result and never authorizes the stamp.
describe("content cache of a green test (#6408)", () => {
  const shared = { base: "base-sha", tree: "tree-sha", configHash: "config-sha" };
  const filesOf = (entries) => {
    const files = new Map(entries);
    return {
      files,
      read: (file) => {
        if (!files.has(file)) throw new Error(`missing ${file}`);
        return files.get(file);
      },
      exists: (file) => files.has(file),
    };
  };

  it("a changed import invalidates the test", () => {
    const fs = filesOf([
      ["pkg/widget.ts", "export const n = 1;\n"],
      ["pkg/widget.test.ts", "import { n } from \"./widget\";\n"],
    ]);
    const first = contentKey({ file: "pkg/widget.test.ts", ...shared, read: fs.read, exists: fs.exists });
    expect(first.complete).toBe(true);
    fs.files.set("pkg/widget.ts", "export const n = 2;\n");
    const second = contentKey({ file: "pkg/widget.test.ts", ...shared, read: fs.read, exists: fs.exists });
    expect(second.complete).toBe(true);
    expect(second.hash).not.toBe(first.hash);
    const reused = partitionFiles([second], { enabled: true, isGreen: (hash) => hash === first.hash });
    expect(reused.run.map((entry) => entry.file)).toEqual(["pkg/widget.test.ts"]);
    expect(reused.reused).toEqual([]);
  });

  it("an unchanged tree reuses the green result", () => {
    const fs = filesOf([
      ["pkg/widget.ts", "export const n = 1;\n"],
      ["pkg/widget.test.ts", "import { n } from \"./widget\";\n"],
    ]);
    const entry = contentKey({ file: "pkg/widget.test.ts", ...shared, read: fs.read, exists: fs.exists });
    const part = partitionFiles([entry], { enabled: true, isGreen: (hash) => hash === entry.hash });
    expect(part.reused.map((item) => item.file)).toEqual(["pkg/widget.test.ts"]);
    expect(part.run).toEqual([]);
    expect(mayStamp([stageStep(part.run, part.reused)])).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "content-cache-"));
    expect(writeGreen(dir, entry.hash, entry.file, "2026-12-06T00:00:00.000Z")).toBe(true);
    expect(isGreenFile(dir, entry.hash)).toBe(true);
  });

  it("an incomplete hash never writes the stamp", () => {
    const fs = filesOf([["pkg/open.test.ts", "import { n } from \"./missing\";\n"]]);
    const entry = contentKey({ file: "pkg/open.test.ts", ...shared, read: fs.read, exists: fs.exists });
    expect(entry.complete).toBe(false);
    expect(entry.hash).toBeNull();
    const part = partitionFiles([entry], { enabled: true, isGreen: () => true });
    expect(part.reused).toEqual([]);
    expect(part.run.map((item) => item.file)).toEqual(["pkg/open.test.ts"]);
    expect(mayStamp([{ ran: false, cacheHit: true, hashComplete: false }])).toBe(false);
    expect(mayStamp([{ ran: false, cacheHit: false, hashComplete: false }])).toBe(false);
    expect(mayStamp([])).toBe(false);
  });

  it("turns the cache off for one run", () => {
    expect(contentCacheEnabled({ SAGAX_VERIFY_CONTENT_CACHE: "0" }, false)).toBe(false);
    expect(contentCacheEnabled({}, true)).toBe(false);
    expect(contentCacheEnabled({}, false)).toBe(true);
    const fs = filesOf([["pkg/widget.test.ts", "export const n = 1;\n"]]);
    const entry = contentKey({ file: "pkg/widget.test.ts", ...shared, read: fs.read, exists: fs.exists });
    const part = partitionFiles([entry], { enabled: false, isGreen: () => true });
    expect(part.run.map((item) => item.file)).toEqual(["pkg/widget.test.ts"]);
    expect(part.reused).toEqual([]);
    expect(mayStamp([stageStep(part.run, part.reused)])).toBe(true);
  });

  it("includes the base and the lockfile configuration, and a whole-tree guard hashes the tree", () => {
    const fs = filesOf([
      ["pkg/widget.test.ts", "export const n = 1;\n"],
      ["scripts/stability/portable-paths.test.ts", "git ls-files\n"],
    ]);
    const unit = contentKey({ file: "pkg/widget.test.ts", ...shared, read: fs.read, exists: fs.exists });
    const otherBase = contentKey({ file: "pkg/widget.test.ts", ...shared, base: "other-base", read: fs.read, exists: fs.exists });
    const otherConfig = contentKey({ file: "pkg/widget.test.ts", ...shared, configHash: "other-config", read: fs.read, exists: fs.exists });
    expect(otherBase.hash).not.toBe(unit.hash);
    expect(otherConfig.hash).not.toBe(unit.hash);
    const guard = contentKey({ file: "scripts/stability/portable-paths.test.ts", ...shared, read: fs.read, exists: fs.exists });
    const guardMoved = contentKey({ file: "scripts/stability/portable-paths.test.ts", ...shared, tree: "other-tree", read: fs.read, exists: fs.exists });
    expect(guard.complete).toBe(true);
    expect(guardMoved.hash).not.toBe(guard.hash);
    fs.files.set("pkg/unrelated.ts", "export const x = 1;\n");
    const unitAfter = contentKey({ file: "pkg/widget.test.ts", ...shared, read: fs.read, exists: fs.exists });
    expect(unitAfter.hash).toBe(unit.hash);
  });

  it("keeps the green files of a failed batch and ignores a file that reads the clock", () => {
    const report = { testResults: [{ name: "/repo/pkg/ok.test.ts", status: "passed" }, { name: "/repo/pkg/bad.test.ts", status: "failed" }] };
    expect(passedFiles(report, ["pkg/ok.test.ts", "pkg/bad.test.ts"])).toEqual(["pkg/ok.test.ts"]);
    const entries = [
      { file: "pkg/ok.test.ts", complete: true, hash: "a".repeat(64), reasons: [] },
      { file: "pkg/bad.test.ts", complete: true, hash: "b".repeat(64), reasons: [] },
      { file: "pkg/clock.test.ts", complete: true, hash: "c".repeat(64), reasons: ["clock"] },
    ];
    expect(recordable(entries, { status: 1, report }).map((entry) => entry.file)).toEqual(["pkg/ok.test.ts"]);
    const clock = contentKey({
      file: "pkg/clock.test.ts",
      ...shared,
      read: () => "expect(Date.now()).toBeGreaterThan(0);\n",
      exists: () => false,
    });
    expect(clock.reasons).toEqual(["clock"]);
    expect(partitionFiles([clock], { enabled: true, isGreen: () => true }).reused).toEqual([]);
    expect(externalReadReason("const n = Date.now();\nvi.useFakeTimers();\n")).toEqual([]);
    expect(externalReadReason("await fetch(\"https://example.com/status\");\n")).toEqual(["network"]);
    expect(externalReadReason("await fetch(\"http://127.0.0.1:9/status\");\n")).toEqual([]);
    expect(externalReadReason("const docs = \"https://example.com/docs\";\n")).toEqual([]);
  });

  it("a guard that reads a file by path outside its imports stays stale unless the whole tree is hashed", () => {
    // #6408: the import closure does not link a file read with new URL or
    // join, so a guard doing that keeps a stale green hash; only a
    // whole-tree key sees the change
    const fs = filesOf([
      ["pkg/guard.test.ts", "import { n } from \"./lib\";\nconst css = readFileSync(\"../styles.css\", \"utf8\");\n"],
      ["pkg/lib.ts", "export const n = 1;\n"],
      ["pkg/styles.css", "a { color: red; }\n"],
    ]);
    const closureKey = contentKey({ file: "pkg/guard.test.ts", ...shared, read: fs.read, exists: fs.exists });
    expect(closureKey.complete).toBe(true);
    fs.files.set("pkg/styles.css", "a { color: blue; }\n");
    const closureAfter = contentKey({ file: "pkg/guard.test.ts", ...shared, read: fs.read, exists: fs.exists });
    expect(closureAfter.hash).toBe(closureKey.hash);
    expect(readsOutsideClosure("pkg/guard.test.ts", fs.read("pkg/guard.test.ts"), ["pkg/guard.test.ts", "pkg/lib.ts"])).toBe(true);
    expect(readsOutsideClosure("pkg/guard.test.ts", "import { n } from \"./lib\";\n", ["pkg/guard.test.ts", "pkg/lib.ts"])).toBe(false);
    // contentKey falls back to the whole-tree key by itself
    const wholeKey = contentKey({ file: "pkg/guard.test.ts", ...shared, tree: "tree-one", read: fs.read, exists: fs.exists });
    expect(wholeKey.complete).toBe(true);
    fs.files.set("src/other.css", "b { color: red; }\n");
    const wholeAfter = contentKey({ file: "pkg/guard.test.ts", ...shared, tree: "tree-two", read: fs.read, exists: fs.exists });
    expect(wholeAfter.hash).not.toBe(wholeKey.hash);
    fs.files.set("pkg/unrelated.ts", "export const x = 1;\n");
    const wholeUnmoved = contentKey({ file: "pkg/guard.test.ts", ...shared, tree: "tree-two", read: fs.read, exists: fs.exists });
    expect(wholeUnmoved.hash).toBe(wholeAfter.hash);
  });

  it("keeps the out-of-graph guards on the whole-tree hash", () => {
    const repo = new URL("../../..", import.meta.url);
    const readText = (path) => readFileSync(new URL(path, repo), "utf8");
    for (const guard of [
      "src/lib/view-transitions.test.ts",
      "src/components/bot-settings/panel-tabs.guard.test.ts",
      "scripts/testing/index-route-ratchet.test.ts",
      "scripts/testing/agents-md.guard.test.ts",
      "scripts/self-knowledge/knowledge.test.ts",
    ]) {
      expect(readsWholeTree(guard, readText(guard)), guard).toBe(true);
    }
  });

  it("stamps only when every step ran or hit a complete hash", () => {
    const source = readFileSync(new URL("./verify-merge.mjs", import.meta.url), "utf8");
    expect(source).toContain("mayStamp(steps)");
    expect(source.indexOf("const movedDuring")).toBeLessThan(source.indexOf("mayStamp(steps)"));
    expect(source.indexOf("mayStamp(steps)")).toBeLessThan(source.indexOf("writeOkStamp(startSha, notes);"));
    expect(source).toContain("SAGAX_VERIFY_CONTENT_CACHE");
  });
});
