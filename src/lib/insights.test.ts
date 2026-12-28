import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureInsights, resetInsightsForTest, trackActionTaken, trackAnswerCopied, trackAnswerShared, trackFeatureUsed } from "./insights";

const sent = (): Array<{ url: string; body: unknown }> =>
  vi.mocked(globalThis.fetch).mock.calls.map(([url, init]) => ({
    url: String(url),
    body: JSON.parse(String((init as RequestInit).body)),
  }));

beforeEach(() => {
  vi.useFakeTimers();
  resetInsightsForTest();
  vi.stubGlobal("fetch", vi.fn(async () => undefined as unknown as Response));
});

afterEach(() => {
  resetInsightsForTest();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the insights client sends nothing while the flag is off", () => {
  it("queues and sends nothing when the config has no productInsights", async () => {
    configureInsights({ features: {} });
    trackFeatureUsed("settings");
    trackAnswerCopied();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("empties the queue when the flag turns off", () => {
    configureInsights({ features: { productInsights: true } });
    trackFeatureUsed("voice");
    configureInsights({ features: {} });
    void vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends nothing that was noted while the flag was off, after it turns on", async () => {
    configureInsights({ features: { productInsights: false } });
    trackFeatureUsed("settings");
    trackAnswerCopied();
    configureInsights({ features: { productInsights: true } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the insights client sends the catalog batch", () => {
  it("sends a feature use with the surface, the version and the name only", async () => {
    configureInsights({ features: { productInsights: true } });
    trackFeatureUsed("plugins");
    await vi.advanceTimersByTimeAsync(30_000);
    const calls = sent();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/api/insights/events");
    const events = (calls[0]!.body as { events: Array<Record<string, unknown>> }).events;
    expect(events).toHaveLength(1);
    expect(events[0]!.n).toBe("feature.used");
    expect(events[0]!.d).toEqual({ name: "plugins" });
    expect(typeof events[0]!.s).toBe("string");
    expect(typeof events[0]!.v).toBe("string");
    // no person, no thread, no text, no time on the wire
    expect(Object.keys(events[0]!).sort()).toEqual(["d", "n", "s", "v"]);
  });

  it("sends a shared answer and a taken action with no payload at all", async () => {
    configureInsights({ features: { productInsights: true } });
    trackAnswerShared();
    trackActionTaken();
    await vi.advanceTimersByTimeAsync(30_000);
    const events = (sent()[0]!.body as { events: Array<Record<string, unknown>> }).events;
    expect(events.map((event) => event.n)).toEqual(["answer.shared", "action.taken"]);
    for (const event of events) {
      expect(event.d).toBeUndefined();
      // the count only: no text, no thread, no person, no time on the wire
      expect(Object.keys(event).sort()).toEqual(["n", "s", "v"]);
    }
  });

  it("notes a share and an action once per page load, and none while the flag is off", async () => {
    configureInsights({ features: { productInsights: false } });
    trackAnswerShared();
    trackActionTaken();
    configureInsights({ features: { productInsights: true } });
    trackAnswerShared();
    trackActionTaken();
    trackAnswerShared();
    trackActionTaken();
    await vi.advanceTimersByTimeAsync(30_000);
    const events = (sent()[0]!.body as { events: Array<{ n: string }> }).events;
    expect(events.map((event) => event.n)).toEqual(["answer.shared", "action.taken"]);
  });

  it("notes a feature once per page load and copies once", async () => {
    configureInsights({ features: { productInsights: true } });
    trackFeatureUsed("settings");
    trackFeatureUsed("settings");
    trackAnswerCopied();
    trackAnswerCopied();
    await vi.advanceTimersByTimeAsync(30_000);
    const events = (sent()[0]!.body as { events: Array<{ n: string }> }).events;
    expect(events.map((event) => event.n)).toEqual(["feature.used", "answer.copied"]);
  });

  it("flushes a full batch at once", async () => {
    configureInsights({ features: { productInsights: true } });
    for (const name of ["settings", "widgets", "goals", "delegation", "remoteAccess", "voice", "email", "skills", "plugins"] as const) {
      trackFeatureUsed(name);
    }
    await vi.advanceTimersByTimeAsync(0);
    // the tenth event flushes the batch without waiting for the timer
    expect(sent()).toHaveLength(0);
    trackAnswerCopied();
    expect(sent()).toHaveLength(1);
    const events = (sent()[0]!.body as { events: unknown[] }).events;
    expect(events).toHaveLength(10);
  });

  it("drops a failed batch silently", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("network gone");
    }));
    configureInsights({ features: { productInsights: true } });
    trackFeatureUsed("voice");
    await expect(vi.advanceTimersByTimeAsync(30_000)).resolves.not.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});