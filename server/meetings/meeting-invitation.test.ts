// Unnamed voices in an online meeting: a calendar that is read in part, or that
// cannot be read with certainty, never proves that a meeting was internal (#11384).
import { describe, expect, it, vi } from "vitest";

import { createOutsideVoice, summarizeMeeting } from "../index-leaves/outsideVoice.ts";
import { TriggerPollers } from "../triggers/trigger-pollers.ts";
import { meetingParticipants } from "./meeting-invitation.ts";

const LINK = "https://meet.google.com/abc-defg-hij";
const ZOOM = "https://zoom.us/j/12345678901";
const at = (iso: string) => Date.parse(iso);
/** Tuesday, the first of its month. The session runs over the end of the internal meeting. */
const SESSION = { meeting: "google-meet:abc-defg-hij", principalId: "p", startedAt: at("2026-03-03T15:30:00Z"), endedAt: at("2026-03-03T16:20:00Z") };
const TEAM = ["ORGANIZER:mailto:ada@example.org", "ATTENDEE:mailto:ada@example.org", "ATTENDEE:mailto:ben@example.org"];
const GUEST = ["ORGANIZER:mailto:ada@example.org", "ATTENDEE:mailto:visitor@example.net"];

const event = (uid: string, ...lines: string[]) => ["BEGIN:VEVENT", `UID:${uid}`, ...lines, "END:VEVENT"].join("\r\n");
const cal = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR", ""].join("\r\n");
const INTERNAL = event("team", "DTSTART:20260303T150000Z", "DTEND:20260303T160000Z", `URL:${LINK}`, ...TEAM);
/** The meeting that follows on the same link, with a guest. */
const next = (...lines: string[]) => event("next", ...lines, `URL:${LINK}`, ...GUEST);

const outside = createOutsideVoice({
  people: () => [
    { id: "p", kind: "human", email: "ada@example.org", names: ["Ada"] },
    { id: "b", kind: "human", email: "ben@example.org", names: ["Ben"] },
    { id: "g", kind: "guest", email: "invited@example.org", names: ["Lou"] },
  ],
  numbersOf: () => [],
});

async function confined(body: string, options: { kind?: "ics" | "caldav"; occurrence?: Partial<typeof SESSION> } = {}): Promise<boolean> {
  const kind = options.kind ?? "ics";
  const target = {
    id: "one", botId: "bot-1", enabled: true, endpointId: "e", name: "Work", verificationPending: false, pollerScope: "scope",
    source: { type: "calendar" as const, events: [], filters: {}, poller: kind === "ics" ? { kind } : { kind, url: "https://dav.example.org/work/", username: "ada" } },
  };
  const pollers = new TriggerPollers({
    webhooks: { automationTargets: () => [target], automationTargetFor: () => target, setAutomation: () => false, ingest: () => null },
    credentials: { get: () => kind === "ics" ? { url: "https://calendar.example.org/feed" } : { password: "fixture" } },
    http: async () => ({ status: kind === "ics" ? 200 : 207, text: body }), allowPrivate: false,
  });
  const start = vi.fn();
  const participants = meetingParticipants({ sources: () => [target], owner: () => "p", pollers, graph: { signIns: () => [], accessToken: async () => null } });
  await summarizeMeeting(start, outside, participants)("bot-1", "t1", "notes", { ...SESSION, ...options.occurrence, transcript: "Hello" });
  pollers.stop();
  expect(start).toHaveBeenCalledOnce();
  return start.mock.calls[0]![3].confined !== undefined;
}

