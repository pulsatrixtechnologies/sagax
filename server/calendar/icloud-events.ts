import { createHash } from "node:crypto";
import { z } from "zod";
import type { IcloudCalendarConnection } from "../people/person-connections.ts";
import { readCaldav, xmlUnescape, type PollerHttp } from "../triggers/trigger-pollers.ts";
import { ICLOUD_CALDAV_URL, WHO_AM_I, icloudAuthorization } from "./icloud-connection.ts";
import { DAY, scheduleIntervals } from "./icloud-schedule.ts";
import { zonedTimeToUtc } from "../../shared/zoned-time.ts";

type Current = () => IcloudCalendarConnection | undefined;
const homeQuery = '<propfind xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><prop><C:calendar-home-set/></prop></propfind>';
const listQuery = '<propfind xmlns="DAV:"><prop><resourcetype/><displayname/><C:supported-calendar-component-set xmlns:C="urn:ietf:params:xml:ns:caldav"/></prop></propfind>';

function unavailable(): never {
  throw new Error("iCloud calendar unavailable");
}

// Only follow DAV references to Apple's calendar servers, including the
// numbered server returned for this account. No URL comes from tool input.
function davUrl(xml: string, base: string): string {
  const href = /<(?:[\w.-]+:)?href\b[^<>]*>([^<]+)</i.exec(xml)?.[1];
  if (!href) return unavailable();
  const url = new URL(xmlUnescape(href.trim()), base);
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
    !/^(?:p\d+-)?caldav\.icloud\.com$/.test(url.hostname)) return unavailable();
  return url.href;
}

