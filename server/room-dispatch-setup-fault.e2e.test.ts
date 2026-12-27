// A room turn whose dispatch fails must leave the bot and the room free for
// the next message, even when the failure row itself cannot be saved (#10558,
// upstream audit item 4). The faults are one-shot marker-file faults inside
// the fixture server (server/testing/dispatch-setup-faults.mjs): the first
// adapter.sendTurn throws synchronously, and the first failed-turn activity
// row throws when appended. Neither fault may strand the room.
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

import { launchVerificationServer, type VerificationServer } from "../scripts/verification-server.ts";
import { hostTimeout } from "./testing/host-timeout.ts";

type Row = { kind?: string; role?: string; tool?: { name?: string; ok?: boolean } };
type Reply = { status: number; body: {
  bot?: { id: string };
  group?: { id: string };
  bots?: Array<{ id: string; busy?: boolean; messages?: Row[] }>;
  groups?: Array<{ id: string; working?: boolean; messages?: Row[] }>;
  instances?: Array<{ instanceId: string; models?: { default?: string } }>;
} };

async function api(fixture: VerificationServer, method: string, path: string, body?: unknown): Promise<Reply> {
  const response = await fetch(`${fixture.info.url}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as Reply["body"] };
}

it("releases the room and takes the next turn when a dispatch failure cannot be recorded", async () => {
  const fixture = await launchVerificationServer({ ...process.env, SAGAX_TEST_DISPATCH_SETUP_FAULTS: "1" });
  try {
    const { dataDir } = fixture.info;
    const created = await api(fixture, "POST", "/api/bots", { name: "Dispatch fault" });
    expect(created.status).toBe(201);
    const botId = created.body.bot?.id ?? "";
    expect(botId).not.toBe("");
    const room = await api(fixture, "POST", "/api/groups", {
      name: "Dispatch fault room",
      memberIds: [botId],
      setup: { bulletin: "", defaultResponder: { kind: "member", botId } },
    });
    expect(room.status).toBe(201);
    const groupId = room.body.group?.id ?? "";
    const roomState = async () => (await api(fixture, "GET", "/api/bots?messages=40")).body.groups?.find((candidate) => candidate.id === groupId);
    const botBusy = async () => (await api(fixture, "GET", "/api/bots?messages=0")).body.bots?.find((candidate) => candidate.id === botId)?.busy;
    const failedRows = async () => ((await roomState())?.messages ?? []).filter((row) => row.kind === "activity" && (row.tool?.name ?? "").startsWith("error:")).length;
    const arm = (name: string) => writeFileSync(join(dataDir, name), "arm");
    rmSync(fixture.fixtureDumpPath, { force: true });
    arm("dispatch-fault-sendturn-sync");
    arm("dispatch-fault-failure-row");

    expect((await api(fixture, "POST", `/api/groups/${groupId}/messages`, { text: "fall over now" })).status).toBe(202);
    // The turn ends, the bot and the room are free again, and no provider
    // turn ran (the failure arrived before any engine launch).
    await expect.poll(botBusy, { timeout: hostTimeout(20_000) }).toBe(false);
    await expect.poll(async () => (await roomState())?.working, { timeout: hostTimeout(20_000) }).toBe(false);
    expect(existsSync(fixture.fixtureDumpPath)).toBe(false);
    // The failure row could not be saved; the room is still free.
    expect(await failedRows()).toBe(0);

    // The next message goes through on a clean dispatch.
    expect((await api(fixture, "POST", `/api/groups/${groupId}/messages`, { text: "please continue" })).status).toBe(202);
    await expect.poll(() => existsSync(fixture.fixtureDumpPath), { timeout: hostTimeout(20_000) }).toBe(true);
    await expect.poll(async () => ((await roomState())?.messages ?? []).some((row) => row.kind !== "activity" && row.role === "bot"), { timeout: hostTimeout(20_000) }).toBe(true);
  } finally {
    await fixture.close();
  }
}, hostTimeout(120_000));