describe("a well read calendar", () => {
  it.each<[string, string[]]>([
    ["one internal meeting", [INTERNAL]],
    ["the next meeting is on another link", [INTERNAL, event("next", "DTSTART:20260303T160000Z", "DTEND:20260303T170000Z", `DESCRIPTION:Join ${ZOOM}\\nDial https://zoom.us/u/abc123`, ...GUEST)]],
    ["an overlapping event with no link", [INTERNAL, event("focus", "DTSTART:20260303T150000Z", "DTEND:20260303T170000Z", "SUMMARY:Focus")]],
    ["the guest meeting was cancelled", [INTERNAL, next("DTSTART:20260303T160000Z", "DTEND:20260303T170000Z", "STATUS:CANCELLED")]],
    ["the guest meeting is on another day", [INTERNAL, next("DTSTART:20260304T160000Z", "DTEND:20260304T170000Z")]],
    ["a guest series on the second Tuesday", [INTERNAL, next("DTSTART:20260113T160000Z", "DTEND:20260113T170000Z", "RRULE:FREQ=MONTHLY;BYDAY=2TU")]],
    ["a guest series that ended", [INTERNAL, next("DTSTART:20260106T160000Z", "DTEND:20260106T170000Z", "RRULE:FREQ=WEEKLY;COUNT=8")]],
    ["an unsupported rule that ended", [INTERNAL, next("DTSTART:20260106T160000Z", "DTEND:20260106T170000Z", "RRULE:FREQ=HOURLY;UNTIL=20260201T000000Z")]],
    ["a personal link on another day", [INTERNAL, event("old", "DTSTART:20260203T160000Z", "DTEND:20260203T170000Z", "URL:https://zoom.us/my/visitor", ...GUEST)]],
    ["an unknown time zone on another day", [INTERNAL, next("DTSTART;TZID=SA Pacific Standard Time:20260313T110000", "DTEND;TZID=SA Pacific Standard Time:20260313T120000")]],
    ["a weekly internal series in a known zone", [event("team", "DTSTART;TZID=America/New_York:20260106T100000", "DTEND;TZID=America/New_York:20260106T110000", "RRULE:FREQ=WEEKLY;BYDAY=TU", `URL:${LINK}`, ...TEAM)]],
    ["an internal first Tuesday", [event("team", "DTSTART:20260106T150000Z", "DTEND:20260106T160000Z", "RRULE:FREQ=MONTHLY;BYDAY=TU;BYSETPOS=1", `URL:${LINK}`, ...TEAM)]],
  ])("proves an internal meeting: %s", async (_, events) => {
    expect(await confined(cal(...events))).toBe(false);
  });
});

describe("recurrence", () => {
  it.each<[string, string[]]>([
    ["first Tuesday", ["DTSTART:20260106T160000Z", "RRULE:FREQ=MONTHLY;BYDAY=1TU"]],
    ["first Tuesday by position", ["DTSTART:20260106T160000Z", "RRULE:FREQ=MONTHLY;BYDAY=TU;BYSETPOS=1"]],
    ["a day counted from the end of the month", ["DTSTART:20251102T160000Z", "RRULE:FREQ=MONTHLY;BYMONTHDAY=-29"]],
    ["added date", ["DTSTART:20260106T160000Z", "RDATE:20260303T160000Z"]],
    ["weekdays with a count", ["DTSTART:20260223T160000Z", "RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=7"]],
    ["every other week from Monday, Sunday included", ["DTSTART:20260222T160000Z", "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,TU;WKST=MO"]],
    ["yearly on several months", ["DTSTART:20260203T160000Z", "RRULE:FREQ=YEARLY;BYMONTH=2,3"]],
    ["a frequency nobody expands", ["DTSTART:20260106T160000Z", "RRULE:FREQ=HOURLY;INTERVAL=24"]],
    ["a second rule", ["DTSTART:20260106T160000Z", "RRULE:FREQ=YEARLY", "RRULE:FREQ=WEEKLY"]],
    ["an end written as a date", ["DTSTART;TZID=America/New_York:20260224T110000", "RRULE:FREQ=WEEKLY;UNTIL=20260303"]],
  ])("sees the guest meeting of a series: %s", async (_, lines) => {
    expect(await confined(cal(INTERNAL, next(...lines, "DURATION:PT1H")))).toBe(true);
  });

  it("does not place an internal second Tuesday on a Thursday", async () => {
    const series = event("team", "DTSTART:20260113T150000Z", "DURATION:PT1H", "RRULE:FREQ=MONTHLY;BYDAY=2TU", `URL:${LINK}`, ...TEAM);
    expect(await confined(cal(series), { occurrence: { startedAt: at("2026-08-13T15:10:00Z"), endedAt: at("2026-08-13T15:50:00Z") } })).toBe(true);
    expect(await confined(cal(series), { occurrence: { startedAt: at("2026-08-11T15:10:00Z"), endedAt: at("2026-08-11T15:50:00Z") } })).toBe(false);
  });

  it("does not prove a meeting by a date that was removed or moved in a way it cannot read", async () => {
    const series = (...lines: string[]) => event("team", "DTSTART:20260106T150000Z", "DURATION:PT1H", "RRULE:FREQ=WEEKLY", ...lines, `URL:${LINK}`, ...TEAM);
    expect(await confined(cal(series()))).toBe(false);
    for (const line of ["EXDATE:20260303T150000Z", "EXDATE;VALUE=DATE:20260303", "EXDATE;TZID=Elsewhere:20260303T100000"]) expect(await confined(cal(series(line))), line).toBe(true);
    const moved = event("team", "RECURRENCE-ID;TZID=Elsewhere:20260303T100000", "DTSTART:20260305T150000Z", "DURATION:PT1H", `URL:${LINK}`, ...TEAM);
    expect(await confined(cal(series(), moved))).toBe(true);
  });
});