function session(http: PollerHttp, current: Current) {
  const saved = current() ?? unavailable();
  const authorization = icloudAuthorization(saved);
  // Treat even a provider echo as external text, never as an excuse to
  // send account details back in a title, location or calendar name.
  const clean = (value: string) => value.replaceAll(authorization.slice(6), "[hidden]")
    .replaceAll(saved.password, "[hidden]").replaceAll(saved.appleId, "[hidden]");
  function check() {
    const now = current();
    if (!now || now.connectedAt !== saved.connectedAt || now.permissionVersion !== saved.permissionVersion ||
      icloudAuthorization(now) !== authorization || now.allowedCalendars?.join() !== saved.allowedCalendars?.join()) unavailable();
  }
  const guarded: PollerHttp = async request => {
    check();
    const response = await http(request);
    check();
    return response;
  };
  async function properties(url: string, body: string, depth = "0") {
    const response = await guarded({ url, method: "PROPFIND", body,
      headers: { authorization, depth, "content-type": "application/xml; charset=utf-8" } });
    if (response.status !== 207) return unavailable();
    return response.text;
  }
  async function discover() {
    const root = await properties(ICLOUD_CALDAV_URL, WHO_AM_I);
    const principal = davUrl(root.match(/<(?:[\w.-]+:)?current-user-principal\b[^>]*>[\s\S]*?<\//i)?.[0] ?? "", ICLOUD_CALDAV_URL);
    const info = await properties(principal, homeQuery);
    const home = davUrl(info.match(/<(?:[\w.-]+:)?calendar-home-set\b[^>]*>[\s\S]*?<\//i)?.[0] ?? "", principal);
    const listing = await properties(home, listQuery, "1");
    const calendars: { url: string; id: string; name: string; allowed: boolean }[] = [];
    const allowed = new Set(saved.allowedCalendars);
    const names = new Map<string, number>();
    // Bound each search to one response, including when the tail is missing.
    for (const entry of listing.split(/<(?:[\w.-]+:)?response(?=[\s/>])/i).slice(1)) {
      if (!/<\/(?:[\w.-]+:)?response\s*>/i.test(entry)) return unavailable();
      if (!/<(?:[\w.-]+:)?calendar(?=[\s/>])/i.test(entry)) continue;
      if (/<(?:[\w.-]+:)?comp\s/i.test(entry) &&
        !/<(?:[\w.-]+:)?comp\s[^<>]*\bname\s*=\s*["']VEVENT["']/i.test(entry)) continue;
      const url = new URL(davUrl(entry, home));
      const name = entry.match(/<(?:[\w.-]+:)?displayname\b[^<>]*>(<!\[CDATA\[[^<]*?\]\]>|[^<]*)<\/(?:[\w.-]+:)?displayname>/i)?.[1];
      const id = createHash("sha256").update(url.href).digest("hex");
      const label = clean(xmlUnescape(name ?? "").trim()).slice(0, 300) || "iCloud";
      names.set(label, (names.get(label) ?? 0) + 1);
      calendars.push({ url: url.href, id, name: label,
        allowed: allowed.has(id) });
    }
    check();
    // Stable across DAV response order, with the same label in the chooser and the read.
    const next = new Map<string, number>();
    for (const item of [...calendars].sort((a, b) => a.id.localeCompare(b.id))) {
      if (names.get(item.name) === 1) continue;
      let n = (next.get(item.name) ?? 0) + 1;
      while (names.has(item.name + " (" + n + ")")) n++;
      next.set(item.name, n);
      item.name += " (" + n + ")";
    }
    return calendars;
  }
  return { discover, guarded, authorization, check, clean };
}

export async function discoverIcloudCalendars(http: PollerHttp, current: Current) {
  const calendars = await session(http, current).discover();
  return calendars.map(({ id, name, allowed }) => ({ id, name, allowed }));
}

const range = z.object({ from: z.iso.date(), to: z.iso.date() }).strict();

function midnight(date: string, zone: string) {
  const [year, month, day] = date.split("-").map(Number);
  return zonedTimeToUtc(year!, month!, day!, 0, 0, zone);
}

export async function readIcloudEvents(http: PollerHttp, current: Current, timeZone: string, input: unknown) {
  const dates = range.parse(input);
  const first = Date.parse(dates.from);
  const last = Math.min(Date.parse(dates.to), first + 366 * DAY);
  let partial = last < Date.parse(dates.to);
  const from = midnight(dates.from, timeZone);
  const to = midnight(new Date(last).toISOString().slice(0, 10), timeZone);
  if (from >= to || !current()?.allowedCalendars?.length) return unavailable();
  const access = session(http, current);
  const format = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" });
  const events = [];
  const selected = (await access.discover()).filter(calendar => calendar.allowed);
  if (!selected.length) return unavailable();
  let budget = 100_000;
  let bytes = 0;
  const incomplete = () => { partial = true; };
  const local = (at: number, allDay: boolean) => allDay ? new Date(at).toISOString().slice(0, 10) : format.format(at).replace(" ", "T");
  calendars: for (const calendar of selected) {
    const report = await readCaldav(access.guarded, calendar.url, access.authorization, from, to);
    if (!report.complete) return unavailable();
    for (const { event, unknownZone, start, end } of scheduleIntervals(report.text, timeZone, [from, to], [first, last], () => --budget >= 0, incomplete)) {
      const item = { calendar: calendar.name, title: access.clean(event.summary), allDay: event.allDay,
        start: local(start, event.allDay), end: local(end, event.allDay),
        ...(unknownZone ? { timeZoneUnknown: true } : {}),
        ...(event.location ? { location: access.clean(event.location) } : {}) };
      bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
      if (bytes > 64_000 || events.length >= 500) { incomplete(); break calendars; }
      events.push(item);
    }
  }
  access.check();
  const notes = [
    ...(partial ? ["Incomplete results. Reads cover at most 366 days, 500 events and 64 KB. Try a shorter range. Some recurrence data may be unsupported."] : []),
    ...(events.some(event => event.timeZoneUnknown) ? ["The time zone of events marked timeZoneUnknown is not known here. Their times are as written in the calendar, not converted: say so."] : []),
  ];
  return { timeZone, events: events.sort((a, b) => a.start.localeCompare(b.start)), ...(notes.length ? { note: notes.join(" ") } : {}) };
}
