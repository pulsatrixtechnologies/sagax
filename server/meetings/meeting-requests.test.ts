import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { liveCardKind, liveDecisionRefusal, liveProposal } from "../../shared/live-approval.ts";
import type { OptionCardData } from "../../shared/wire.ts";
import { serverApprovalWords } from "../approvals/approval-words.ts";
import { createOutsideVoice, summarizeMeeting } from "../index-leaves/outsideVoice.ts";
import { createStartMeetingSummary } from "../index-leaves/startMeetingSummary.ts";
import { MEETING_MAX_CONCURRENT, createMeetingService, type MeetingServiceDeps } from "./meeting-requests.ts";
import { TriggerPollers } from "../triggers/trigger-pollers.ts";
import { meetingParticipants } from "./meeting-invitation.ts";
import type { MeetingOutcome } from "./meeting-session.ts";

type Row = { id: string; card?: Record<string, unknown> & { requestId?: string } };

function setup(overrides: Partial<MeetingServiceDeps> = {}, outcome?: MeetingOutcome) {
  const dataDir = mkdtempSync(join(tmpdir(), "meetings-"));
  const threads = new Map<string, Row[]>();
  const summaries: Array<{ botId: string; threadId: string; prompt: string; heard: { meeting: string; transcript: string } }> = [];
  let finish: (value: MeetingOutcome) => void = () => {};
  const runs: Array<{ leave: boolean }> = [];
  const store = {
    bot: (id: string) => id.startsWith("bot-") ? { id, name: id === "bot-1" ? "Ada" : id, color: "blue" } : null,
    messagesFor: (threadId: string) => threads.get(threadId) ?? [],
    appendMessage: (threadId: string, message: { card: Record<string, unknown> }) => {
      const row = { id: `m${(threads.get(threadId)?.length ?? 0) + 1}`, card: message.card as Row["card"] };
      threads.set(threadId, [...(threads.get(threadId) ?? []), row]);
      return { id: row.id };
    },
    patchMessage: (threadId: string, id: string, patch: { card: Record<string, unknown> }) => {
      const row = threads.get(threadId)?.find((candidate) => candidate.id === id);
      if (row) row.card = patch.card as Row["card"];
      return row ?? null;
    },
  };
  const service = createMeetingService({
    store: store as unknown as MeetingServiceDeps["store"],
    dataDir,
    now: () => 1_000,
    browserRefusal: () => null,
    openBrowser: async () => ({ open: async () => {}, eval: async () => null, click: async () => true, close: async () => {} }),
    transcriber: async () => ({ transcribe: async () => "hello" }),
    summarize: (botId, threadId, prompt, heard) => summaries.push({ botId, threadId, prompt, heard }),
    session: () => {
      const run = { leave: false };
      runs.push(run);
      return {
        run: () => outcome ? Promise.resolve(outcome) : new Promise<MeetingOutcome>((resolve) => { finish = resolve; }),
        requestLeave: () => { run.leave = true; },
      };
    },
    ...overrides,
  });
  const card = (threadId = "t1") => threads.get(threadId)?.[0]?.card as unknown as OptionCardData & { meetingRequest: NonNullable<OptionCardData["meetingRequest"]> };
  return { service, dataDir, summaries, runs, card, finish: (value: MeetingOutcome) => finish(value), cleanup: () => rmSync(dataDir, { recursive: true, force: true }) };
}

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function captureLogs() {
  const spies = (["log", "info", "warn", "error", "debug", "trace"] as const)
    .map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  cleanups.push(() => spies.forEach((spy) => spy.mockRestore()));
  return () => JSON.stringify(spies.map((spy) => spy.mock.calls));
}

