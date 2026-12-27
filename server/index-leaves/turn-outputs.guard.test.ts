// What a turn can do through the server (every internal route, every tool of the agents' API), and what becomes of the
// mark of a confined turn there (server/index-leaves/botmailConfined.ts). A route or a tool this file does not know fails
// the test until it is read and put in its group. The starts themselves are in server-starts.guard.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { AGENT_TOOL_NAMES } from "../agent-api.ts";
import type { ConfinedWriteKind } from "../approvals/confined-writes.ts";
import { botmailConfinedInternalRefusal } from "../mail/bot-inbound-mail.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PREFIX = "/api/internal/";

/** Refused to a confined turn: work the mark would not follow, or a saved secret. `with`: only that action of the route. */
const REFUSED: Record<string, { with?: string }> = Object.fromEntries([
  "agent-sessions/send", "ask-bot", "delegate-bot", "coordinate-bots", "post-to-room", "create-room", "manage-room", "threads", "retry-thread", "create-bot",
  "agent-api/create_agent", "agent-api/delete_agent", "team-setup-requests", "routine-requests", "routine-run", "act", "settings", "approvals",
  "cloud-agents/launch", "cloud-agents/follow_up", "credentials/request", "credentials/secret", "credentials/http", "request-credential", "openapi",
].map((path) => [path, {}]));
Object.assign(REFUSED, { waits: { with: "a follow-up" }, "event-subscriptions": { with: "create" }, "grok-bridge": { with: "grok_send" } });

/** Starts a turn, now or later: the mark goes with it. */
const FOLLOWED = [
  "agent-api/send_prompt", // botRequestConversation.ts, startAgentPrompt.ts, agentReplyWakes.ts
  "run-with-engine", "compare-engines", // a conversation opened confined
  "route-message", // the person's words, queued, or a parallel task opened confined
  "claude-artifact", // the comments of a published page (claude-artifacts/tracked.ts)
  "phone-call", "phone-call/owner", "place-call", // the end of the call wakes the bot (dispatchSecretResume.ts)
];

/** Installs or writes for later turns, writes to a person of the organization or deletes a page: nothing before the
 * person's yes on a card (approvals/confined-writes.ts, asked by internal-memory-writes.ts, internal-rooms-threads.ts,
 * internal-integrations-confined.ts, internal-message-user.ts and artifacts.ts). A checklist line approved so still starts
 * confined runs (heartbeat/heartbeat.ts). */
const AFTER_YES: Record<string, ConfinedWriteKind[]> = {
  memory: ["memory"], "memory/log": ["memory-log"], "memory/record/add": ["memory-record"], "team-memory": ["team-memory"], "group-memory": ["group-memory"],
  "workspace/rules": ["rules"], "workspace/docs": ["docs"], "thread-title": ["thread-title"], "mcp-servers": ["service", "mcp-server"],
  // once sent, a line marked as shown to that person (shownFor): a button they press on it is confined, their own words are not
  "message-user": ["person-message"],
  // what a page refreshes itself with, and its deletion; the page's document is written at once and its card in the chat is marked as it is written
  artifacts: ["page-source", "page-delete"],
};

/** Shows the person something to answer: the store marks it as it is written, and the answer is confined. */
const SHOWN = [
  "options-card", "profile-requests", "model-requests", "rule-requests", "bot-deletion-requests", "plugin-team-import-requests", "skills/stage", "proactive/propose", "request-sign-in",
  "github-connect", "connector-setup/open", "meetings/join", "terminal/offer", "phone-tools", "phone/claim", "computer/select", "attach-file", "voice-note", "send-meme", "image", "video",
  "research", "resource-usage/start", "shape-avatar/generate", "voice-call/chat-post", "remote-sessions/publish",
];

/** Calls a tool of the person's places and accounts, under the turn's own approval level (confined: Ask). */
const TOOLS = [
  "browser/mcp", "computer/mcp", "computer-control", "computer/journal", "sandbox/mcp", "desktop/mcp", "workplace/mcp", "messages/mcp", "personal-mcp", "perspicax/mcp", "perspicax/tool", "connectors/mcp",
  "call-connector", "data/mcp", "vm-exec", "host-computer", "shared-computers", "copy-between-computers", "remote-sessions/exec", "remote-sessions/snapshot",
];

/** Writes to a person of the organization, behind a card of its own in any turn: a line marked as shown to them (shownFor).
 * A button they press on it is confined, their own words are not. */
const PEOPLE = ["message-person"];

/** The person's lists, the notes on a page and leases: starts nothing by itself, nothing to press. */
const NOTES = [
  "memory/record", "task-list", "page-comments", "page-records", "phone-line-contact", "perspicax/claims",
];

