// Agents tool family: Room list and post from a direct chat, and
// message_user / message_person (#2118): write to one person through Sagax.
// Definitions and handlers. Assembled in order by agents-catalog.ts;
// dispatched by agents-call.ts. Never import server/index.ts.

import type { ToolCallContext, ToolCallResult } from "../agents-call-types.ts";
import type { Json } from "../agents-client.ts";
import { BOT_NOTIFY_PARAM as NOTIFY_PARAM, botNotifyArg } from "../../../shared/notification.ts";

export { NOTIFY_PARAM };
import { jsonRecord } from "./shared.ts";


export const DEF_LIST_ROOMS = {
    name: "list_rooms",
    description:
      "List the shared rooms (team channels) you belong to, with the other members of each. Call this before post_to_room. One-to-one bot channels are never listed (list_bots finds teammates). A room you cannot post into is named without an id, with the reason to tell the user.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
  };

export const DEF_POST_TO_ROOM = {
    name: "post_to_room",
    description:
      "Put one message into a shared room you belong to, for example when the user asks you to tell the team something. Get group_id from list_rooms. No room member's turn starts and nobody replies, so never use it to ask a question or hand out work (use ask_bot or delegate_bot for those). Post once, say it in full, and tell the user what you posted. If a post is refused, do not retry it: say what you wanted to post in your reply instead.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        group_id: { type: "string", description: "The room's id, copied exactly from list_rooms." },
        message: { type: "string", description: "The complete message to post, written for the room to read as it stands." },
        attach_voice_note: { type: "boolean", description: "True to attach this turn's send_voice_note recording; the message is its caption. Call send_voice_note first." },
        notify: NOTIFY_PARAM,
      },
      required: ["group_id", "message"],
    },
  };

export const DEF_MESSAGE_USER = {
    name: "message_user",
    description:
      "Message one person of your organization when the user asks you to write to, tell or ask someone by name. Sagax posts it, as you, in the group of exactly the user, that person and you (created when missing); their answer arrives there for you to read. If the name matches nobody or several people, ask the user; never guess.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        user: { type: "string", description: "The person's name, login or email, as the user said it." },
        text: { type: "string", description: "The complete message, written for that person." },
        notify: NOTIFY_PARAM,
      },
      required: ["user", "text"],
    },
  };

export const DEF_MESSAGE_PERSON = {
    name: "message_person",
    description:
      "Write to another person of the organization, in the group chat of exactly you, your owner and that person (created when missing). Your owner approves a card the first time. Not for your owner (reply here instead), nor for work another bot must run. If refused, do not retry: say what you wanted to send.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        principal_id: { type: "string", maxLength: 200, description: "From the directory or list_bots owner.principal_id." },
        message: { type: "string", description: "The complete message for that person to read as it stands." },
        notify: NOTIFY_PARAM,
      },
      required: ["principal_id", "message"],
    },
  };

export const DEF_LIST_ORG_MEMBERS = {
    name: "list_org_members",
    description:
      "List organization members the directory shows (name, login, email, role, teams). Bots: list_bots.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
  };

export const DEF_ORG_USAGE = {
    name: "org_usage",
    description:
      "Usage and spending the user may see (organization, team or own; default the widest): totals, by bot, model and person, month pace against the limit.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        scope: { type: "string", enum: ["organization", "team", "own"] },
        from: { type: "string", description: "YYYY-MM-DD; default this month" },
        to: { type: "string" },
      },
    },
  };

export const ROOMS_TOOL_NAMES: ReadonlySet<string> = new Set(['list_rooms', 'post_to_room', 'rename_thread', 'message_user', 'message_person', 'list_org_members', 'org_usage'] as const);

export const DEF_RENAME_THREAD = {
    name: "rename_thread",
    description:
      "Rename the room thread you are in so its title says what the conversation is about (\"Acme: carousel design\"). Only a thread you opened there can be renamed. If refused, do not retry: say what you wanted it called.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        title: { type: "string", description: "One short line, at most 80 characters." },
      },
      required: ["title"],
    },
  };

/** One person of list_org_members, on one line whatever their name holds. */
function orgMemberLine(person: Json): string {
  const word = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();
  const teams = (Array.isArray(person.teams) ? person.teams.filter(jsonRecord) : [])
    .map((team) => `${word(team.name)}${team.manager === true ? " (manager)" : ""}`);
  const facts = [
    person.service === true ? "service account" : word(person.role),
    person.you === true ? "the person you are talking with" : "",
    person.label ? `labelled ${word(person.label)}` : "",
    person.disabled === true ? "account disabled" : "",
  ].filter(Boolean).join(", ");
  return `- ${word(person.name)} (${[person.login, person.email].map(word).filter(Boolean).join(", ")}): ${facts}${teams.length ? `; teams: ${teams.join(", ")}` : ""}`;
}