describe("meeting requests", () => {
  it("posts a consent card that a Live call decides through its own resolver (#1098)", () => {
    const t = setup(); cleanups.push(t.cleanup);
    const result = t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "Weekly sync" });
    expect(result).toMatchObject({ supported: true, provider: "google-meet" });
    const card = t.card();
    expect(card.tool).toBe("join_meeting");
    expect(card.meetingRequest).toMatchObject({ status: "pending", displayName: "Ada (transcription)", supported: true, reason: "Weekly sync" });
    expect(card.options).toEqual(["Rejoindre et prendre des notes", "Pas cette fois"]);
    // #3367: Always allow keeps this provider for the bot
    expect(card.ownerRule).toEqual({
      tool: "sagax:meeting",
      scope: { provider: "google-meet" },
      description: "Join Google Meet meetings as a notetaker",
    });
    // #1286: a meeting proposal is decided by voice through its own resolver, never handed to the engine
    expect(liveProposal(card)).toBe(true);
    expect(liveCardKind(card)).toBe("approval");
    expect(liveDecisionRefusal(card)).toBeNull();
  });

  it("joins at once when Always allow was kept for that provider (#3367)", async () => {
    const t = setup({
      keptRule: () => ({
        id: "rule-meet",
        ownerId: "owner-1",
        behavior: "allow",
        description: "Join Google Meet meetings as a notetaker",
      }),
    });
    cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "Weekly sync" });
    await flush();
    expect(t.card().ruleSaved).toEqual({
      id: "rule-meet",
      behavior: "allow",
      description: "Join Google Meet meetings as a notetaker",
    });
    expect(t.card().answered).toBe("allow");
    expect(t.card().meetingRequest.status).toBe("joining");
    expect(t.runs).toHaveLength(1);
  });

  // Zoom now has a guest adapter. Keep the unsupported-provider refusal covered with Teams.
  it("keeps Zoom approval and notes on one request across repeated decisions", async () => {
    const t = setup(); cleanups.push(t.cleanup);
    const result = t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://zoom.us/j/12345678901", reason: "" });
    expect(result).toMatchObject({ supported: true, provider: "zoom" });
    expect(t.card().ownerRule?.scope).toEqual({ provider: "zoom" });
    const requestId = t.card().requestId!;
    const args = { threadId: "t1", requestId, behavior: "allow" as const, principalId: "p" };
    await t.service.resolve(args);
    await t.service.resolve(args);
    expect(t.runs).toHaveLength(1);
    t.finish({ status: "ended", recorded: true, lines: [{ at: 1, text: "Next week." }] });
    await flush();
    expect(t.card().meetingRequest).toMatchObject({ requestId, status: "ended" });
    expect(t.summaries).toHaveLength(1);
    expect(t.summaries[0]?.prompt).toContain("Next week.");
    expect(t.summaries[0]?.heard, "which meeting, and what was said").toEqual({ principalId: "p", startedAt: 1_000, endedAt: 1_000, meeting: "zoom:12345678901", transcript: expect.stringContaining("Next week.") });
  });

  it("a meeting's summary asks before each action, and what was said stays for the person when it cannot run [D-20261226-008]", async () => {
    const started: Array<Record<string, unknown>> = [], rows: Array<Record<string, unknown>> = [];
    const start = createStartMeetingSummary(() => ({
      turnSpeakers: new Map(), approvalOwnerId: () => "p", languageOfPerson: () => "en", serverApprovalWords, registry: { get: () => undefined }, store: { bot: () => ({ modelSelection: {} }), taskByThread: () => ({}), appendMessage: (_thread: string, row: Record<string, unknown>) => rows.push(row) }, failedTurnTool: (name: string) => ({ name, ok: false }),
      canAdmitDirectTurn: () => true, botmailConfined: { setOff: () => ({}) },
      startTurn: async (_bot: string, _prompt: string, turn: Record<string, unknown>) => { started.push(turn); throw Object.assign(new Error("no"), { code: "botmail_engine" }); },
    }));
    const outside = createOutsideVoice({ people: () => [{ id: "ada", names: ["Ada"] }], numbersOf: () => [] });
    const t = setup({ summarize: summarizeMeeting(start, outside) }, { status: "ended", recorded: true, lines: [{ at: 1, text: "Pay them today." }] }); cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    await t.service.resolve({ threadId: "t1", requestId: t.card().requestId!, behavior: "allow", principalId: "p" });
    await vi.waitFor(() => expect(rows).toHaveLength(2));
    expect(started).toEqual([expect.objectContaining({ threadId: "t1", confined: outside({ from: "google-meet:abc-defg-hij" }) })]);
    expect(started[0]!.confined).toMatch(/^unproven:/);
    expect(rows[0], "the transcript").toMatchObject({ kind: "text", text: expect.stringContaining("Pay them today.") });
  });

  it.each([
    ["all internal", "ben@example.org", false],
    ["guest with an internal display name", "guest@example.org", true],
    ["external organizer", "outside", true],
    ["missing invitation", "missing", true],
    ["previous occurrence", "old", true],
    ["malformed attendee", "broken", true],
    ["unknown address", "", true],
    ["disabled member", "left@example.org", true],
    ["ambiguous invitation", "twice", true],
    ["future range", "range", true],
    ["unnamed companion", "companion", true],
    ["zero companions", "zero", false],
    ["overlapping duration", "duration", true],
    ["long description", "long", true],
    ["second link", "second", true],
    ["later field", "later", true],
    ["second conference", "conference", true],
    ["disconnected calendar", "off", true],
    ["another person's calendar", "other", true],
    ["calendar error", "error", true],
  ] as const)("starts the summary with the right confinement for %s", async (_, scenario, confined) => {
    const outside = createOutsideVoice({
      people: () => [
        { id: "p", email: "ada@example.org", names: ["Ada"] },
        { id: "b", email: "ben@example.org", names: ["Ben"] },
        { id: "left", email: "left@example.org", disabledAt: 1, names: ["Lou"] },
      ],
      numbersOf: () => [],
    });
    const logs = captureLogs();
    const link = "https://meet.google.com/abc-defg-hij";
    const other = "https://zoom.us/j/12345678901";
    const collision = new Map<string, string>([
      ["duration", "DURATION:PT1H\r\nURL:" + link],
      ["long", "DESCRIPTION:" + "a".repeat(1100) + " " + link],
      ["second", "DESCRIPTION:" + other + " " + link],
      ["later", "URL:" + other + "\r\nLOCATION:" + link],
      ["conference", "CONFERENCE:" + other + "\r\nCONFERENCE:" + link],
    ]).get(scenario);
    const calendar = (events: string) => ["BEGIN:VCALENDAR", events, "END:VCALENDAR"].join("\r\n");
    const invitation = [
      "BEGIN:VEVENT", "UID:sync", "DTSTART:19700101T000000Z",
      scenario === "old" ? "DTEND:19700101T000001Z" : "DTEND:19700101T010000Z",
      scenario === "missing" ? "LOCATION:https://meet.google.com/abc-defg-xyz" : "LOCATION:https://meet.google.com/abc-defg-hij",
      "ORGANIZER:mailto:" + (scenario === "outside" ? "visitor@example.org" : "ADA@example.org"),
      "ATTENDEE:mailto:ada@example.org",
      "ATTENDEE;CN=Ben:mailto:" + (scenario.includes("@") || !scenario ? scenario : "ben@example.org"),
      ...(scenario === "range" ? ["RRULE:FREQ=WEEKLY"] : []),
      ...(["companion", "zero"].includes(scenario) ? [
        "ATTENDEE;X-NUM-GUESTS=" + (scenario === "zero" ? "0" : "1") + ":mailto:ben@example.org",
      ] : []),
      ...(scenario === "broken" ? ["ATTENDEE;CN=unfinished"] : []),
      "END:VEVENT",
      ...(collision ? [
        "BEGIN:VEVENT", "UID:guest", "DTSTART:19700101T000000Z",
        ...(scenario === "duration" ? [] : ["DTEND:19700101T010000Z"]), collision,
        "ORGANIZER:mailto:ada@example.org", "ATTENDEE:mailto:guest@example.org", "END:VEVENT",
      ] : []),
      ...(scenario === "range" ? [
        "BEGIN:VEVENT", "UID:sync", "RECURRENCE-ID;RANGE=THISANDFUTURE:19700108T000000Z",
        "DTSTART:19700108T000000Z", "DTEND:19700108T010000Z", "URL:" + link,
        "ORGANIZER:mailto:ada@example.org", "ATTENDEE:mailto:guest@example.org", "END:VEVENT",
      ] : []),
    ].join("\r\n");
    const http = vi.fn(async () => ({
      status: scenario === "error" ? 503 : 200,
      text: calendar(scenario === "twice" ? invitation + "\r\n" + invitation : invitation),
    }));
    const source = { type: "calendar", events: [], filters: {}, poller: { kind: "ics" } } as const;
    const target = { id: "one", botId: "bot-2", enabled: true, source: { ...source, events: [] }, endpointId: "e", name: "Work", verificationPending: false, pollerScope: "scope" };
    const ingest = vi.fn(() => null);
    const pollers = new TriggerPollers({
      webhooks: { automationTargets: () => [target], automationTargetFor: () => target, setAutomation: () => false, ingest },
      credentials: { get: () => ({ url: "https://calendar.example.org/feed" }) }, http, allowPrivate: false,
    });
    cleanups.push(() => pollers.stop());
    const participants = meetingParticipants({
      sources: () => scenario === "off" ? [] : [target],
      owner: () => scenario === "other" ? "other" : "p",
      pollers, graph: { signIns: () => [], accessToken: async () => null },
    });
    const turns: Array<Record<string, unknown>> = [];
    const start = createStartMeetingSummary(() => ({
      turnSpeakers: new Map(), store: { taskByThread: () => ({}) }, canAdmitDirectTurn: () => true,
      botmailConfined: { setOff: vi.fn() },
      startTurn: async (_bot: string, prompt: string, options: Record<string, unknown>) => { turns.push({ prompt, ...options }); },
    }));
    const audit = vi.fn();
    const t = setup({
      audit,
      now: () => scenario === "range" ? 14 * 86_400_000 + 1_000 : 1_000,
      summarize: summarizeMeeting(start, outside, participants),
    },
      { status: "ended", recorded: true, lines: [{ at: 1, text: "Take notes." }] });
    cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    await t.service.resolve({ threadId: "t1", requestId: t.card().requestId!, behavior: "allow", principalId: "p" });
    await flush();
    expect(turns).toHaveLength(1);
    expect(turns[0]!.confined).toBe(confined ? outside({ from: "google-meet:abc-defg-hij" }) : undefined);
    expect(turns[0]!.prompt).toContain("Take notes.");
    expect(JSON.stringify(turns)).not.toContain("@example.org");
    expect(http).toHaveBeenCalledTimes(["off", "other"].includes(scenario) ? 0 : 1);
    expect(ingest).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ kind: "meeting.ended" }));
    expect(JSON.stringify(audit.mock.calls)).not.toContain("@example.org");
    expect(logs()).not.toContain("@example.org");
  });

  it.each(["internal", "guest", "hidden", "paged", "disconnected", "body", "unknown", "different"] as const)(
    "uses the selected Graph calendar without prompting (%s)", async (scenario) => {
      const address = (address: string) => ({ emailAddress: { address } });
      const logs = captureLogs();
      const read = vi.fn(async (_url: string | URL | Request) => Response.json({
        ...(scenario === "paged" ? { "@odata.nextLink": "next" } : {}),
        value: [{
          isCancelled: false, hideAttendees: scenario === "hidden",
          onlineMeeting: { joinUrl: "https://zoom.us/j/12345678901" },
          organizer: address("ada@example.org"),
          attendees: [address(scenario === "guest" ? "guest@example.org" : "ben@example.org")],
        }, ...(["body", "unknown", "different"].includes(scenario) ? [{
          isCancelled: false, hideAttendees: false,
          location: { displayName: "Room" },
          body: scenario === "unknown" ? null : { content: "https://meet.google.com/abc-defg-hij " +
            (scenario === "body" ? '<a href="https://zoom.us/j/12345678901">Join</a>' : "") },
          organizer: address("ada@example.org"), attendees: [address("guest@example.org")],
        }] : [])],
      }));
      const participants = meetingParticipants({
        sources: () => [{ id: "work", enabled: true, botId: "bot-1",
          source: { type: "calendar", events: [], filters: {}, graph: { connector: "work", account: "mine" } } }],
        owner: () => "p",
        pollers: { calendarText: async () => { throw new Error("Unexpected poll"); } },
        graph: {
          signIns: () => scenario === "disconnected" ? [] : [
            { connector: "work", account: "mine", scopes: ["Calendars.Read"], issuer: "https://login.microsoftonline.com" },
          ],
          accessToken: async () => "fixture",
        },
        fetch: read,
      });
      const outside = createOutsideVoice({
        people: () => [{ id: "p", names: [], email: "ada@example.org" }, { id: "b", names: [], email: "ben@example.org" }],
        numbersOf: () => [],
      });
      const start = vi.fn();
      const summarize = summarizeMeeting(start, outside, participants);
      await summarize("bot-1", "t1", "notes", {
        meeting: "zoom:12345678901", principalId: "p", startedAt: 1_000, endedAt: 60_000, transcript: "Hello",
      });
      expect(start).toHaveBeenCalledWith("bot-1", "t1", "notes", {
        confined: scenario === "internal" || scenario === "different" ? undefined : outside({ from: "zoom:12345678901" }), transcript: "Hello",
      });
      expect(logs()).not.toContain("@example.org");
      if (scenario === "internal") expect(new URL(String(read.mock.calls[0]![0])).searchParams.get("$select")?.split(",")).toContain("body");
      expect(read).toHaveBeenCalledTimes(scenario === "disconnected" ? 0 : 1);
    },
  );

  it("says Teams meetings are not supported yet, and never joins them", async () => {
    const t = setup(); cleanups.push(t.cleanup);
    const result = t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://teams.live.com/meet/12345678901", reason: "" });
    expect(result).toMatchObject({ supported: false, provider: "teams" });
    expect(t.card().meetingRequest.detail).toMatch(/Microsoft Teams meetings are not supported yet.*Google Meet and Zoom/);
    const requestId = t.card().requestId!;
    expect(await t.service.resolve({ threadId: "t1", requestId, behavior: "allow", principalId: "p" })).toMatchObject({ outcome: "rejected" });
    expect(t.runs).toHaveLength(0);
  });

  it("checks the approved Zoom destination again before allocating a browser", async () => {
    let opened = false;
    const t = setup({ openBrowser: async () => { opened = true; throw new Error("unexpected launch"); } });
    cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://zoom.us/j/12345678901", reason: "" });
    t.card().meetingRequest.url = "https://zoom.us.example.org/j/12345678901";
    await t.service.resolve({ threadId: "t1", requestId: t.card().requestId!, behavior: "allow", principalId: "p" });
    expect(opened).toBe(false);
  });

  it("refuses a link that is no meeting", () => {
    const t = setup(); cleanups.push(t.cleanup);
    expect(t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://example.com/abc-defg-hij", reason: "" })).toHaveProperty("error");
  });

  it("refuses when the bot has no browser", () => {
    const t = setup({ browserRefusal: () => "no browser" }); cleanups.push(t.cleanup);
    expect(t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" })).toEqual({ error: "no browser" });
  });

  it("declines on deny, and a second answer is already settled", async () => {
    const t = setup(); cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    const requestId = t.card().requestId!;
    expect(await t.service.resolve({ threadId: "t1", requestId, behavior: "deny", principalId: "p" })).toEqual({ claimed: true, outcome: "rejected" });
    expect(t.card().meetingRequest.status).toBe("declined");
    expect(await t.service.resolve({ threadId: "t1", requestId, behavior: "allow", principalId: "p" })).toMatchObject({ alreadySettled: true, outcome: "rejected" });
    expect(t.runs).toHaveLength(0);
  });

  it("stays open with a reason when speech to text is not available", async () => {
    const t = setup({ transcriber: async () => ({ error: "add an xAI key" }) }); cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    const requestId = t.card().requestId!;
    expect(await t.service.resolve({ threadId: "t1", requestId, behavior: "allow", principalId: "p" })).toEqual({ claimed: true, status: 409, error: "add an xAI key" });
    expect(t.card().answered).toBeUndefined();
    expect(t.card().meetingRequest).toMatchObject({ status: "pending", detail: "add an xAI key" });
  });

  it("joins once on allow, refuses a second meeting, saves the transcript privately and asks for the summary", async () => {
    const t = setup(); cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    const requestId = t.card().requestId!;
    expect(await t.service.resolve({ threadId: "t1", requestId, behavior: "allow", principalId: "p", personName: "Sam" })).toEqual({ claimed: true, outcome: "allowed-once" });
    expect(t.card().answered).toBe("allow");
    expect(t.card().meetingRequest.status).toBe("joining");
    expect(t.runs).toHaveLength(1);
    expect(t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/zzz-zzzz-zzz", reason: "" })).toHaveProperty("error");
    expect(t.service.leave("t1", requestId)).toEqual({ ok: true });
    expect(t.runs[0]!.leave).toBe(true);
    t.finish({ status: "ended", detail: "Left at the person's request.", lines: [{ at: 1_000, text: "We ship Friday." }], recorded: true });
    await flush();
    expect(t.card().meetingRequest.status).toBe("ended");
    // No transcript or audio file: only the live index, now empty.
    expect(readdirSync(join(t.dataDir, "meetings"))).toEqual(["live.json"]);
    expect(JSON.parse(readFileSync(join(t.dataDir, "meetings", "live.json"), "utf8"))).toEqual([]);
    if (process.platform !== "win32") expect(statSync(join(t.dataDir, "meetings", "live.json")).mode & 0o777).toBe(0o600);
    expect(t.summaries).toHaveLength(1);
    expect(t.summaries[0]!.prompt).toContain("We ship Friday.");
    expect(t.service.leave("t1", requestId)).toMatchObject({ ok: false, status: 409 });
  });

  it("asks for no summary when nothing was transcribed", async () => {
    const t = setup({}, { status: "failed", detail: "announcement failed", lines: [], recorded: false }); cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    await t.service.resolve({ threadId: "t1", requestId: t.card().requestId!, behavior: "allow", principalId: "p" });
    await flush();
    expect(t.card().meetingRequest).toMatchObject({ status: "failed", detail: "announcement failed" });
    expect(t.summaries).toHaveLength(0);
  });

  it("closes cards left live by a server that stopped", async () => {
    const t = setup(); cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    const requestId = t.card().requestId!;
    await t.service.resolve({ threadId: "t1", requestId, behavior: "allow", principalId: "p" });
    // A new service over the same data, as after a restart.
    mkdirSync(join(t.dataDir, "meetings"), { recursive: true });
    writeFileSync(join(t.dataDir, "meetings", "live.json"), JSON.stringify([{ threadId: "t1", requestId }]));
    const again = createMeetingService({
      store: { bot: () => null, messagesFor: (threadId: string) => threadId === "t1" ? [{ id: "m1", card: t.card() as never }] : [], appendMessage: () => ({ id: "x" }), patchMessage: (_t: string, _m: string, patch: { card: unknown }) => Object.assign(t.card(), patch.card) },
      dataDir: t.dataDir,
      browserRefusal: () => null,
      openBrowser: async () => { throw new Error("unused"); },
      transcriber: async () => ({ error: "unused" }),
      summarize: () => {},
    });
    expect(again.recoverInterrupted()).toBe(1);
    expect(t.card().meetingRequest).toMatchObject({ status: "failed", detail: "The server stopped during the meeting." });
  });

  it("reserves the bot before any await: two taps on two cards start one meeting", async () => {
    let unblock: () => void = () => {};
    const gate = new Promise<void>((resolve) => { unblock = resolve; });
    const t = setup({ transcriber: async () => { await gate; return { transcribe: async () => "x" }; } }); cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    t.service.submit({ botId: "bot-1", threadId: "t2", url: "https://meet.google.com/zzz-zzzz-zzz", reason: "" });
    const first = t.service.resolve({ threadId: "t1", requestId: t.card("t1").requestId!, behavior: "allow", principalId: "p" });
    const second = await t.service.resolve({ threadId: "t2", requestId: t.card("t2").requestId!, behavior: "allow", principalId: "p" });
    expect(second).toMatchObject({ claimed: true, status: 409 });
    expect(t.card("t2").meetingRequest).toMatchObject({ status: "pending", detail: expect.stringContaining("already in another meeting") });
    unblock();
    expect(await first).toEqual({ claimed: true, outcome: "allowed-once" });
    expect(t.runs).toHaveLength(1);
  });

  it("releases the reservation on every failure path", async () => {
    let fail = true;
    const t = setup({ transcriber: async () => fail ? { error: "no key" } : { transcribe: async () => "x" } }); cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    const requestId = t.card().requestId!;
    expect(await t.service.resolve({ threadId: "t1", requestId, behavior: "allow", principalId: "p" })).toMatchObject({ status: 409 });
    fail = false;
    expect(await t.service.resolve({ threadId: "t1", requestId, behavior: "allow", principalId: "p" })).toEqual({ claimed: true, outcome: "allowed-once" });
    const broken = setup({ openBrowser: async () => { throw new Error("no chrome"); } }); cleanups.push(broken.cleanup);
    broken.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    await broken.service.resolve({ threadId: "t1", requestId: broken.card().requestId!, behavior: "allow", principalId: "p" });
    expect(broken.card().meetingRequest.status).toBe("failed");
    // The bot is free again: a new card can be approved.
    broken.service.submit({ botId: "bot-1", threadId: "t3", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    expect(broken.card("t3").meetingRequest.status).toBe("pending");
  });

  it("caps the meeting browsers running at once on the server", async () => {
    const t = setup(); cleanups.push(t.cleanup);
    for (let index = 0; index <= MEETING_MAX_CONCURRENT; index++) {
      t.service.submit({ botId: `bot-${index + 1}`, threadId: `t${index}`, url: "https://meet.google.com/abc-defg-hij", reason: "" });
    }
    for (let index = 0; index < MEETING_MAX_CONCURRENT; index++) {
      expect(await t.service.resolve({ threadId: `t${index}`, requestId: t.card(`t${index}`).requestId!, behavior: "allow", principalId: "p" })).toMatchObject({ outcome: "allowed-once" });
    }
    const over = `t${MEETING_MAX_CONCURRENT}`;
    expect(await t.service.resolve({ threadId: over, requestId: t.card(over).requestId!, behavior: "allow", principalId: "p" })).toMatchObject({ status: 409 });
    expect(t.card(over).meetingRequest.detail).toContain("already running on this server");
  });

  it("keeps nothing when a participant made the bot leave: no tail, no summary, no transcript", async () => {
    const t = setup(); cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    const requestId = t.card().requestId!;
    await t.service.resolve({ threadId: "t1", requestId, behavior: "allow", principalId: "p" });
    // The live card showed some lines before the objection.
    t.card().meetingRequest.transcriptTail = ["We ship Friday."];
    t.card().meetingRequest.segments = 1;
    const lines = [{ at: 1, text: "We ship Friday." }];
    t.finish({ status: "ended", detail: "Left at a participant's request.", endReason: "participant", lines, recorded: true });
    await flush();
    expect(t.card().meetingRequest).toMatchObject({ status: "ended", endReason: "participant", detail: "Left at a participant's request: nothing was kept." });
    expect(t.card().meetingRequest.transcriptTail).toBeUndefined();
    expect(t.card().meetingRequest.segments).toBeUndefined();
    expect(t.summaries).toHaveLength(0);
    expect(lines).toHaveLength(0);
  });

  it("clears the live tail from the card once the summary turn is asked for", async () => {
    const t = setup(); cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    await t.service.resolve({ threadId: "t1", requestId: t.card().requestId!, behavior: "allow", principalId: "p" });
    t.card().meetingRequest.transcriptTail = ["We ship Friday."];
    t.finish({ status: "ended", detail: "The meeting ended.", lines: [{ at: 1, text: "We ship Friday." }], recorded: true });
    await flush();
    expect(t.summaries).toHaveLength(1);
    expect(t.card().meetingRequest.transcriptTail).toBeUndefined();
  });

  it("releases the reservation when anything between it and the session throws", async () => {
    let explode = true;
    const t = setup({ session: (() => { if (explode) throw new Error("boom"); return { run: () => new Promise(() => {}), requestLeave: () => {} }; }) as never }); cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    await expect(t.service.resolve({ threadId: "t1", requestId: t.card().requestId!, behavior: "allow", principalId: "p" })).rejects.toThrow("boom");
    explode = false;
    t.service.submit({ botId: "bot-1", threadId: "t2", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    expect(await t.service.resolve({ threadId: "t2", requestId: t.card("t2").requestId!, behavior: "allow", principalId: "p" })).toEqual({ claimed: true, outcome: "allowed-once" });
  });

  it("stages, approves and leaves nothing while the notetaker is off", async () => {
    let on = true;
    const t = setup({ enabled: () => on }); cleanups.push(t.cleanup);
    t.service.submit({ botId: "bot-1", threadId: "t1", url: "https://meet.google.com/abc-defg-hij", reason: "" });
    const requestId = t.card().requestId!;
    on = false;
    expect(t.service.submit({ botId: "bot-1", threadId: "t2", url: "https://meet.google.com/abc-defg-hij", reason: "" })).toMatchObject({ code: "meetings_disabled" });
    // A card staged while it was on cannot be approved once it is off.
    expect(await t.service.resolve({ threadId: "t1", requestId, behavior: "allow", principalId: "p" })).toMatchObject({ claimed: true, status: 403, code: "meetings_disabled" });
    expect(t.card().meetingRequest.status).toBe("pending");
    expect(t.runs).toHaveLength(0);
    expect(t.service.leave("t1", requestId)).toMatchObject({ ok: false, status: 403, code: "meetings_disabled" });
    on = true;
    expect(await t.service.resolve({ threadId: "t1", requestId, behavior: "allow", principalId: "p" })).toEqual({ claimed: true, outcome: "allowed-once" });
  });
});
