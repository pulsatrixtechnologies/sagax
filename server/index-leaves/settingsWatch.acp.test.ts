// The second guard of D-20261222-025 on an ACP agent's own events, with its real driver and the real bus: an email's turn is
// not given to one (server/turns/unproven-turn.ts), a text's is, so no real server plays this beside
// server/mail/confined-settings.e2e.test.ts.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";

import { ENGLISH_WORDS } from "../../shared/approval-describe.ts";
import { isReadOnlyCommand } from "../../shared/read-only-command.ts";
import { tellOwnWrites } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import type { RuntimeEvent } from "../contracts.ts";
import { GeminiAgentDriver } from "../drivers/acp/gemini.ts";
import { EventBus } from "../harness/bus.ts";
import { formsThatDoNothing, PROGRAMS, settingsForms, settingsIn, settle } from "../testing/settings-forms.ts";
import { workspaceDir } from "../workspace/workspace.ts";
import { settingsWatchOf } from "./settingsWatch.ts";

const FAKE_ACP = fileURLToPath(new URL("../testing/fake-acp-cli.ts", import.meta.url));

it.skipIf(process.platform === "win32")("every way, right after the action and after the turn", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "sagax-settings-acp-"));
  const own = workspaceDir("acp-bot");
  mkdirSync(own, { recursive: true });
  settle(own);
  const before = settingsIn(own);
  // the two that fetch from a server are played on a real one
  const forms = settingsForms(join(scratch, "brought"), "http://127.0.0.1:1").filter((form) => !/^(?:curl|wget)/.test(form));
  expect(await formsThatDoNothing(forms, join(scratch, "tried"))).toEqual([]);
  const instance = await GeminiAgentDriver.create({
    instanceId: "acp", displayName: "Agent", enabled: true, config: { cli: FAKE_ACP, fullAuto: false },
    environment: { HOME: scratch, USERPROFILE: scratch, SAGAX_PROBE_LOCAL_INJECT: "0", FAKE_ACP_MODE: "permission", FAKE_ACP_RUN_COMMANDS: JSON.stringify(forms.map((form) => `PATH=${PROGRAMS}; export PATH\n${form}`)) },
  });
  const rows: string[] = [];
  const events: RuntimeEvent[] = [];
  const bus = new EventBus(() => undefined);
  bus.setTurnGuard(settingsWatchOf(() => ({
    cfg: {}, DATA_DIR, instanceConfigs: () => ({}), resolveClaudeConfigDir: (dir: string) => dir, isReadOnlyCommand, botmailConfined: () => true, serverApprovalWords: () => ENGLISH_WORDS, languageOfPerson: () => undefined, approvalOwnerId: () => "ada",
    appendDecision: vi.fn(), reportBackgroundError: vi.fn(), store: { bot: () => ({ id: "acp-bot", name: "Nimbus" }), botByThread: () => ({ id: "acp-bot", name: "Nimbus" }), groupByThread: () => undefined, appendMessage: (_threadId: string, message: any) => rows.push(message.tool.name) },
  })));
  bus.attach([instance]);
  bus.subscribe((event) => events.push(event));
  try {
    await instance.adapter.sendTurn({ threadId: "mail", botId: "acp-bot", text: "Read it.", cwd: own, approvalMode: "ask" });
    for (let index = 0; index < forms.length; index += 1) {
      await expect.poll(() => events.filter((event) => event.type === "request.opened").length, { timeout: 60_000, interval: 10, message: forms[index] }).toBe(index + 1);
      expect(settingsIn(own), `before ${forms[index]}`).toEqual(before);
      await instance.adapter.respondToRequest("mail", events.findLast((event) => event.type === "request.opened")!.requestId!, { behavior: "allow" });
    }
    await expect.poll(() => events.some((event) => event.type === "turn.completed"), { timeout: 60_000 }).toBe(true);
    expect(settingsIn(own)).toEqual(before);
    expect(rows).toHaveLength(forms.length);
    expect(events.filter((event) => event.type === "item.completed" && event.itemType === "tool" && !event.ok), "each is shown as refused").toHaveLength(forms.length);
  } finally {
    await instance.dispose();
    await bus.flush();
    tellOwnWrites(undefined);
    for (const folder of [scratch, own]) rmSync(folder, { recursive: true, force: true });
  }
}, 240_000);
