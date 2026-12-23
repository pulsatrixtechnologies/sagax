// A message of a linked Telegram group carries a name its writer chose
// (shared/outside-line.ts). Two shapes of code show such a line as somebody
// it is not: reading the stored name directly, and calling every "user" line
// the person's. Both go through that file, or stand below with their reason.
// The names themselves: shared/outside-name.vectors.json and its tests.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const TREES = ["src", "server", "shared", "electron", "companion/src", "ios", "android"];
const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "locales", "gallery", "Tests", "AppTests", "UITests", "test", "testing", "fixtures"]);

/** The one reader of the stored name on each platform. */
const READERS = ["shared/outside-line.ts", "/CompanionCore/OutsideLine.swift", "/companion/core/OutsideLine.kt"];
const isReader = (path: string) => READERS.some((reader) => path.endsWith(reader));

/** `<message>.sender.name`, also behind a cast's parenthesis, or in SQL. */
const STORED_NAME = /(?<![\w$])([\w$]+)(?:\)|\]|[?!])*\.sender\s*\)*[?!]*\.\s*name\b|\$\.sender\.name/g;
/** `const from = message.sender`, whose name is read further down. */
const STORED_SENDER = /(?:const|let)\s+(\w+)\s*=\s*([\w$]+)[\w$.?!()[\]]*\.sender\s*[;,\n]/g;
/** On the phones, where a message reads its own sender without naming itself. */
const PHONE_NAME = /\bsender[?!]*\.name\b/;
/** What a send carries before it is a line: the signed-in session's own. */
const SENDS = new Set(["input", "context", "item"]);
const NAME_EXCEPTIONS: Record<string, string> = {
  "server/messages/message-search-query.ts": "SQL cannot call the function: recalledFrom puts every row through it",
};

/** `role === "user" ? <a name for the person>`. */
const PERSON_LABEL = /\brole\s*===\s*"user"\s*\?\s*\(?\s*(?:"(?:User|user|Person|You|User message)"|t\("chat\.you"\)|you\b|userName\b|\w+\?\.name \?\? t\("chat\.you"\))/;
const BOT_CHAT = "a bot's own conversation: a group's lines are written into rooms only";
const LABEL_EXCEPTIONS: Record<string, string> = {
  "server/context/compaction-summary.ts": BOT_CHAT,
  "server/context/delta-context.ts": BOT_CHAT,
  "server/turns/turn-context.ts": BOT_CHAT,
  "server/index-leaves/directContext.ts": BOT_CHAT,
  "server/index-leaves/callHandoffHistory.ts": BOT_CHAT,
  "server/index-leaves/readWorkerTurn.ts": BOT_CHAT,
  "server/index-leaves/startOfflineBriefTurn.ts": BOT_CHAT,
  "server/threads/thread-title.ts": BOT_CHAT,
  "server/index.ts": BOT_CHAT,
  "server/team/team-bot-draft.ts": BOT_CHAT,
  "server/voice/call-context.ts": BOT_CHAT,
  "server/voice/live-call.ts": BOT_CHAT,
  "shared/offline-return.ts": BOT_CHAT,
  "src/components/ChatView.tsx-parts/PinnedBanner.tsx": BOT_CHAT,
  "src/components/VoiceCallCard.tsx": "the lines of one Live call, by its call id",
  "src/lib/voice-call-transcript.ts": "the lines of one Live call, by its call id",
  "server/cloud-agents/providers/perspicax.ts": "a cloud agent's run, not a conversation here",
};

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIPPED_DIRS.has(entry.name)) yield* sources(path); }
    else if (/\.(?:tsx?|mjs|cjs|swift|kt)$/.test(entry.name) && !/\.(?:test|node-test)\.\w+$/.test(entry.name)) yield relative(ROOT, join(ROOT, path)).replaceAll("\\", "/");
  }
}
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
const FILES = TREES.flatMap((tree) => [...sources(tree)]).map((path) => ({ path, text: withoutComments(readFileSync(join(ROOT, path), "utf8")) }));

const readsName = (text: string, path = "") => /\.(?:swift|kt)$/.test(path) ? PHONE_NAME.test(text)
  : [...text.matchAll(STORED_NAME)].some((match) => !SENDS.has(match[1] ?? ""))
    || [...text.matchAll(STORED_SENDER)].some(([, alias, owner]) => !SENDS.has(owner!) && new RegExp(`\\b${alias}[?!]*\\.name\\b`).test(text));
const labelsPerson = (text: string) => PERSON_LABEL.test(text) && !/\boutside-line(?:\.ts)?"/.test(text);

describe("who wrote a room's line", () => {
  it("is read through shared/outside-line.ts and its phone twins only", () => {
    const direct = FILES.filter(({ path, text }) => !isReader(path) && readsName(text, path)).map(({ path }) => path);
    expect(direct.sort(), "read the name with lineAuthorName (authorName on the phones)").toEqual(Object.keys(NAME_EXCEPTIONS).sort());
    const readers = FILES.filter(({ path }) => isReader(path));
    expect(readers).toHaveLength(READERS.length);
    for (const { path, text } of readers) expect(readsName(text, path), path).toBe(true);
  });

  it("is never the person just because the line is a user line", () => {
    const labels = FILES.filter(({ text }) => labelsPerson(text)).map(({ path }) => path);
    expect(labels.sort(), "ask isOutsideLine first").toEqual(Object.keys(LABEL_EXCEPTIONS).sort());
  });

  it("catches the shapes it looks for", () => {
    for (const text of ["message.sender?.name", "m.sender!.name", "rows[0].sender.name", "find(x)?.sender?.name", "message.sender!!.name", "json_extract(json, '$.sender.name')", "str(objectOf(m.sender)?.name)", "const from = message.sender;\nreturn from.name;"]) expect(readsName(text), text).toBe(true);
    expect(readsName("guard let sender = message.sender\nsender.name", "A.swift")).toBe(true);
    for (const text of ["input.sender?.name", "sender.name", "lineAuthorName(message)", "bot.name"]) expect(readsName(text), text).toBe(false);
    expect(labelsPerson('const author = message.role === "user" ? "User" : bot')).toBe(true);
    expect(labelsPerson('line.role === "user" ? you : line.name')).toBe(true);
  });
});
