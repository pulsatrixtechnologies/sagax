import { REGISTRY_DB } from "./bots/bot-registry.ts";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";

it("preserves conversations and scheduled work when deletion cannot save, then safely retries", async () => {
  const fixture = await launchVerificationServer();
  const { url, dataDir, logPath } = fixture.info;
  const botsFile = join(dataDir, REGISTRY_DB);
  const retainedBotsFile = join(dataDir, "bots.before-delete-fixture.db");
  let faultInstalled = false;
  let blocker: DatabaseSync | undefined;
  const evidence: unknown[] = [{ fixture: fixture.info }];
  const api = async (method: string, path: string, body?: unknown, expected = 200) => {
    const response = await fetch(url + path, { method, headers: { "content-type": "application/json", origin: url },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10_000) });
    const result = await response.json() as any;
    expect(response.status, `${method} ${path}: ${JSON.stringify(result)}`).toBe(expected);
    return result;
  };
  const control = async (...args: string[]) => {
    const result = await runControlOmb([...args, "--url", url]) as any;
    evidence.push({ command: args, result });
    return result;
  };
  const restoreBotsFile = () => {
    if (blocker) {
      try { blocker.exec("ROLLBACK"); } catch { /* the transaction may already be closed */ }
      blocker.close();
      blocker = undefined;
    }
    if (faultInstalled) {
      rmdirSync(botsFile); // Only the empty fixture directory installed below.
      faultInstalled = false;
    }
    if (existsSync(retainedBotsFile)) renameSync(retainedBotsFile, botsFile);
  };
  const schedules = async () => ({
    routines: (await api("GET", "/api/routines")).routines,
    webhooks: (await api("GET", "/api/webhooks")).webhooks,
    calls: (await api("GET", "/api/calendar-calls")).calls,
  });
  const scheduleDiskHashes = () => Object.fromEntries(["routines.json", "webhooks.json", "calendar-calls.json"].map(name =>
    [name, createHash("sha256").update(readFileSync(join(dataDir, name))).digest("hex")]));
  try {
    const bot = (await control("new-bot", "--name", "Deletion failure fixture")).bot;
    const guest = (await control("new-bot", "--name", "Surviving fixture guest")).bot;
    await control("send", "--bot", bot.id, "--text", "Keep this fixture conversation until deletion is saved.");
    expect(await control("wait", "--bot", bot.id, "--timeout", "30")).toMatchObject({ status: "settled" });
    const beforeMessages = (await control("messages", "--bot", bot.id, "--limit", "20")).messages;
    const later = Date.now() + 86_400_000;
    const { routine } = await api("POST", "/api/routines", { name: "Retain this routine", botId: bot.id,
      prompt: "Prepare the fixture report.", enabled: true, schedule: { type: "interval", everyMinutes: 60, anchorAt: later } }, 201);
    // The webhook's one-time credential is deliberately not retained in evidence.
    const { webhook } = await api("POST", "/api/webhooks", { name: "Retain this webhook", botId: bot.id,
      prompt: "Summarize the fixture event.", enabled: true }, 201);
    const { call: solo } = await api("POST", "/api/calendar-calls", { name: "Retain this solo call", botIds: [bot.id],
      schedule: { type: "once", at: later }, durationMinutes: 10 }, 201);
    const { call: shared } = await api("POST", "/api/calendar-calls", { name: "Retain this shared call", botIds: [bot.id, guest.id],
      schedule: { type: "once", at: later }, durationMinutes: 10 }, 201);
    const before = await schedules();
    expect(before.routines.find((item: any) => item.id === routine.id)?.enabled).toBe(true);
    expect(before.webhooks.find((item: any) => item.id === webhook.id)?.enabled).toBe(true);
    const beforeBot = (await api("GET", "/api/bots?messages=0")).bots.find((item: any) => item.id === bot.id);
    const beforeDisk = scheduleDiskHashes();
    const originalBots = readFileSync(botsFile);

    // The save must fail on the real filesystem and leave the bot in place,
    // without a production fault hook. POSIX can rename an open database, so
    // the replacement target is a directory and the save refuses it. Windows
    // will not rename a database this server still has open, so this test
    // holds the write lock instead: the server's own immediate transaction
    // then fails and the bot stays.
    if (process.platform === "win32") {
      blocker = new DatabaseSync(botsFile);
      blocker.exec("BEGIN IMMEDIATE");
    } else {
      renameSync(botsFile, retainedBotsFile);
      mkdirSync(botsFile);
      faultInstalled = true;
    }
    const failure = await api("DELETE", `/api/bots/${bot.id}`, undefined, 500);
    expect(failure.error).toBeTruthy();
    expect((await api("GET", "/api/bots?messages=0")).bots.find((item: any) => item.id === bot.id)).toEqual(beforeBot);
    expect((await control("messages", "--bot", bot.id, "--limit", "20")).messages).toEqual(beforeMessages);
    const afterFailure = await schedules();
    expect(afterFailure).toEqual(before);
    expect(scheduleDiskHashes()).toEqual(beforeDisk);
    expect(readFileSync(process.platform === "win32" ? botsFile : retainedBotsFile)).toEqual(originalBots);
    evidence.push({ failedDelete: failure, before, afterFailure, diskUnchanged: true, conversationUnchanged: true });

    restoreBotsFile();
    expect(await api("DELETE", `/api/bots/${bot.id}`)).toEqual({ ok: true });
    const bots = (await api("GET", "/api/bots?messages=0")).bots;
    expect(bots.some((item: any) => item.id === bot.id)).toBe(false);
    expect(bots.some((item: any) => item.id === guest.id)).toBe(true);
    const afterRetry = await schedules();
    expect(afterRetry.routines.find((item: any) => item.id === routine.id)).toMatchObject({ enabled: false, nextRunAt: null });
    expect(afterRetry.webhooks.find((item: any) => item.id === webhook.id)).toMatchObject({ enabled: false });
    expect(afterRetry.calls.some((item: any) => item.id === solo.id)).toBe(false);
    expect(afterRetry.calls.find((item: any) => item.id === shared.id)?.botIds).toEqual([guest.id]);
    evidence.push({ retryApplied: true, afterRetry, survivingGuest: guest.id });
  } finally {
    restoreBotsFile();
    await fixture.close();
    const evidencePath = `${logPath}.bot-deletion-write-failure.json`;
    writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    expect(existsSync(dataDir)).toBe(false);
    console.info(JSON.stringify({ evidencePath, logPath, fixtureRemoved: true }));
  }
}, 60_000);