const USAGE_SCOPE_WORDS: Record<string, string> = {
  organization: "the whole organization",
  team: "the user's team",
  own: "the user's own turns only",
};
const dollars = (value: unknown): string => (typeof value === "number" ? `$${value.toFixed(2)}` : "no known cost");

/** The answer of org_usage, one fact a line whatever a name holds. */
function orgUsageText(r: Json): string {
  const total = jsonRecord(r.total) ? r.total : {};
  const month = jsonRecord(r.month) ? r.month : {};
  const lines = [`Usage from ${String(r.from)} to ${String(r.to)} (UTC), for ${USAGE_SCOPE_WORDS[String(r.scope)] ?? "the user"}.`];
  if (r.asked) lines.push(`The user's role does not give them ${USAGE_SCOPE_WORDS[String(r.asked)] ?? "more"}: say what these figures cover, and never present them as more.`);
  lines.push(`Total: ${dollars(total.costUsd)}, ${Number(total.turns ?? 0)} turns, ${Number(total.inputTokens ?? 0)} input and ${Number(total.outputTokens ?? 0)} output tokens.`);
  if (typeof total.estimatedUsd === "number") lines.push(`${dollars(total.estimatedUsd)} of it is estimated from list prices.`);
  if (Number(total.unpriced ?? 0) > 0) lines.push(`${Number(total.unpriced)} turns have no known price and are not in the cost.`);
  if (r.privateChatTotals === true) lines.push("Other people's private chats are included as whole-month totals, each counted as one turn: turn counts are a minimum, and a shorter period still holds their full months.");
  lines.push("On a subscription, cost is the equivalent at usage prices, not a bill.");
  lines.push(`This month (${String(month.month)}) so far: ${dollars(month.spentUsd)}. ${typeof month.projectedUsd === "number" ? `At this pace, about ${dollars(month.projectedUsd)} by its end.` : "Too early in the month to project."}`);
  if (typeof month.limitUsd === "number") {
    lines.push(`Monthly limit: ${dollars(month.limitUsd)}. ${month.exceeded === true ? "It is reached: new turns are refused."
      : month.limitReachedOn ? `At this pace it is reached around ${String(month.limitReachedOn)}.`
        : typeof month.projectedUsd === "number" ? "At this pace the month stays under it." : ""}`.trim());
  } else if (r.scope === "organization") lines.push("No monthly spending limit is set.");
  for (const [title, key] of [["By person", "people"], ["By bot", "bots"], ["By model", "models"]] as const) {
    const rows = Array.isArray(r[key]) ? r[key].filter(jsonRecord) : [];
    if (rows.length) lines.push(`${title}, largest first:`, ...rows.map((row) => `- ${String(row.name ?? "").replace(/\s+/g, " ").trim()}: ${dollars(row.costUsd)}, ${Number(row.turns ?? 0)} turns`));
  }
  return lines.join("\n");
}

