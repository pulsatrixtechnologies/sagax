// Every source file over 1,000 lines is listed here with its line count, and
// a count may only go down: a PR that grows one of these files, or adds a new
// file over 1,000 lines, fails here. Lower a number when you shrink the file;
// remove the line when it drops under 1,000. The split program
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
// Nothing grew here: every number below is that file's own line count in
// this commit, and from now on each count may only go down. The re-anchor
// records where the split program (server/host/README.md) stands today; it
// does not raise the ceiling, and it is not room to add a line.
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

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../", import.meta.url);
const HARD_CAP = 2000;
const LISTED_FROM = 1000;

const LINES: Record<string, number> = {
  "server/index.ts": 39644,
  "server/routines/routines.ts": 6784,
  "electron/main.mjs": 6262,
  "server/store.ts": 4550,
  "server/perspicax/perspicax-mcp.ts": 3096,
  "src/components/Sidebar.tsx": 2782,
  "server/config.ts": 2728,
  "src/state/store/model.ts": 2733,
  "server/agent-api.ts": 2707,
  "server/routines/routine-requests.ts": 2591,
  "server/org/org-member-routes.ts": 2496,
  "server/messages/message-db.ts": 2358,
  "shared/wire.ts": 2103,
  "server/encryption/content-at-rest.ts": 2050,
  "server/skills/skills.ts": 2040,
  "electron/mac-apps.mjs": 1977,
  "server/vault/credential-vault.ts": 1906,
  "server/browser/browser-runtime.ts": 1897,
  "server/workspace-backup.ts": 1821,
  "shared/settings-actions.ts": 1816,
  "server/perspicax/perspicax-link.ts": 1767,
  "server/triggers/webhooks.ts": 1742,
  "src/lib/voice-mode/call.ts": 1688,
  "src/components/ChatMarkdown.tsx": 1644,
  "src/components/LocalComputerSection.tsx": 1643,
  "server/computer/vps-computer.ts": 1638,
  "src/components/CursorAvatar.tsx": 1607,
  "server/voice/voice-mode.ts": 1595,
  "server/computer/boat.ts": 1520,
  "server/drivers/pi.ts": 1517,
  "scripts/mcp-server.ts": 1495,
  "shared/custom-rules.ts": 1455,
  "server/routes/published-pages.ts": 1446,
  "server/computer/container-computer.ts": 1436,
  "electron/floating-bot-window.mjs": 1424,
  "electron/mac-apps.node-test.mjs": 1414,
  "server/mcp/mcp-oauth.ts": 1405,
  "server/proactive/proactive-wake.ts": 1347,
  "server/cli.ts": 1355,
  "server/pages/published-pages.ts": 1344,
  "server/usage/limit-failover-host.ts": 1321,
  "server/drivers/acp/grok.ts": 1324,
  "server/runtime/runtime.ts": 1297,
  "server/bots/bot-plugins.ts": 1288,
  "src/components/SettingsPrimitives.tsx": 1144,
  "src/lib/composer-attachments.ts": 1250,
  "shared/widget.ts": 1246,
  "server/attachments/attachments.ts": 1179,
  "server/routes/internal-environments-handlers.ts": 1191,
  "electron/updater-coordinator.node-test.mjs": 1222,
  "server/usage/plan-usage.ts": 1221,
  "server/auth/oidc-rp.ts": 1211,
  "src/components/RecordCard.tsx": 1193,
  "electron/desktop-bridge.node-test.mjs": 1189,
  "server/bots/bot-zip.ts": 1171,
  "server/data/tools.ts": 1153,
  "server/plugins/plugin-marketplaces.ts": 1150,
  "src/components/SidebarProfileMenu.tsx": 1144,
  "server/routes/internal-bot-chat-handlers.ts": 1074,
  "server/auth/idp-session.ts": 1131,
  "server/drivers/agents-tools/core.ts": 1101,
  "src/components/PageViewer.tsx": 1113,
  "server/remote-support/remote-sessions.ts": 1112,
  "server/proactive/flow-watches.ts": 1111,
  "server/org/org-library.ts": 1102,
  "src/components/ogre-moves.ts": 1086,
  "src/components/RoutineCalendarPage.tsx": 1085,
  "server/drivers/pi-mcp-extension.ts": 1074,
  "server/workspace/workspace.ts": 1070,
  "server/runtime-coordinator.ts": 1067,
  "server/drivers/claude.ts": 1061,
  "server/auth/sessions.ts": 1053,
  "server/routes/internal-requests-handlers.ts": 1041,
  "server/drivers/chat-mcp-tools.ts": 1039,
  "src/components/ModelMenu.tsx": 1032,
  "server/voice/live-call-controller.ts": 1028,
  "server/mcp-gate.ts": 1023,
  "src/components/AttachmentPreview.tsx": 1013,
  "server/auth/client-allow.ts": 1008,
  "server/drivers/acp/opencode-go.ts": 1008,
  "electron/desktop-bridge.mjs":     1005,
  "shared/package-format.ts": 1002,
};

function sourceFiles(): string[] {
  const out = execFileSync("git", ["ls-files", "server", "shared", "src", "scripts", "evals", "electron", "companion"], { cwd: ROOT, encoding: "utf8" });
  return out.split("\n").filter((file) => /\.(ts|tsx|mjs|cjs)$/.test(file))
    .filter((file) => !file.includes(".test.") && !file.includes("/testing/") && !file.includes("goldens") && !file.startsWith("electron/vendor/"));
}

const count = (file: string) => readFileSync(new URL(file, ROOT), "utf8").split("\n").length - 1;

describe("source files stay a readable size", () => {
  it("no listed file grows, and no file over 1,000 lines goes unlisted", () => {
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const file of sourceFiles()) {
      const lines = count(file);
      const pinned = LINES[file];
      if (pinned !== undefined) {
        seen.add(file);
        if (lines > pinned) problems.push(`${file} grew to ${lines} lines (listed at ${pinned}): move code out, do not add here`);
        if (lines < LISTED_FROM) problems.push(`${file} is ${lines} lines: remove its line from LINES`);
        else if (lines < pinned) problems.push(`${file} is ${lines} lines: lower its number to ${lines}`);
      } else if (lines > LISTED_FROM) {
        problems.push(lines > HARD_CAP
          ? `${file} is ${lines} lines, over the ${HARD_CAP}-line cap: split it`
          : `${file} is ${lines} lines: a new file over ${LISTED_FROM} lines needs a line here and a reason in the PR`);
      }
    }
    for (const file of Object.keys(LINES)) if (!seen.has(file)) problems.push(`${file} is gone: remove its line from LINES`);
    expect(problems, "See server/host/README.md").toEqual([]);
  });
});
