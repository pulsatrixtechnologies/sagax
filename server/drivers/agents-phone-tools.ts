// phone_tool, the agents tool that asks the person's own iPhone
// (shared/phone-tools.ts, server/routes/phone-tools.ts). Shown only when the
// harness says a phone of the person speaking is around and offers at least
// one tool (SAGAX_PHONE_TOOLS, the tools it offers), and its `tool` enum
// lists exactly those. The route re-checks the turn, the person and the
// phone on every call. Definition and call live here so agents-catalog.ts
// and agents-call.ts each gain one line.
import { MAX_TIMER_SECONDS } from "../../shared/phone-timers.ts";
import {
  HEALTH_AGGREGATIONS,
  HEALTH_CATEGORIES,
  HEALTH_TOOLS,
  HEALTH_WRITABLE_CATEGORIES,
  PHONE_TOOLS,
  isHealthTool,
  isPhoneTool,
  type HealthToolId,
  type PhoneToolId,
} from "../../shared/phone-tools.ts";

import type { ToolCallContext, ToolCallResult } from "./agents-call-types.ts";
import type { Json } from "./agents-client.ts";

export const PHONE_TOOL_NAME = "phone_tool";

/** The tools a spawned proxy was told the phone offers (comma separated). */
export function phoneToolsFromEnv(value: string | undefined): PhoneToolId[] {
  return (value ?? "").split(",").map((entry) => entry.trim()).filter(isPhoneTool);
}

/** The health tools a spawned proxy was told the phone offers (same list as phone_tool's). */
export function healthToolsFromEnv(value: string | undefined): HealthToolId[] {
  return (value ?? "").split(",").map((entry) => entry.trim()).filter(isHealthTool);
}

const WHAT: Record<PhoneToolId, string> = {
  location: "location: the phone's current position, once (precise true only when street level matters; otherwise it is rounded to about 100 m).",
  contacts: "contacts: search the address book by name (query), returning only the fields you ask for (phone, email, address, birthday, organization), at most limit (default 5, max 10).",
  reminders: "reminders: action list (incomplete reminders, optionally of one list) or create (title, due ISO date, notes, list).",
  calendar: "calendar: action list (from and to as ISO dates, at most 31 days) or create (title, start, end, location, notes).",
  home: "home: action list (homes, their scenes and accessories, optionally one home by name) or run (one scene by its exact name). Running a scene can turn things on or off in that home.",
  alarms: `alarms: list, create (label, hour 0-23, minute 0-59), start_timer (durationSeconds 1-${MAX_TIMER_SECONDS}, optional label), cancel_timer (timerId from start_timer or created.timerId for an alarm).`,
  photos: "photos: the person picks up to max photos (default 1, max 3) on the phone; you receive them as images.",
  photo_library: "photo_library: the phone's photo library (all photos, or only the ones the person chose to share with Sagax: limited true says so). action list_albums (album ids and names), search (album id or name, from and to as ISO dates, favorite, media photo or video; newest first; ids for read and export; pass next back as cursor), read (details of ids: date, file name, size, favorite, position), or export (up to 3 ids, sent to you as images, resized; original true sends the largest that fits). iOS gives no search by person, place name or keyword: use the person's Mac (mac_photos_search) for those.",
  music: "music: Apple Music on the phone, played inside the Sagax app with the person's Apple Music permission. action now_playing, search (query; scope library (default) or catalog, which needs an Apple Music subscription to play; kind songs (default), albums or playlists; ids for play), play (id from search, kind song, album or playlist, the same scope; shuffle), pause, resume, next or previous. iOS does not let an app set the phone's volume.",
  shortcut: "shortcut: run one of the person's Shortcuts by its exact name, with optional text input. You only learn that it started.",
  clipboard: "clipboard: the text on the phone's clipboard. Ask only when the person told you to read it.",
  status: "status: battery, Low Power Mode, network and whether a Focus is on.",
};

