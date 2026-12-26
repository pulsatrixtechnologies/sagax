import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  LID_BUNDLE_FILE,
  LID_MARKER_FILE,
  LidHandoffError,
  handoffOnLidChange,
  listPendingLidHandoffs,
  lidHandoffRoot,
  observeSimulatedDevice,
  readLidHandoff,
  writeLidHandoff,
  type DeviceWork,
  type SimulatedDevice,
} from "./lid-handoff.ts";

const WRITTEN_AT = "2026-04-04T15:00:00.000Z";
const now = () => new Date(WRITTEN_AT);

function sampleWork(partialResult = "Draft of the weekly note, stopped mid-sentence"): DeviceWork {
  return {
    turnId: "turn-14",
    threadId: "thread-9",
    partialResult,
    workspaceFiles: [
      { path: "notes/weekly.txt", text: "Week of the maple desk\n" },
      { path: "notes/queue.txt", text: "finish the note\n" },
    ],
    jobQueue: [
      { id: "job-1", kind: "turn", summary: "Finish the weekly note" },
      { id: "job-2", kind: "follow-up", summary: "Send the note to the desk channel" },
    ],
  };
}

function device(lid: "open" | "closed" = "open", work: DeviceWork | null = sampleWork()): SimulatedDevice {
  return { computerId: "desk-7", lid, work };
}

