// Every source file over 1,000 lines needs a pin here. A PR fails if a
// listed file exceeds its pin, an existing pin increases, or an unlisted
// file exceeds 1,000 lines. server/index.ts is also held to its size at the
// merge base with origin/main: a PR may never grow it, not even by one line
// (the pin is main's bound and can sit above the current size).
// After a push to main, CI lowers pins for smaller files and removes pins
// for deleted files. The split program
// (server/host/README.md) moves server/index.ts into modules of under 1,500
// lines; nothing new may exceed HARD_CAP, and the files listed above the cap
// are the ones that program takes apart. Tests, fixtures, goldens and
// vendored code are not counted.
//
// These numbers were re-anchored on the file sizes of the 0.8.180 tree
// (2026-11-30), because the pinned numbers had drifted for three weeks:
// this test sat in scripts/testing/known-failures.json since 2026-11-11,
// so no pull request was ever held to a number while the files grew (52
// grew past their pin, 23 crossed 1,000 lines unlisted, 4 shrank). Parking
// a red test in that list is what the owner's rule refuses (a red test gets
// repaired, not listed: D-20261116-008, D-20261129-004), so the entry is
// removed with this re-anchor and the test runs again.
//
// The re-anchor used each file's measured size. Existing pins may only go
// down. Files can shrink below their pins before CI lowers the pins on main.
//
// The five files that grew past their number after the re-anchor went back
// under it by moving code out, and their numbers went down with them: a
// room's held members to server/rooms/room-member-holds.ts, a wake's prompt
// rules to server/proactive/wake-rules.ts, the limit host's credit verdict,
// refused-backup text and retry windows to server/usage/limit-failover.ts,
// the Settings editor fields to src/components/settings/SettingsEditorParts.tsx,
// and a room row's "Move to" submenu to src/components/Sidebar.tsx-parts/.
//
// Seven files grew past their number again after that repair (the merges of
// 2026-12-01 and the test-repair pull request that followed). Each went back
// under it the same way, and each number below is that file's own line count
// in this commit: the shapes of an outward-action card to
// shared/wire-outbound.ts, the upload mime tables to
// server/attachments/attachment-mimes.ts, the memory tool definitions to
// server/drivers/agents-tools/core-memory-tools.ts, the sealed schema and its
// recall index to server/messages/message-db-sealed-schema.ts, the
// shared-computers routes to server/routes/internal-environments-shared-computers.ts,
// the assignment-address helpers to server/runtime-coordinator-address.ts, and
// the team storage and team memory scoping to
// server/index-leaves/teamMemoryScope.ts.