it("confines when a recurrence cannot be fully read", async () => {
  const rule = "RRULE:FREQ=WEEKLY;BYDAY=" + "TU,".repeat(100_000) + "TU";
  const team = event("team", "DTSTART:20260303T150000Z", "DURATION:PT1H", rule, `URL:${LINK}`, ...TEAM);
  expect(await confined(cal(team))).toBe(true);
});

it.each(["BYDAY=TU;", "BYDAY=TU,", "INTERVAL=0", "COUNT=2;UNTIL=20260310", "BYDAY=1TU", "BYDAY="])(
  "keeps an ambiguous invitation confined (%s)", async (part) => {
    const team = event("team", "DTSTART:20260303T150000Z", "DURATION:PT1H", "RRULE:FREQ=WEEKLY;" + part, `URL:${LINK}`, ...TEAM);
    expect(await confined(cal(team))).toBe(true);
  },
);

describe("time zones", () => {
  it.each(["BST", "CST"])("does not guess the calendar's meaning of %s", async (zone) => {
    const definition = ["BEGIN:VTIMEZONE", `TZID:${zone}`, "BEGIN:STANDARD", "DTSTART:19700101T000000",
      "TZOFFSETFROM:-0500", "TZOFFSETTO:-0500", "END:STANDARD", "END:VTIMEZONE"].join("\r\n");
    expect(await confined(cal(definition, INTERNAL, next(`DTSTART;TZID=${zone}:20260303T103000`, "DURATION:PT1H")))).toBe(true);
  });

  it("does not settle a start in the night the clocks change", async () => {
    // 01:30 comes twice that night in New York: 05:30 and 06:30 UTC.
    const night = event("team", "DTSTART;TZID=America/New_York:20261101T013000", "DURATION:PT1H", `URL:${LINK}`, ...TEAM);
    expect(await confined(cal(night), { occurrence: { startedAt: at("2026-11-01T05:40:00Z"), endedAt: at("2026-11-01T06:00:00Z") } })).toBe(true);
  });

  it.each([
    ["a name it does not know", ";TZID=SA Pacific Standard Time:20260303T110000"],
    ["no zone at all", ":20260303T110000"],
  ])("does not read %s as UTC", async (_, start) => {
    expect(await confined(cal(INTERNAL, next(`DTSTART${start}`, "DURATION:PT1H")))).toBe(true);
    const internal = event("team", `DTSTART${start.replace("T11", "T15")}`, "DURATION:PT1H", `URL:${LINK}`, ...TEAM);
    expect(await confined(cal(internal))).toBe(true);
  });
});

it("a series moved for all that follows confines, even when its old dates are on another day", async () => {
  expect(await confined(cal(
    INTERNAL,
    next("DTSTART:20260107T160000Z", "DURATION:PT1H", "RRULE:FREQ=WEEKLY"),
    next("RECURRENCE-ID;RANGE=THISANDFUTURE:20260225T160000Z", "DTSTART:20260224T160000Z", "DURATION:PT1H"),
  ))).toBe(true);
});

