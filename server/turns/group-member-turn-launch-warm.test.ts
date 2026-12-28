import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { START_WARM_MS } from "../sandbox/sandbox-stdio-mcp.ts";
import { stdioMcpWarmUnattended } from "../sandbox/stdio-mcp-warm-unattended.ts";

const here = dirname(fileURLToPath(import.meta.url));
const launchSrc = readFileSync(join(here, "group-member-turn-launch.ts"), "utf8");

describe("room launch warm budget (#6000)", () => {
  it("a room routine is unattended at the launch site and uses the full warm budget", () => {
    // Mirror group-member-turn-launch.ts: a room routine has no ctx.opts.
    const unattended = stdioMcpWarmUnattended({
      automationSource: undefined,
      unattended: undefined,
      peerAsk: undefined,
      roomRoutine: true,
    });
    expect(unattended).toBe(true);
    expect(START_WARM_MS).toBeGreaterThan(1_500);
    // Regression: the launch must pass ctx.roomRoutine into the helper.
    expect(launchSrc).toMatch(/stdioMcpWarmUnattended\(\{/);
    expect(launchSrc).toMatch(/roomRoutine:\s*ctx\.roomRoutine/);
    expect(launchSrc).toMatch(/deadlineAt/);
  });
});

it("routes room routines through the first-call claim before preparing the Local VM", () => {
  const vm = launchSrc.slice(launchSrc.indexOf('if (readyBot.computer === "vm")'), launchSrc.indexOf("await buildRoomMemberPrompt"));
  expect(vm).toContain("if (unattended)");
  expect(vm).toContain("autoVmClaims.set(threadId");
  expect(vm).toContain("claim: async");
});
