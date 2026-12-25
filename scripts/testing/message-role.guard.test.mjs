// "Not a bot's line" is not "the person's line": a message can also come from
// outside, and a role that was lost reads as outside (shared/outside-line.ts).
// This guard fails when any file, those with @ts-nocheck included, tests the
// bot alone and gives every other line one answer. Ask for the person's lines
// (`role === "user"`), or answer for the three roles (byRole). The shapes:
// scripts/testing/message-role-scan.mjs. Listed in GUARD_TESTS
// (scripts/verify/release/guard-tests.mjs), so every PR runs it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { hostTimeout } from "../../server/testing/host-timeout.ts";
import { scanMessageRoles } from "./message-role-scan.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const READ = /\.(?:[cm]?[jt]s|[jt]sx|swift|kts?|java|py|html|sh|m|sql)$/;
const TESTS = /\.(?:test|spec|node-test)\.[cm]?[jt]sx?$|(?:^|\/)(?:Tests|UITests|AppTests|test|androidTest)\//;
const SKIPPED = /^third_party\/|(?:^|\/)node_modules\//;

/** The places that may give "not a bot's" one answer, as `file: code`, each
 * with the reason no outside line is taken for the person's there. */
const ALLOWED = {
  'server/agent-api.ts: role === "agent"': "shapes the words of an entry whose role, outside included, is returned beside them",
  'server/cloud-agents/providers/claude.ts: line.role === "assistant"': "a cloud run's own transcript, not a conversation here",
  'server/drivers/anthropic-compat.ts: message.role === "assistant"': "the wire format of a model request: outside lines are marked before it",
  'server/drivers/openai-responses.ts: message.role === "assistant"': "the wire format of a model request: outside lines are marked before it",
  'server/index-leaves/startOfflineBriefTurn.ts: row.role === "user"': "the wire format of a model request: rows are filtered to the person's and the bot's before it",
  'server/store.ts: message.role !== "bot"': "scrubs only what a bot wrote; every other line is stored as it is, its role with it",
  'server/team/team-bot-draft.ts: line.role === "user"': "labels a replay entry, whose type has two roles: the person's and the bot's",
  'server/turns/reply-to-turn.ts: message.role === "bot"': "counts through isPersonTurnLine, which asks for the person's lines",
  'shared/offline-return.ts: line.role === "user"': "labels a returned line, whose type has two roles: the person's and the bot's",
  'shared/routine-result.ts: message.role !== "bot"': "gives the line back unchanged",
  'src/components/GroupView.tsx-parts/RoomMessageItem.tsx: m.role !== "bot"': "a bubble's shape: roomAuthor says whose it is",
  'src/components/GroupView.tsx-parts/RoomTextMessage.tsx: m.role !== "bot"': "a bubble's shape: roomAuthor says whose it is",
  'src/components/Sidebar.tsx-parts/preview.ts: last.role === "bot"': "the lines after it go through otherAuthorName, which names an outside writer",
  'src/components/Sidebar.tsx-parts/preview.ts: last.role !== "bot"': "asks otherAuthorName first, which names an outside writer",
  'src/lib/room-speaker.ts: earlier.role !== "bot"': "only says that a bot's name is shown again after somebody else's line",
  'ios/App/Call/CallViews.swift: role == .bot ? SpokenText.transcriptText(raw) : raw': "the words as spoken; the line's side asks for .user, and its writer is said",
};

const find = (path, text) => scanMessageRoles(path, text).map(({ line, form, code }) => ({ key: `${path}: ${code}`, at: `${path}:${line} [${form}] ${code}` }));