describe("links that cannot be settled", () => {
  const wrapped = `https://nam01.safelinks.protection.outlook.com/?url=${encodeURIComponent(LINK)}&data=05`;
  const overlapping = (...lines: string[]) => event("next", "DTSTART:20260303T160000Z", "DTEND:20260303T170000Z", ...lines, ...GUEST);
  const dav = (...events: string[]) => `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${events.map((one) => `<d:response><d:href>/one</d:href><d:propstat><d:prop><c:calendar-data>${cal(one).replaceAll("&", "&amp;")}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")}</d:multistatus>`;
  it.each<[string, string[]]>([
    ["a personal room", ["LOCATION:https://zoom.us/my/visitor"]],
    ["a wrapped link", [`DESCRIPTION:Join ${wrapped}`]],
    ["a wrapped link after another meeting's", [`URL:${ZOOM}`, `DESCRIPTION:Join ${wrapped}`]],
    ["a link with no scheme", ["LOCATION:meet.google.com/abc-defg-hij"]],
    ["the code alone", ["DESCRIPTION:Meet code: abc-defg-hij"]],
  ])("confines: %s", async (_, lines) => {
    expect(await confined(cal(INTERNAL, overlapping(...lines)))).toBe(true);
    expect(await confined(dav(INTERNAL, overlapping(...lines)), { kind: "caldav" })).toBe(true);
  });

  it("confines an occurrence whose own text lost the link of its series", async () => {
    expect(await confined(cal(INTERNAL, next("DTSTART:20260106T160000Z", "DURATION:PT1H", "RRULE:FREQ=WEEKLY"),
      overlapping("RECURRENCE-ID:20260303T160000Z")))).toBe(true);
  });

  it("reads a complete CalDAV answer", async () => {
    expect(await confined(dav(INTERNAL, event("focus", "DTSTART:20260303T150000Z", "DURATION:PT2H")), { kind: "caldav" })).toBe(false);
    expect(await confined(dav(INTERNAL), { kind: "caldav" })).toBe(false);
  });

  it.each([
    ["empty data", "<d:response><c:calendar-data>  </c:calendar-data><d:status>HTTP/1.1 200 OK</d:status></d:response>"],
    ["a refused entry", "<d:response><d:href>/two</d:href><d:status>HTTP/1.1 403 Forbidden</d:status></d:response>"],
    ["a truncated list", "<d:response><d:href>/</d:href><d:status>HTTP/1.1 507 Insufficient Storage</d:status></d:response>"],
    ["an entry without its data", "<d:response><d:href>/two</d:href><d:propstat><d:prop><c:calendar-data/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response>"],
  ])("confines on a partial CalDAV answer: %s", async (_, entry) => {
    expect(await confined(dav(INTERNAL).replace("</d:multistatus>", `${entry}</d:multistatus>`), { kind: "caldav" })).toBe(true);
    expect(await confined(dav(INTERNAL).replace("<d:response>", `${entry}<d:response>`), { kind: "caldav" })).toBe(true);
  });

  it("confines on a calendar cut short", async () => {
    expect(await confined(dav(INTERNAL).replace("</d:multistatus>", ""), { kind: "caldav" })).toBe(true);
    expect(await confined(dav(INTERNAL).replace("END:VCALENDAR", ""), { kind: "caldav" })).toBe(true);
    expect(await confined(cal(INTERNAL).replace("END:VCALENDAR", ""))).toBe(true);
    expect(await confined(cal(INTERNAL, "BEGIN:VEVENT\r\nUID:cut"))).toBe(true);
  });
});

describe("the list of people", () => {
  const invited = (...lines: string[]) => event("team", "DTSTART:20260303T150000Z", "DTEND:20260303T160000Z", `URL:${LINK}`, ...lines);
  it.each<[string, string[]]>([
    ["sent by someone outside", ["ORGANIZER;SENT-BY=\"mailto:visitor@example.net\":mailto:ada@example.org", ...TEAM.slice(1)]],
    ["an address in a parameter", [...TEAM, "ATTENDEE;EMAIL=visitor@example.net:mailto:ben@example.org"]],
    ["the same parameter twice", [...TEAM, "ATTENDEE;EMAIL=visitor@example.net;EMAIL=ben@example.org:mailto:ben@example.org"]],
    ["delegated to someone outside", [...TEAM, "ATTENDEE;DELEGATED-TO=\"mailto:ben@example.org\",\"mailto:visitor@example.net\":mailto:ben@example.org"]],
    ["a participant component", [...TEAM, "BEGIN:PARTICIPANT", "UID:x", "CALENDAR-ADDRESS:mailto:visitor@example.net", "END:PARTICIPANT"]],
    ["a guest account", [...TEAM, "ATTENDEE:mailto:invited@example.org"]],
  ])("confines: %s", async (_, lines) => {
    expect(await confined(cal(invited(...lines)))).toBe(true);
  });

  it("accepts parameters that name colleagues", async () => {
    expect(await confined(cal(invited("ORGANIZER;SENT-BY=\"mailto:ben@example.org\":mailto:ada@example.org", ...TEAM.slice(1), "ATTENDEE;EMAIL=ben@example.org;PARTSTAT=ACCEPTED:mailto:ben@example.org")))).toBe(false);
  });

  it("does not take a cancellation for an invitation", async () => {
    expect(await confined(cal("METHOD:CANCEL", INTERNAL))).toBe(true);
    expect(await confined(cal("METHOD:REQUEST", INTERNAL))).toBe(false);
  });
});