export function phoneToolDefinition(tools: readonly PhoneToolId[]) {
  const offered = PHONE_TOOLS.filter((tool) => tools.includes(tool));
  return {
    name: PHONE_TOOL_NAME,
    description: [
      "Use a tool on the person's own iPhone. They approve every request on the phone itself (Refuser, Toujours permettre, Permettre une fois); nothing runs in the background. Ask only for what this request needs, and say why in reason (shown on the phone).",
      ...offered.map((tool) => WHAT[tool]),
      "When the phone has not answered yet you get a request_id: call again with only request_id to keep waiting. A refusal is final for that request: do not ask again unless the person asks.",
    ].join(" "),
    inputSchema: {
      type: "object",
      additionalProperties: false,
      // #4518: only the fields of the offered tools (ARG_KEYS), the call reads no other
      properties: Object.fromEntries(Object.entries({
        tool: { type: "string", enum: offered },
        reason: { type: "string", description: "One short sentence the phone shows: why you need it." },
        precise: { type: "boolean" },
        query: { type: "string" },
        fields: { type: "array", items: { type: "string", enum: ["phone", "email", "address", "birthday", "organization"] } },
        limit: { type: "integer", minimum: 1, maximum: 100 },
        action: { type: "string", enum: ["list", "create", ...(offered.includes("alarms") ? ["start_timer", "cancel_timer"] : []), "run", "list_albums", "search", "read", "export", "now_playing", "play", "pause", "resume", "next", "previous"] },
        scene: { type: "string" },
        home: { type: "string", description: "Home name, when the phone has more than one." },
        label: { type: "string" },
        durationSeconds: { type: "integer", minimum: 1, maximum: MAX_TIMER_SECONDS },
        timerId: { type: "string" },
        hour: { type: "integer", minimum: 0, maximum: 23 },
        minute: { type: "integer", minimum: 0, maximum: 59 },
        list: { type: "string" },
        title: { type: "string" },
        due: { type: "string" },
        notes: { type: "string" },
        from: { type: "string" },
        to: { type: "string" },
        start: { type: "string" },
        end: { type: "string" },
        location: { type: "string" },
        max: { type: "integer", minimum: 1, maximum: 3 },
        album: { type: "string", description: "An album id from list_albums, or its name." },
        favorite: { type: "boolean" },
        media: { type: "string", enum: ["photo", "video", "any"] },
        ids: { type: "array", items: { type: "string" }, description: "Photo ids from search." },
        original: { type: "boolean" },
        cursor: { type: "string", description: "The next value of the previous result." },
        id: { type: "string", description: "A music item id from search." },
        kind: { type: "string", enum: ["songs", "albums", "playlists", "song", "album", "playlist"] },
        scope: { type: "string", enum: ["library", "catalog"] },
        shuffle: { type: "boolean" },
        name: { type: "string" },
        input: { type: "string" },
        request_id: { type: "string", description: "Keep waiting on an earlier request (its other fields are ignored)." },
      }).filter(([key]) => key === "tool" || key === "request_id" || offered.some((tool) => ARG_KEYS[tool].includes(key)))),
      required: ["tool"],
    },
  };
}

const ARG_KEYS: Record<PhoneToolId, readonly string[]> = {
  location: ["reason", "precise"],
  contacts: ["reason", "query", "fields", "limit"],
  reminders: ["reason", "action", "list", "title", "due", "notes", "limit"],
  calendar: ["reason", "action", "from", "to", "title", "start", "end", "location", "notes", "limit"],
  home: ["reason", "action", "home", "scene", "limit"],
  alarms: ["reason", "action", "label", "hour", "minute", "limit", "durationSeconds", "timerId"],
  photos: ["reason", "max"],
  photo_library: ["reason", "action", "album", "from", "to", "favorite", "media", "limit", "cursor", "ids", "original"],
  music: ["reason", "action", "query", "scope", "kind", "limit", "id", "shuffle"],
  shortcut: ["reason", "name", "input"],
  clipboard: ["reason"],
  status: ["reason"],
};