/** Belongs to the turn under way and ends with it, or stops something. */
const HERE = [
  "hook", "mcp-audit", "tool-result", "widget-check", "progress", "reaction", "reply-notify", "waits/cancel", "voice-call/end", "phone-call/dtmf", "phone-call/hangup", "phone-call/transfer", "send-dtmf",
  "hang-up", "transfer", "web-search",
];

/** Only reads. */
const READS = [
  "agents", "assignment-status", "connectors", "org-members", "org-usage", "recall-topic", "room-targets", "rooms", "routines", "self-knowledge", "send-status", "session-read", "session-search", "skills", "skills-find",
  "team-setup-catalog", "terminal/resources", "workspace/read", "workspace/search",
];

/** Matched by their beginning in code, each action read in its own file: the agents' API (its tools are below), the
 * coding sessions (list, read, send), the cloud agents, the connectors, a delegation or a conversation listened to
 * (reads), a thread (close), a remote session. */
const FAMILIES = ["", "agent-api/", "agent-sessions/", "cloud-agents/", "connectors/", "delegations/", "listening/", "remote-sessions/", "threads/"];

function routes(): string[] {
  const found = new Set<string>();
  for (const folder of ["server", "shared", "business/server"]) for (const entry of readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".ts") || /\.test\.ts$|\.d\.ts$|\.generated\.ts$/.test(entry.name)) continue;
    const path = join(entry.parentPath, entry.name).replaceAll("\\", "/");
    if (/\/(testing|fixtures|node_modules|routine-smoke)\//.test(path)) continue;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (/^\s*(\/\/|\/?\*)/.test(line)) continue;
      for (const [, route] of line.replace(/\s\/\/ .*$/, "").matchAll(/["'`]\/api\/internal\/([\w/-]*)/g)) found.add(route!);
    }
  }
  return [...found].sort();
}

const refused = (route: string, action?: unknown) => botmailConfinedInternalRefusal(`${PREFIX}${route}`, "POST", action)?.code === "botmail_confined";

it("knows every internal route of the server, and what becomes of a confined turn's mark there", () => {
  const known = [...Object.keys(REFUSED), ...FOLLOWED, ...Object.keys(AFTER_YES), ...SHOWN, ...TOOLS, ...PEOPLE, ...NOTES, ...HERE, ...READS, ...FAMILIES];
  expect(new Set(known).size, "each in one group").toBe(known.length);
  expect([...new Set([...routes(), "agent-api/send_prompt"])].sort()).toEqual(known.filter((route) => route !== "").concat("").sort());
});

it("refuses a confined turn what it says it refuses, and nothing else", () => {
  for (const [route, { with: action }] of Object.entries(REFUSED)) {
    expect(refused(route, action), route).toBe(true);
    if (action) expect(refused(route), `${route}, any other action`).toBe(false);
  }
  for (const route of [...FOLLOWED, ...Object.keys(AFTER_YES), ...SHOWN, ...TOOLS, ...PEOPLE, ...NOTES, ...HERE, ...READS]) expect(refused(route), route).toBe(false);
});

it("knows every tool of the agents' API", () => {
  const reads = ["list_agents", "find_agents", "get_agent", "await_turn", "read_transcript", "read_transcript_page", "read_latest_page", "read_latest_page_with_threads", "read_transcript_cold", "read_transcript_attachment", "list_agent_models"];
  // refused to every bot by the host (server/index.ts): a person's AI client only
  const persons = ["update_agent_model", "update_agent_settings", "create_routine", "update_routine", "delete_routine"];
  expect([...AGENT_TOOL_NAMES].sort()).toEqual([...reads, ...persons, "send_prompt", "create_agent", "delete_agent"].sort());
});

it("holds each of those writes for the person's yes, and carries out no other kind", () => {
  const source = (path: string) => readFileSync(join(ROOT, "server", path), "utf8");
  const asked = ["routes/internal-memory.ts", "routes/internal-rooms-threads.ts", "routes/internal-integrations-confined.ts", "routes/internal-message-user.ts", "routes/artifacts.ts"].map(source).join("\n");
  const kinds = [...source("approvals/confined-writes.ts").split("export type ConfinedWriteKind =")[1]!.split(";")[0]!.matchAll(/"([\w-]+)"/g)].map(([, kind]) => kind!);
  expect(Object.values(AFTER_YES).flat().sort()).toEqual([...kinds].sort());
  for (const kind of kinds) expect(asked.includes(`write(capability, "${kind}"`) || asked.includes(`kind: "${kind}"`), kind).toBe(true);
  // no route of the memory writes around it
  expect(source("routes/internal-memory.ts")).not.toMatch(/deps\.(?:updateMemory|updateGroupMemory|appendMemoryLog|updateRules|updateDoc|saveTeamMemory)\(/);
});