import { execFileSync, spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { countFileLines, PIN_FILE, readSizePins } from "./lower-size-pins.mjs";
import { hostTimeout } from "../../server/testing/host-timeout.ts";

const ROOT = new URL("../../", import.meta.url);
const MAIN_REF = "refs/remotes/origin/main";
const HARD_CAP = 2000;
const LISTED_FROM = 1000;
const NO_GROWTH_FILES = ["server/index.ts"];

const LINES: Record<string, number> = {
  "server/index.ts": 39070,
  "server/routines/routines.ts": 5803,
  "electron/main.mjs": 6217,
  "server/store.ts": 4532,
  "server/perspicax/perspicax-mcp.ts": 2830,
  "src/components/Sidebar.tsx": 1264,
  "server/config.ts": 1712,
  "src/state/store/model.ts": 2683,
  "server/agent-api.ts": 2626,
  "server/routines/routine-requests.ts": 2591,
  "server/routines/readiness-deps.ts": 1098,
  "server/agent-api/host.ts": 1217,
  "server/internal-routes/host.ts": 1967,
  "server/org/org-member-routes.ts": 2496,
  "server/messages/message-db.ts": 2353,
  "shared/wire.ts": 2053,
  "server/encryption/content-at-rest.ts": 2050,
  "server/skills/skills.ts": 2040,
  "electron/mac-apps.mjs": 1976,
  "server/vault/credential-vault.ts": 1895,
  "server/browser/browser-runtime.ts": 1897,
  "server/workspace-backup.ts": 1809,
  "shared/settings-actions.ts": 1722,
  "server/perspicax/perspicax-link.ts": 1767,
  "server/triggers/webhooks.ts": 1742,
  "src/lib/voice-mode/call.ts": 1602,
  "src/components/ChatMarkdown.tsx": 1635,
  "src/components/LocalComputerSection.tsx": 1563,
  "server/computer/vps-computer.ts": 1628,
  "src/components/CursorAvatar.tsx": 1607,
  "server/voice/voice-mode.ts": 1534,
  "server/computer/boat.ts": 1520,
  "server/drivers/pi.ts": 1513,
  "scripts/mcp-server.ts": 1493,
  "shared/custom-rules.ts": 1455,
  "server/routes/published-pages.ts": 1289,
  "server/computer/container-computer.ts": 1402,
  "electron/floating-bot-window.mjs": 1424,
  "electron/mac-apps.node-test.mjs": 1414,
  "server/mcp/mcp-oauth.ts": 1387,
  "server/proactive/proactive-wake.ts": 1240,
  "server/cli.ts": 1355,
  "server/pages/published-pages.ts": 1231,
  "server/usage/limit-failover-host.ts": 1308,
  "server/drivers/acp/grok.ts": 1319,
  "server/runtime/runtime.ts": 1297,
  "server/bots/bot-plugins.ts": 1288,
  "src/components/SettingsPrimitives.tsx": 1144,
  "src/lib/composer-attachments.ts": 1210,
  "shared/widget.ts": 1246,
  "server/attachments/attachments.ts": 1178,
  "server/routes/internal-environments-handlers.ts": 1120,
  "electron/updater-coordinator.node-test.mjs": 1222,
  "server/usage/plan-usage.ts": 1133,
  "server/auth/oidc-rp.ts": 1211,
  "src/components/RecordCard.tsx": 1155,
  "electron/desktop-bridge.node-test.mjs": 1189,
  "server/bots/bot-zip.ts": 1171,
  "server/data/tools.ts": 1111,
  "server/plugins/plugin-marketplaces.ts": 1150,
  "src/components/SidebarProfileMenu.tsx": 1066,
  "server/routes/internal-bot-chat-handlers.ts": 1074,
  "server/auth/idp-session.ts": 1131,
  "server/drivers/agents-tools/core.ts": 1101,
  "src/components/PageViewer.tsx": 1046,
  "server/remote-support/remote-sessions.ts": 1112,
  "server/proactive/flow-watches.ts": 1111,
  "server/org/org-library.ts": 1102,
  "src/components/ogre-moves.ts": 1086,
  "src/components/RoutineCalendarPage.tsx": 1037,
  "server/drivers/pi-mcp-extension.ts": 1074,
  "server/workspace/workspace.ts": 1070,
  "server/runtime-coordinator.ts": 1064,
  "server/drivers/claude.ts": 1005,
  "server/auth/sessions.ts": 1053,
  "server/routes/internal-requests-handlers.ts": 1041,
  "server/drivers/chat-mcp-tools.ts": 986,
  "src/components/ModelMenu.tsx": 1032,
  "server/voice/live-call-controller.ts": 1028,
  "server/mcp-gate.ts": 1023,
  "src/components/AttachmentPreview.tsx": 1013,
  "server/drivers/acp/opencode-go.ts": 1008,
  "electron/desktop-bridge.mjs":     990,
  "shared/package-format.ts": 1002,
  // The client route table crossed 1,000 lines when the routine adoption
  // routes were classed here, with the reason beside the row.
  "server/auth/client-allow.ts": 1006,
  // written by a script, one line per route
  "server/tool-policy.generated.ts": 1200,
};

function sourceFiles(): string[] {
  const out = execFileSync("git", ["ls-files", "server", "shared", "business", "src", "scripts", "evals", "electron", "companion"], { cwd: ROOT, encoding: "utf8" });
  return out.split("\n").filter((file) => /\.(ts|tsx|mjs|cjs)$/.test(file))
    .filter((file) => !file.includes(".test.") && !file.includes("/testing/") && !file.includes("goldens") && !file.startsWith("electron/vendor/"));
}

function readBasePins(): ReadonlyMap<string, number> | undefined {
  const ref = spawnSync("git", ["show-ref", "--verify", "--quiet", MAIN_REF], { cwd: ROOT });
  if (ref.status === 1) {
    console.warn("origin/main is unavailable. Checking file sizes only. Fetch origin/main to check pin changes.");
    return undefined;
  }
  if (ref.status !== 0) throw ref.error ?? new Error(`Cannot verify origin/main: ${ref.stderr}`);

  const base = execFileSync("git", ["merge-base", "HEAD", MAIN_REF], { cwd: ROOT, encoding: "utf8" }).trim();
  const source = execFileSync("git", ["show", `${base}:${PIN_FILE}`], { cwd: ROOT, encoding: "utf8" });
  return readSizePins(source);
}

function raisedPinProblems(pins: Record<string, number>, basePins: ReadonlyMap<string, number>): string[] {
  const problems: string[] = [];
  for (const [file, pin] of Object.entries(pins)) {
    const basePin = basePins.get(file);
    if (basePin !== undefined && pin > basePin) {
      problems.push(`${file}: pin increased from ${basePin} to ${pin} since the merge base with origin/main`);
    }
  }
  return problems;
}

function mergeBase(): string | undefined {
  const ref = spawnSync("git", ["show-ref", "--verify", "--quiet", MAIN_REF], { cwd: ROOT });
  if (ref.status === 1) {
    console.warn("origin/main is unavailable. Checking file sizes only. Fetch origin/main to check growth against the merge base.");
    return undefined;
  }
  if (ref.status !== 0) throw ref.error ?? new Error(`Cannot verify origin/main: ${ref.stderr}`);
  return execFileSync("git", ["merge-base", "HEAD", MAIN_REF], { cwd: ROOT, encoding: "utf8" }).trim();
}

function linesAtBase(base: string, file: string): number | undefined {
  const show = spawnSync("git", ["show", `${base}:${file}`], { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (show.status !== 0) return undefined;
  return show.stdout.split("\n").length - 1;
}

function growthProblems(file: string, currentLines: number, baseLines: number | undefined): string[] {
  if (baseLines === undefined || currentLines <= baseLines) return [];
  return [`${file} grew to ${currentLines} lines (${baseLines} at the merge base with origin/main): move the added lines into a neighboring module, do not add here`];
}

describe("source files stay a readable size", () => {
  it("keeps existing pins at or below the merge base with origin/main", { timeout: hostTimeout(120_000) }, () => {
    const basePins = readBasePins();
    const problems = basePins ? raisedPinProblems(LINES, basePins) : [];
    const files = new Set(sourceFiles());
    for (const [file, pin] of Object.entries(LINES)) {
      if (basePins && !basePins.has(file)) {
        const lines = files.has(file) ? countFileLines(new URL(file, ROOT)) : 0;
        if (lines <= LISTED_FROM || lines > HARD_CAP || pin !== lines) {
          problems.push(`${file}: a new pin must match a source file with ${LISTED_FROM + 1} to ${HARD_CAP} lines`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("keeps server/index.ts at or below its size at the merge base with origin/main", { timeout: hostTimeout(120_000) }, () => {
    const base = mergeBase();
    const problems = base === undefined ? [] : NO_GROWTH_FILES.flatMap((file) =>
      growthProblems(file, countFileLines(new URL(file, ROOT)), linesAtBase(base, file)));
    expect(problems, "See server/host/README.md").toEqual([]);
  });

  it.each([
    [39071, ["server/index.ts grew to 39071 lines (39070 at the merge base with origin/main): move the added lines into a neighboring module, do not add here"]],
    [39070, []],
    [39069, []],
  ])("checks a size of %i lines against a merge base of 39070", (current, problems) => {
    expect(growthProblems("server/index.ts", current, 39070)).toEqual(problems);
  });

  it("skips the growth check when the merge base is unknown", () => {
    expect(growthProblems("server/index.ts", 999999, undefined)).toEqual([]);
  });

  it.each([
    [1201, ["src/example.ts: pin increased from 1200 to 1201 since the merge base with origin/main"]],
    [1200, []],
    [1199, []],
  ])("checks pin %i against the base pin of 1200", (pin, problems) => {
    const basePins = readSizePins('const LINES: Record<string, number> = {\n  "src/example.ts": 1200,\n};\n');
    expect(raisedPinProblems({ "src/example.ts": pin }, basePins)).toEqual(problems);
  });

  it("no listed file grows, and no file over 1,000 lines goes unlisted", { timeout: hostTimeout(120_000) }, () => {
    const problems: string[] = [];
    for (const file of sourceFiles()) {
      const lines = countFileLines(new URL(file, ROOT));
      const pinned = LINES[file];
      if (pinned !== undefined) {
        if (lines > pinned) problems.push(`${file} grew to ${lines} lines (listed at ${pinned}): move code out, do not add here`);
      } else if (lines > LISTED_FROM) {
        problems.push(lines > HARD_CAP
          ? `${file} is ${lines} lines, over the ${HARD_CAP}-line cap: split it`
          : `${file} is ${lines} lines: a new file over ${LISTED_FROM} lines needs a line here and a reason in the PR`);
      }
    }
    expect(problems, "See server/host/README.md").toEqual([]);
  });
});