describe("Graph calendar overlaps", async () => {
  const person = (address: string) => ({ emailAddress: { address } });
  const read = async (content: string | null, error?: object, extra: object = {}) => {
    const invited = { isCancelled: false, hideAttendees: false, organizer: person("ada@example.org") };
    const participants = meetingParticipants({
      sources: () => [{ id: "work", enabled: true, botId: "bot-1", source: { type: "calendar", events: [], filters: {}, graph: { connector: "work", account: "mine" } } }],
      owner: () => "p", pollers: { calendarText: async () => "" },
      graph: { signIns: () => [{ connector: "work", account: "mine", scopes: ["Calendars.Read"], issuer: "https://login.microsoftonline.com" }], accessToken: async () => "fixture" },
      fetch: async () => Response.json({ error, value: [
        { ...invited, onlineMeeting: { joinUrl: LINK }, body: { content: "" }, attendees: [person("ben@example.org")] },
        { ...invited, body: { content }, ...extra, attendees: [person("visitor@example.net")] },
      ] }),
    });
    if (error) {
      const start = vi.fn();
      await summarizeMeeting(start, outside, participants)("bot-1", "t1", "notes", { ...SESSION, transcript: "Hello" });
      return start.mock.calls[0]![3].confined !== undefined;
    }
    return participants(SESSION);
  };
  const focus = {
    subject: "Writing", hasAttachments: false, isOnlineMeeting: false, locations: [],
    location: null, onlineMeeting: null, onlineMeetingUrl: null,
  };
  it.each(["Focus", "", "<html><body><p>Focus</p></body></html>"])("ignores a fully read focus block (%s)", async content => {
    expect(await read(content, undefined, focus)).toEqual(["ada@example.org", "ben@example.org"]);
  });

  it.each(["subject", "locations", "isOnlineMeeting", "hasAttachments"])("allows null %s only when the link resolves the overlap", async field => {
    const fields = { ...focus, [field]: null };
    expect(await read(ZOOM, undefined, fields)).toEqual(["ada@example.org", "ben@example.org"]);
    expect(await read("Focus", undefined, fields)).toBeUndefined();
  });

  it("reads a focus block with Graph charset metadata", async () => {
    const html = '<html><head>\r\n<meta http-equiv="Content-Type" content="text/html; charset=utf-8"></head><body>Focus</body></html>';
    expect(await read(html, undefined, focus)).toEqual(["ada@example.org", "ben@example.org"]);
    expect(await read(html.replace("Content-Type", "refresh"), undefined, focus)).toBeUndefined();
    expect(await read(html.replace("Focus", '<a href="//example.org">Join</a>'), undefined, focus)).toBeUndefined();
  });

  it("keeps incomplete focus blocks confined", async () => {
    expect(await read("Focus")).toBeUndefined();
    expect(await read(null, undefined, focus)).toBeUndefined();
  });

  it.each([
    ["subject", { subject: LINK }],
    ["location URI", { location: { locationUri: LINK } }],
    ["multiple locations", { locations: [{ displayName: LINK }] }],
    ["attachment", { hasAttachments: true }],
    ["online meeting", { isOnlineMeeting: true }],
    ["entities", { body: { content: "https&colon;&sol;&sol;meet.google.com&sol;abc&#45;defg&#45;hij" } }],
    ["relative URL", { body: { content: "//example.org/join" } }],
    ["markup", { body: { content: "ht<b>tps:</b>/<i>/meet</i>.google.com<b>/</b>ab<b>c-defg</b>-hij" } }],
  ] as const)("keeps an unresolved %s confined", async (_, fields) => {
    expect(await read("Focus", undefined, { ...focus, ...fields })).toBeUndefined();
  });

  it("distinguishes a known other meeting from an incomplete reply", async () => {
    expect(await read(null)).toBeUndefined();
    expect(await read(ZOOM, { code: "Partial" })).toBe(true);
    expect(await read(`<a href="${ZOOM}">Join</a> <a href="https://zoom.us/u/abc">Dial in</a>`)).toEqual(["ada@example.org", "ben@example.org"]);
    expect(await read(`<a href="${ZOOM}">Join</a> <a href="https://nam01.safelinks.protection.outlook.com/?url=x">Join</a>`)).toBeUndefined();
  });
});