type Outcome = { status?: unknown; tool?: unknown; result?: unknown; error?: unknown; requestId?: unknown };

/** What the bot reads back. Photos come as images beside the text. */
export function phoneOutcomeText(outcome: Outcome): ToolCallResult {
  switch (outcome.status) {
    case "done": {
      const result = (outcome.result ?? {}) as Record<string, unknown>;
      if (outcome.tool === "photos" && Array.isArray(result.images)) {
        const images = (result.images as Array<{ data?: unknown; mimeType?: unknown }>).filter((image) => typeof image.data === "string");
        const text = images.length ? `The person picked ${images.length} photo${images.length > 1 ? "s" : ""} on their phone.` : "The person picked no photo.";
        return { text, passthrough: { content: [{ type: "text", text }, ...images.map((image) => ({ type: "image", data: String(image.data), mimeType: "image/jpeg" }))] } };
      }
      if (outcome.tool === "photo_library" && Array.isArray(result.images)) {
        const images = (result.images as Array<{ id?: unknown; data?: unknown; width?: unknown; height?: unknown }>).filter((image) => typeof image.data === "string");
        const rest = { ...result, images: images.map((image) => ({ id: image.id, width: image.width, height: image.height })) };
        const text = `${images.length} photo${images.length === 1 ? "" : "s"} from the person's phone library, in this order: ${JSON.stringify(rest)}`;
        return { text, passthrough: { content: [{ type: "text", text }, ...images.map((image) => ({ type: "image", data: String(image.data), mimeType: "image/jpeg" }))] } };
      }
      if (outcome.tool === "shortcut") return { text: "The shortcut started on the person's phone. You do not get its output." };
      return { text: JSON.stringify(result) };
    }
    case "denied":
      return { text: "The person refused this on their phone. Do not ask again unless they ask you to.", isError: true };
    case "failed":
      return { text: `The phone could not do it: ${String(outcome.error ?? "unknown error")}`, isError: true };
    case "expired":
      return { text: "The phone did not answer in time. Tell the person; they can open Sagax on their iPhone and ask again.", isError: true };
    case "pending":
      return { text: `Still waiting for the person to approve on their phone. Call ${PHONE_TOOL_NAME} again with request_id "${String(outcome.requestId)}" to keep waiting, or end your turn and say what you are waiting for.` };
    default:
      return { text: "The phone tool gave no answer.", isError: true };
  }
}

export async function callPhoneTool(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const { apiResponse } = context.client;
  let body: Json;
  if (typeof args.request_id === "string" && args.request_id.trim()) {
    body = { request_id: args.request_id.trim() };
  } else {
    if (!isPhoneTool(args.tool)) return { text: `tool is one of: ${PHONE_TOOLS.join(", ")}.`, isError: true };
    const keys = ARG_KEYS[args.tool];
    body = { tool: args.tool, args: Object.fromEntries(Object.entries(args).filter(([key, value]) => keys.includes(key) && value !== undefined && value !== null)) };
  }
  const { ok, body: answer } = await apiResponse("/api/internal/phone-tools", { method: "POST", body: JSON.stringify(body) });
  if (!ok) return { text: String(answer.error ?? "The phone tool is not available in this turn."), isError: true };
  return phoneOutcomeText(answer);
}

// health_read and health_write: Apple Health on the person's own iPhone,
// through the same device link as phone_tool (the route, the owner-only turn
// and the wait are the same). The person chose the categories in Settings >
// Santé and granted each through the HealthKit sheet; the phone checks that
// on every call, so there is no card. What a bot reads is the person's
// conversation content: never copy it into a memory others read.
const HEALTH_PRIVACY = "Health data is the person's own and private: use it only to answer them in this conversation, never save it into a shared or team memory and never send it to anyone else unless the person asks. If the phone says the category is not allowed, tell the person they can allow it in Settings > Santé on their iPhone.";

