import { describe, expect, it } from "vitest";

import { botRecoveryBackups } from "../bots/bot-runtime-settings.ts";
import type { AutoEngine } from "../models/model-auto.ts";
import { pickLimitBackup, type LimitCandidate } from "../usage/limit-failover.ts";
import { remoteLimitCandidates } from "../usage/peer-limit-resends.ts";
import { createLimitCandidatesNow } from "./limitCandidatesNow.ts";

const backup = { instanceId: "apiBackup", model: "local-model" };
const networkBackup = { instanceId: backup.instanceId, model: "network-model" };
const engines: AutoEngine[] = [{
  instanceId: backup.instanceId,
  driverKind: "openai-compat",
  displayName: "API backup",
  models: { default: backup.model, options: [] },
  unranked: [
    { id: backup.model, label: "Local model", local: true },
    { id: "other-local-model", label: "Other local model", local: true },
    { id: networkBackup.model, label: "Network model", localNetwork: true },
    { id: "custom-model", label: "Custom model" },
  ],
}];

function readPool(enabled: boolean, selection = backup): LimitCandidate[] {
  const bot = { automaticRecovery: { enabled, backup: selection } };
  return createLimitCandidatesNow(() => ({
    store: { projectBotForTask: () => bot },
    cloudGuestDriven: () => false,
    botmailConfined: () => false,
    autoEnginesFor: () => engines,
    botRecoveryBackups,
    registry: new Map(),
    cfg: {},
  }))("bot-1", "thread-1", undefined);
}

describe("usage-limit candidates for local models", () => {
  it.each([backup, networkBackup])("includes only the local model chosen in recovery settings ($model)", (selection) => {
    const candidates = readPool(true, selection);
    expect(candidates[0]?.models).toEqual([selection.model]);
    expect(remoteLimitCandidates(candidates)).toEqual([]);
    expect(pickLimitBackup({
      from: { instanceId: "apiPrimary", driverKind: "openai-compat" },
      preferred: [selection],
      candidates,
      blocked: () => false,
      config: () => undefined,
    })).toEqual(selection);
  });

  it.each([
    { enabled: false, model: backup.model },
    { enabled: false, model: networkBackup.model },
    { enabled: true, model: "missing-model" },
    { enabled: true, model: "custom-model" },
  ])("excludes unavailable or unselected local models ($enabled, $model)", ({ enabled, model }) => {
    expect(readPool(enabled, { ...backup, model })[0]?.models).toEqual([]);
  });
});