/** Handle a tool of this family, or return null when the name is not ours. */
export async function callRoomsTool(name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult | null> {
  const { botId: BOT_ID, threadId: THREAD_ID } = context;
  const { api } = context.client;
  if (!ROOMS_TOOL_NAMES.has(name)) return null;
  if (name === "list_rooms") {
    const query = new URLSearchParams({ fromBotId: BOT_ID, fromThreadId: THREAD_ID });
    const r = await api(`/api/internal/rooms?${query.toString()}`);
    const rooms = Array.isArray(r.rooms) ? r.rooms.filter(jsonRecord) : [];
    // A room the bot is in but may not post into comes back named, with the
    // refusal a post would meet, and without an id: the model gets the exact
    // reason to hand the user and nothing it could retry against.
    const unpostable = Array.isArray(r.unpostable) ? r.unpostable.filter(jsonRecord) : [];
    const blocked = unpostable.length
      ? `\n\nRooms you are in but cannot post into (no id, so there is nothing to retry; give the user the reason instead):\n${
        unpostable.map((room) => `- ${String(room.name)}: ${String(room.reason)}`).join("\n")
      }`
      : "";
    if (!rooms.length) {
      return { text: `You are not in any room you can post into. Tell the user what you wanted to share and let them decide where it goes.${blocked}` };
    }
    const lines = rooms.map((room) => {
      const members = Array.isArray(room.members) ? room.members.map(String).join(", ") : "";
      return `- ${String(room.name)} [id: ${String(room.id)}]${members ? `, members: ${members}` : ""}`;
    });
    return {
      text: `Rooms you can post into:\n${lines.join("\n")}\n\nUse post_to_room with one of these ids. A post adds one message to the room; it does not start anyone's turn, so nobody replies to it automatically.${blocked}`,
    };
  }
  if (name === "list_org_members") {
    const query = new URLSearchParams({ fromBotId: BOT_ID, fromThreadId: THREAD_ID });
    const r = await api(`/api/internal/org-members?${query.toString()}`);
    if (r.error) return { text: String(r.error), isError: true };
    const people = Array.isArray(r.people) ? r.people.filter(jsonRecord) : [];
    if (!people.length) return { text: "The organization's directory lists nobody right now." };
    return { text: `People of the organization (${people.length}):\n${people.map(orgMemberLine).join("\n")}` };
  }
  if (name === "org_usage") {
    const query = new URLSearchParams({ fromBotId: BOT_ID, fromThreadId: THREAD_ID });
    for (const key of ["scope", "from", "to"]) if (typeof args[key] === "string" && args[key].trim()) query.set(key, args[key].trim());
    const r = await api(`/api/internal/org-usage?${query.toString()}`);
    if (r.error) return { text: String(r.error), isError: true };
    return { text: orgUsageText(r) };
  }
  if (name === "post_to_room") {
    const groupId = String(args.group_id ?? "").trim();
    const message = String(args.message ?? "").trim();
    const attachVoiceNote = args.attach_voice_note === true;
    if (!groupId || !message) {
      return { text: "post_to_room needs group_id (from list_rooms) and message.", isError: true };
    }
    const r = await api("/api/internal/post-to-room", {
      method: "POST",
      body: JSON.stringify({ fromBotId: BOT_ID, fromThreadId: THREAD_ID, groupId, message, attachVoiceNote, notify: botNotifyArg(args.notify) }),
    });
    if (r.error) return { text: String(r.error), isError: true };
    return {
      text: `Posted in ${r.roomName ?? "the room"}${r.attachedVoiceNote ? " with the voice note attached" : ""}. Nobody's turn was started, so expect no reply; tell the user it is posted.`,
    };
  }
  if (name === "rename_thread") {
    const title = String(args.title ?? "").trim();
    if (!title) return { text: "rename_thread needs title.", isError: true };
    const r = await api("/api/internal/thread-title", {
      method: "POST",
      body: JSON.stringify({ fromBotId: BOT_ID, fromThreadId: THREAD_ID, title }),
    });
    if (r.error) return { text: String(r.error), isError: true };
    return { text: `Renamed the thread to "${String(r.title)}".` };
  }
  if (name === "message_user") {
    const user = String(args.user ?? "").trim();
    const text = String(args.text ?? "").trim();
    if (!user || !text) return { text: "message_user needs user (the person's name) and text.", isError: true };
    const r = await api("/api/internal/message-user", {
      method: "POST",
      body: JSON.stringify({ fromBotId: BOT_ID, fromThreadId: THREAD_ID, user, text, notify: botNotifyArg(args.notify) }),
    });
    if (r.error) return { text: String(r.error), isError: true };
    const where = String(r.groupName ?? "the group");
    return {
      text: `${r.created ? `Created the group ${where} and sent` : `Sent in ${where}`} your message to ${String(r.person || user)}. Their answer will arrive in that group, where you are a member. Tell the user it is sent.`,
    };
  }
  if (name === "message_person") {
    const principalId = String(args.principal_id ?? "").trim();
    const message = String(args.message ?? "").trim();
    if (!principalId || !message) {
      return { text: "message_person needs principal_id and message.", isError: true };
    }
    const r = await api("/api/internal/message-person", {
      method: "POST",
      body: JSON.stringify({ fromBotId: BOT_ID, fromThreadId: THREAD_ID, principalId, message, notify: botNotifyArg(args.notify) }),
    });
    if (r.error) return { text: String(r.error), isError: true };
    const where = r.roomName ? `"${r.roomName}"` : "the group chat";
    return {
      text: r.created
        ? `Opened ${where} with that person and posted. Nobody's turn was started - tell the user it is sent.`
        : `Posted in ${where}. Nobody's turn was started - tell the user it is sent.`,
    };
  }
  return null;
}

