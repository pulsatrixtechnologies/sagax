import { expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDesktopCrashRecorder } from "./desktop-crash-log.mjs";
import { buildDiagnosticsReport, formatDesktopCrashRecord, installDesktopStallMonitor } from "./diagnostics.mjs";

function monitor(record = vi.fn()) {
  const app = new EventEmitter(), powerMonitor = new EventEmitter();
  let time = 0, active = false;
  const stop = installDesktopStallMonitor({
    app, powerMonitor, record, focused: () => active,
    now: () => time, cpu: () => time / 2,
  });
  return {
    record, stop, powerMonitor,
    focus(value) {
      active = value;
      app.emit(value ? "browser-window-focus" : "browser-window-blur");
    },
    block(ms) { time += ms; },
    tick(ms) {
      time += ms;
      vi.advanceTimersByTime(1000);
    },
  };
}

it("exports one timestamped line for a late heartbeat without window details", ({ onTestFinished }) => {
  vi.useFakeTimers();
  onTestFinished(() => vi.useRealTimers());
  const logDir = fs.mkdtempSync(join(tmpdir(), "desktop-stalls-"));
  onTestFinished(() => fs.rmSync(logDir, { recursive: true, force: true }));
  const logFile = join(logDir, "desktop-crashes.log");
  const m = monitor(createDesktopCrashRecorder({
    fs, platform: process.platform, logDir, logFile, maxBytes: 4096, formatRecord: formatDesktopCrashRecord,
  }));
  m.focus(true);
  m.focus(true);
  m.tick(1999);
  m.tick(4500);
  m.tick(1000);
  m.stop();
  const report = buildDiagnosticsReport({ desktopLogTail: fs.readFileSync(logFile, "utf8") });
  expect(report.match(/.*event=main-stall.*/g)).toEqual([
    `[${new Date(Date.now() - 1000).toISOString()}] event=main-stall ms=3500 cpuMs=2250`,
  ]);
});

it("ignores background, sleep and lock time even when resume precedes unlock", ({ onTestFinished }) => {
  vi.useFakeTimers();
  onTestFinished(() => vi.useRealTimers());
  const m = monitor();
  m.tick(4000);
  m.focus(true);
  m.powerMonitor.emit("lock-screen");
  m.powerMonitor.emit("suspend");
  m.powerMonitor.emit("resume");
  m.focus(true);
  m.tick(5000);
  m.powerMonitor.emit("unlock-screen");
  m.tick(2000);
  m.focus(false);
  m.tick(3000);
  m.stop();
  m.focus(true);
  expect(vi.getTimerCount()).toBe(0);
  expect(m.record.mock.calls).toEqual([[{ kind: "stall", ms: 1000, cpuMs: 1000 }]]);
});

it("skips long standby gaps and bounds repeated events per hour", ({ onTestFinished }) => {
  vi.useFakeTimers();
  onTestFinished(() => vi.useRealTimers());
  const m = monitor();
  m.focus(true);
  m.tick(700000);
  expect(m.record).not.toHaveBeenCalled();
  for (let i = 0; i < 25; i++) m.tick(3000);
  expect(m.record).toHaveBeenCalledTimes(20);
  m.tick(3600000);
  m.tick(3000);
  expect(m.record).toHaveBeenCalledTimes(21);
  m.stop();
});

it("keeps the final delay when blur arrives before the next timer", ({ onTestFinished }) => {
  vi.useFakeTimers();
  onTestFinished(() => vi.useRealTimers());
  const m = monitor();
  m.focus(true);
  m.block(4000);
  m.focus(false);
  m.tick(3000);
  m.focus(true);
  m.tick(1000);
  m.stop();
  expect(m.record.mock.calls).toEqual([[{ kind: "stall", ms: 3000, cpuMs: 2000 }]]);
});

it("rejects nonnumeric stall details", () => {
  expect(formatDesktopCrashRecord({ kind: "stall", ms: "private", cpuMs: 2 })).toBeNull();
  expect(formatDesktopCrashRecord({ kind: "stall", ms: 1234, cpuMs: "private" })).toBeNull();
});