describe("lid close handoff", () => {
  let dataDir: string;
  let root: string;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "lid-handoff-"));
    root = lidHandoffRoot(dataDir);
  });

  afterEach(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("closing the lid on a simulated device writes the bundle and the resume marker", () => {
    const desk = device("open");
    const open = observeSimulatedDevice(desk, "open", root, now);
    expect(open.wrote).toBe(false);
    expect(listPendingLidHandoffs(root)).toEqual([]);

    desk.lid = "closed";
    const closed = observeSimulatedDevice(desk, "open", root, now);

    expect(closed.wrote).toBe(true);
    expect(closed.directory).toBeTruthy();
    const directory = closed.directory!;
    const bundleOnDisk = JSON.parse(readFileSync(join(directory, LID_BUNDLE_FILE), "utf8")) as {
      partialResult: string;
      jobQueue: Array<{ id: string; summary: string }>;
      workspaceFiles: Array<{ path: string; bytes: number }>;
      writtenAt: string;
      reason: string;
    };
    const markerOnDisk = JSON.parse(readFileSync(join(directory, LID_MARKER_FILE), "utf8")) as {
      status: string;
      turnId: string;
      threadId: string;
      computerId: string;
      writtenAt: string;
    };
    expect(bundleOnDisk.reason).toBe("lid-close");
    expect(bundleOnDisk.writtenAt).toBe(WRITTEN_AT);
    expect(bundleOnDisk.partialResult).toBe("Draft of the weekly note, stopped mid-sentence");
    expect(bundleOnDisk.jobQueue).toEqual([
      { id: "job-1", kind: "turn", summary: "Finish the weekly note" },
      { id: "job-2", kind: "follow-up", summary: "Send the note to the desk channel" },
    ]);
    expect(bundleOnDisk.workspaceFiles).toEqual([
      { path: "notes/weekly.txt", bytes: Buffer.byteLength("Week of the maple desk\n", "utf8") },
      { path: "notes/queue.txt", bytes: Buffer.byteLength("finish the note\n", "utf8") },
    ]);
    expect(readFileSync(join(directory, "workspace", "notes", "weekly.txt"), "utf8")).toBe("Week of the maple desk\n");
    expect(readFileSync(join(directory, "workspace", "notes", "queue.txt"), "utf8")).toBe("finish the note\n");
    expect(markerOnDisk).toMatchObject({
      status: "pending",
      reason: "lid-close",
      computerId: "desk-7",
      turnId: "turn-14",
      threadId: "thread-9",
      writtenAt: WRITTEN_AT,
    });

    desk.work!.jobQueue[0]!.summary = "changed after the snapshot";
    desk.work!.partialResult = "changed after the snapshot";
    const read = readLidHandoff(directory);
    expect(read?.bundle.partialResult).toBe("Draft of the weekly note, stopped mid-sentence");
    expect(read?.bundle.jobQueue[0]?.summary).toBe("Finish the weekly note");
    expect(read?.workspace).toEqual(sampleWork().workspaceFiles);
    expect(listPendingLidHandoffs(root)).toEqual([directory]);
    expect(readdirSync(join(root, "desk-7"))).toEqual(["turn-14"]);
  });

  it("keeps the first bundle while the lid stays closed, and refreshes it on the next close", () => {
    const desk = device("closed");
    const first = observeSimulatedDevice(desk, "open", root, now);
    const again = observeSimulatedDevice(desk, "closed", root, now);
    expect(again.wrote).toBe(false);
    expect(readLidHandoff(first.directory!)?.bundle.partialResult).toBe(sampleWork().partialResult);

    desk.lid = "open";
    const opened = observeSimulatedDevice(desk, "closed", root, now);
    expect(opened.wrote).toBe(false);
    expect(readLidHandoff(first.directory!)).not.toBeNull();

    desk.lid = "closed";
    desk.work = sampleWork("Picked up after the lid opened");
    const second = observeSimulatedDevice(desk, "open", root, () => new Date("2026-04-04T16:00:00.000Z"));
    expect(second.wrote).toBe(true);
    expect(readLidHandoff(second.directory!)?.bundle.partialResult).toBe("Picked up after the lid opened");
    expect(readLidHandoff(second.directory!)?.marker.writtenAt).toBe("2026-04-04T16:00:00.000Z");
  });

  it("writes nothing when the device is idle or the lid is not a close", () => {
    const idle = device("closed", null);
    expect(observeSimulatedDevice(idle, "open", root, now).wrote).toBe(false);
    const unknown = handoffOnLidChange({
      previous: "open",
      sensor: { read: () => "unknown" },
      computerId: "desk-7",
      work: sampleWork(),
      handoffRoot: root,
      now,
    });
    expect(unknown).toMatchObject({ lid: "unknown", wrote: false, directory: null });
    expect(listPendingLidHandoffs(root)).toEqual([]);
  });

  it("refuses a workspace path that leaves the handoff and publishes nothing", () => {
    const desk = device("closed", sampleWork());
    desk.work!.workspaceFiles = [{ path: "../outside.txt", text: "no" }];
    let caught: unknown;
    try {
      observeSimulatedDevice(desk, "open", root, now);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(LidHandoffError);
    expect((caught as LidHandoffError).code).toBe("unsafe-path");
    expect(listPendingLidHandoffs(root)).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("keeps the marker private to the owner of the handoff", () => {
    const closed = observeSimulatedDevice(device("closed"), "open", root, now);
    expect(lstatSync(closed.markerPath!).mode & 0o777).toBe(0o600);
    expect(lstatSync(closed.bundlePath!).mode & 0o777).toBe(0o600);
    // The folders too: their names are a computer, a turn and file names.
    const turn = closed.directory!;
    for (const folder of [root, join(root, "desk-7"), turn, join(turn, "workspace"), join(turn, "workspace", "notes")]) {
      expect(lstatSync(folder).mode & 0o777, folder).toBe(0o700);
    }
  });

  it("records the person, the bot, the sleep and where each file goes back", () => {
    const returns = [
      { path: "notes/weekly.txt", to: "/Users/ada/one/README.md" },
      { path: "notes/queue.txt", to: "C:\\work\\résumé.txt", encoding: "base64" as const, sent: true as const },
    ];
    const written = writeLidHandoff({ computerId: "desk-7", work: sampleWork(), handoffRoot: root, now, person: "pr_ada", botId: "bot-1", sequence: 4, returns });
    const read = readLidHandoff(written.directory)!;
    expect(read.bundle).toMatchObject({ person: "pr_ada", botId: "bot-1", sequence: 4, returns });
    expect(read.marker).toMatchObject({ person: "pr_ada", botId: "bot-1", sequence: 4 });
  });

  it("refuses a return list that misses a file, names one twice, or holds a path no computer takes", () => {
    const ok = { path: "notes/weekly.txt", to: "/work/a.txt" };
    const other = { path: "notes/queue.txt", to: "/work/b.txt" };
    for (const returns of [
      [ok],
      [ok, ok],
      [ok, other, { path: "notes/else.txt", to: "/work/c.txt" }],
      [ok, { ...other, to: "" }],
      [ok, { ...other, to: "/work/a\0b.txt" }],
      [ok, { ...other, to: "x".repeat(4097) }],
      [ok, { ...other, encoding: "hex" as never }],
    ]) {
      expect(() => writeLidHandoff({ computerId: "desk-7", work: sampleWork(), handoffRoot: root, now, returns })).toThrow(LidHandoffError);
    }
    expect(() => writeLidHandoff({ computerId: "desk-7", work: sampleWork(), handoffRoot: root, now, sequence: 0 })).toThrow(LidHandoffError);
    expect(listPendingLidHandoffs(root)).toEqual([]);
  });

  it("does not read a bundle whose marker names another person, bot or sleep", () => {
    const written = writeLidHandoff({ computerId: "desk-7", work: sampleWork(), handoffRoot: root, now, person: "pr_ada", botId: "bot-1", sequence: 4 });
    const marker = JSON.parse(readFileSync(written.markerPath, "utf8")) as Record<string, unknown>;
    for (const change of [{ person: "pr_bob" }, { botId: "bot-2" }, { sequence: 5 }]) {
      writeFileSync(written.markerPath, JSON.stringify({ ...marker, ...change }));
      expect(() => readLidHandoff(written.directory)).toThrow(LidHandoffError);
      expect(listPendingLidHandoffs(root)).toEqual([]);
    }
    writeFileSync(written.markerPath, JSON.stringify(marker));
    expect(listPendingLidHandoffs(root)).toEqual([written.directory]);
  });
});