export function healthToolDefinitions(tools: readonly HealthToolId[]) {
  const offered = HEALTH_TOOLS.filter((tool) => tools.includes(tool));
  return offered.map((name) => name === "health_read"
    ? {
      name,
      description: [
        "Read the person's own Apple Health data from their iPhone, for one category and a date range of at most 92 days: sleep (hours asleep per night), steps, exercise (minutes), heart_rate (bpm), resting_heart_rate (bpm), hrv (ms), mindful_minutes, water (ml), weight (kg), workouts (a list). Daily values come back with their unit.",
        "aggregation is daily_sum (the default for steps, exercise, sleep, mindful_minutes, water) or daily_avg (the default for heart rate, HRV and weight). Say why in reason.",
        "When the phone has not answered yet you get a request_id: call again with only request_id to keep waiting.",
        HEALTH_PRIVACY,
      ].join(" "),
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          category: { type: "string", enum: [...HEALTH_CATEGORIES] },
          from: { type: "string", description: "ISO 8601 start of the range." },
          to: { type: "string", description: "ISO 8601 end of the range (at most 92 days after from)." },
          aggregation: { type: "string", enum: [...HEALTH_AGGREGATIONS] },
          reason: { type: "string", description: "One short sentence: why you need it." },
          request_id: { type: "string", description: "Keep waiting on an earlier request (its other fields are ignored)." },
        },
        required: [],
      },
    }
    : {
      name,
      description: [
        "Add one entry to the person's own Apple Health on their iPhone, only for a category they allowed to write: mindful_minutes (value in minutes), water (value in ml), weight (value in kg), workouts (workout_type and value in minutes, or start and end, with an optional note). start and end default to now.",
        "Ask first when the person did not clearly tell you to record it. Say why in reason.",
        "When the phone has not answered yet you get a request_id: call again with only request_id to keep waiting.",
        HEALTH_PRIVACY,
      ].join(" "),
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          category: { type: "string", enum: [...HEALTH_WRITABLE_CATEGORIES] },
          value: { type: "number", description: "Minutes, millilitres or kilograms, by category." },
          start: { type: "string" },
          end: { type: "string" },
          workout_type: { type: "string", description: "running, walking, cycling, swimming, yoga, strength, hiit or other." },
          note: { type: "string", description: "A short note kept with a workout." },
          reason: { type: "string" },
          request_id: { type: "string", description: "Keep waiting on an earlier request (its other fields are ignored)." },
        },
        required: [],
      },
    });
}

const HEALTH_ARG_KEYS: Record<HealthToolId, readonly string[]> = {
  health_read: ["reason", "category", "from", "to", "aggregation"],
  health_write: ["reason", "category", "value", "start", "end", "workout_type", "note"],
};

/** What the bot reads back, in words that name the phone's situation plainly. */
export function healthOutcomeText(outcome: Outcome): ToolCallResult {
  switch (outcome.status) {
    case "done":
      return { text: JSON.stringify(outcome.result ?? {}) };
    case "denied":
      return { text: "The person's phone refused this. Do not ask again unless they ask you to.", isError: true };
    case "expired":
      return { text: "The person's phone is not reachable right now (it did not answer in time). Tell the person plainly; they can open Sagax on their iPhone and ask again.", isError: true };
    default:
      return phoneOutcomeText(outcome);
  }
}

export async function callHealthTool(name: HealthToolId, args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const { apiResponse } = context.client;
  let body: Json;
  if (typeof args.request_id === "string" && args.request_id.trim()) {
    body = { request_id: args.request_id.trim() };
  } else {
    const keys = HEALTH_ARG_KEYS[name];
    body = { tool: name, args: Object.fromEntries(Object.entries(args).filter(([key, value]) => keys.includes(key) && value !== undefined && value !== null)) };
  }
  const { ok, body: answer } = await apiResponse("/api/internal/phone-tools", { method: "POST", body: JSON.stringify(body) });
  if (!ok) return { text: String(answer.error ?? "Health is not available in this turn."), isError: true };
  return healthOutcomeText(answer);
}