describe("a line that is not a bot's", () => {
  it("is never taken for the person's by default, in any file", { timeout: hostTimeout(180_000) }, () => {
    const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 })
      .split("\0").filter((path) => READ.test(path) && !TESTS.test(path) && !SKIPPED.test(path));
    expect(files.length).toBeGreaterThan(5_000);
    const found = files.flatMap((path) => {
      let text;
      try { text = readFileSync(join(root, path), "utf8"); } catch { return []; } // deleted, not committed yet
      return find(path, text);
    });
    expect(found.filter(({ key }) => !(key in ALLOWED)).map(({ at }) => at), 'ask for `role === "user"`, or answer for each role with byRole').toEqual([]);
    const keys = new Set(found.map(({ key }) => key));
    expect(Object.keys(ALLOWED).filter((key) => !keys.has(key)), "this place is gone: take its line out of ALLOWED").toEqual([]);
  });

  it.each([
    ["a ternary", 'const who = m.role === "bot" ? "Bot" : "You";'],
    ["a ternary, the other way", 'const who = m.role !== "bot" ? "You" : "Bot";'],
    ["a ternary under @ts-nocheck", '// @ts-nocheck\nexport const who = (m) => m?.role == "bot" ? m.from.name : userName;'],
    ["a ternary with one more condition", 'const who = m.role === "bot" && m.kind === "text" ? "Bot" : "You";'],
    ["a cast", 'const who = (m as any).role === ("bot" as string) ? "Bot" : name(m);'],
    ["a key in brackets", 'const who = m["role"] === "bot" ? "Bot" : name(m);'],
    ["a list", 'const who = ["bot"].includes(m.role) ? "Bot" : name(m);'],
    ["a named test", 'const isBot = m.role === "bot"; const who = isBot ? "Bot" : name(m);'],
    ["a test in a function", 'const isBot = (m) => m.role === "bot"; const who = !isBot(m) ? name(m) : "Bot";'],
    ["a role in a variable", 'const { role } = m; const said = role; const who = said === "bot" ? "Bot" : name(m);'],
    ["an else", 'if (m.role === "bot") bots.push(m); else asks.push(m);'],
    ["a branch for all but bots", 'if (m.role !== "bot") asks.push(m);'],
    ["the rest of a loop", 'for (const m of rows) { if (m.role === "bot") { last = m; continue; } if (!m.text) continue; asks.push(m.text); }'],
    ["the rest of a function", 'function who(m) { if (m.role === "bot") return "Bot"; return "You"; }'],
    ["a filter", 'const asks = rows.filter((m) => m.role !== "bot");'],
    ["a filter, negated", 'const asks = rows.filter((m) => !(m.role === "bot") && m.text);'],
    ["a value", 'const mine = { user: m.role !== "bot" };'],
    ["and, or", 'const who = (m.role === "bot" && "Bot") || name(m);'],
    ["a default", 'switch (m.role) { case "bot": return "Bot"; default: return "You"; }'],
    ["a default shared with the person", 'switch (m.role) { case "bot": return "Bot"; case "user": default: return "You"; }'],
    ["the rest of a case", 'switch (m.kind) { case "text": if (m.role === "bot") break; asks.push(m); }'],
    ["a table", 'const who = { bot: "Bot" }[m.role] ?? "You";'],
    ["a chain that ends on the person", 'const who = m.role === "user" ? "You" : m.role === "bot" ? "Bot" : "You";'],
    ["a model's history", 'const who = entry.role === "assistant" ? "Assistant" : "User";'],
    ["a model's history, the other way", 'const who = entry.role === "user" ? "User" : "Assistant";'],
    ["a filter through a named test", 'const isMine = (m) => m.role !== "bot"; const asks = rows.filter(isMine);'],
    ["a Set test", 'const BOTS = new Set(["bot", "assistant"]); if (BOTS.has(m.role)) bots.push(m); else asks.push(m);'],
    ["a default in a destructured parameter", 'function line({ role = "user" }) {}'],
    ["a lost role", 'const role = m.role ?? "user";'],
    ["a lost role in a parameter", 'function line(text, role = "user") {}'],
    ["a lost role in a schema", 'const line = z.object({ role: z.enum(["bot", "user"]).catch("user") });'],
    ["a component", 'const Row = ({ m }) => <div>{m.role === "bot" ? <Bot /> : <Mine />}</div>;'],
    ["SQL", 'db.prepare("SELECT text FROM messages WHERE role != \'bot\'");'],
    ["a column", 'db.exec("CREATE TABLE t (role TEXT NOT NULL DEFAULT \'user\')");'],
  ])("is caught in %s", (_shape, code) => {
    expect(scanMessageRoles("src/naive.tsx", code)).not.toEqual([]);
  });

  it.each([
    ["a.swift", 'let who = message.role == .bot ? "Bot" : "You"'],
    ["a.swift", "if message.role != .bot { asks.append(message) }"],
    ["a.swift", "if message.role == .bot {\n  bots += 1\n} else {\n  asks += 1\n}"],
    ["a.swift", 'switch message.role {\ncase .bot: return "Bot"\ndefault: return "You"\n}'],
    ["a.swift", "let role = Role(rawValue: raw) ?? .user"],
    ["a.swift", 'guard message.role == .bot else { return "You" }'],
    ["a.kt", 'val who = if (message.role == Message.Role.BOT) "Bot" else "You"'],
    ["a.kt", 'val who = when (message.role) {\n  Message.Role.BOT -> "Bot"\n  else -> "You"\n}'],
    ["a.kt", "val asks = rows.filter { it.role != Message.Role.BOT }"],
    ["a.kt", "val role: Role = Role.USER,"],
    ["a.py", 'who = "Bot" if row["role"] == "bot" else "You"'],
  ])("is caught in %s: %s", (path, code) => {
    expect(scanMessageRoles(path, code)).not.toEqual([]);
  });

  it.each([
    ["src/a.ts", 'const asks = rows.filter((m) => m.role === "user");'],
    ["src/a.ts", 'const who = m.role === "user" ? "You" : m.role === "bot" ? "Bot" : outsideWriter(m.sender?.name);'],
    ["src/a.ts", 'const who = byRole(m, { user: () => "You", bot: () => "Bot", outside: () => "Telegram" });'],
    ["src/a.ts", 'function who(m) { if (isOutsideLine(m)) return lineAuthorName(m); return m.role === "bot" ? "Bot" : m.sender?.name; }'],
    ["src/a.ts", 'for (const m of rows) { if (m.role === "bot") { last = m; continue; } if (m.role !== "user") continue; asks.push(m.text); }'],
    ["src/a.ts", 'if (m.role !== "bot") return null; reply(m);'],
    ["src/a.ts", 'const from = m.role === "bot" ? m.from : undefined;'],
    ["src/a.ts", 'if (m.role !== "user" && m.role !== "bot") return; keep(m);'],
    ["src/a.ts", 'switch (m.role) { case "bot": return "Bot"; case "user": return "You"; default: return "Telegram"; }'],
    ["src/a.tsx", 'const Row = () => <div role="button" />;'],
    ["a.swift", "guard message.role != .bot else { return nil }"],
    ["a.swift", 'switch message.role {\ncase .bot: "Bot"\ncase .user: "You"\ncase .outside: "Telegram"\n}'],
    ["a.kt", "if (message.role != Message.Role.BOT) return null"],
    ["server/a.ts", "const SQL = \"SELECT 1 FROM messages WHERE role NOT IN ('bot', 'user')\";"],
  ])("is left alone when each role is asked for (%s: %s)", (path, code) => {
    expect(scanMessageRoles(path, code)).toEqual([]);
  });
});
