// Every place of the server that writes a line at the person's role says whose words it is (Message.provenance), as it
// writes it: server/messages/written-by.ts reads it back, and what those words may do depends on it. A new writer that
// does not say it fails here, files with @ts-nocheck included: spread what the send said (writtenBy, writtenOf,
// queuedLineMarks), the verdict of the turn that opens (botmailConfined.opening), what set the work off (handedOnBy), or
// name it (`provenance`). Listed in GUARD_TESTS (scripts/verify/release/guard-tests.mjs), so every PR runs it.
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const require = createRequire(import.meta.url);
const { parse } = require(require.resolve("@babel/parser", { paths: [dirname(require.resolve("@babel/core/package.json", { paths: [root] }))] }));

/** What gives a line its provenance when it is spread in it. */
const SAYS = /^(?:wrote|opening|(?:host\.)?botmailConfined\.opening\(|(?:writtenBy|writtenOf|queuedLineMarks|handedOnBy)\()/;
/** Rows that are no writer's: never stored, or given their provenance as the turn they open is admitted. */
const ALLOWED = {
  "server/store.ts": [1, "branchMessage: an edited line, whose turn writes the verdict on it as it opens (openingChanges)"],
  "server/turns/start-turn-prepare-admit.ts": [3, "a warm-up and a card's continuation: rows that are never stored"],
  "server/index-leaves/holdDirectMachineTurn.ts": [1, "a card's continuation: a row that is never stored"],
  "server/threads/title-after-reply.ts": [1, "a row made up to name a conversation, never stored"],
};

const bare = (node) => { while (node?.expression && /^(?:TS|Parenthesized)/.test(node.type)) node = node.expression; return node; };
const keyOf = (property) => property.key?.name ?? property.key?.value;

/** The lines at the person's role that `code` writes with nothing that says whose words they are. */
function undeclared(code) {
  const found = [];
  const visit = (node) => {
    if (node.type === "ObjectExpression") {
      const named = new Map(node.properties.filter((one) => one.type === "ObjectProperty").map((one) => [keyOf(one), one]));
      const line = named.has("role") && bare(named.get("role").value)?.value === "user" && named.has("kind");
      const said = named.has("provenance") || node.properties.some((one) => one.type === "SpreadElement" && SAYS.test(code.slice(one.argument.start, one.argument.end)));
      if (line && !said) found.push(node.loc.start.line);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "loc" || key.endsWith("Comments")) continue;
      for (const child of Array.isArray(value) ? value : [value]) if (typeof child?.type === "string") visit(child);
    }
  };
  visit(parse(code, { sourceType: "module", plugins: ["typescript"] }).program);
  return found;
}

const files = readdirSync(join(root, "server"), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".ts") && !/\.(?:test|d)\.ts$/.test(entry.name))
  .map((entry) => relative(root, join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
  .filter((path) => !/\/(?:testing|fixtures|node_modules|routine-smoke)\//.test(path));
const read = (path) => readFileSync(join(root, path), "utf8");

it("every writer of a line at the person's role says whose words it is", { timeout: 60_000 }, () => {
  const writers = files.filter((path) => /\brole: ?["']user["']/.test(read(path)));
  expect(writers.length).toBeGreaterThan(20);
  const found = Object.fromEntries(writers.flatMap((path) => { const lines = undeclared(read(path)); return lines.length ? [[path, lines]] : []; }));
  for (const [path, lines] of Object.entries(found)) expect(lines.length, `${path}:${lines}`).toBe(ALLOWED[path]?.[0] ?? 0);
  expect(Object.keys(found).sort(), "this place is gone: take it out of ALLOWED").toEqual(Object.keys(ALLOWED).sort());
});

it("conversations that come from a file, whole, are taken in here only, with the provenance their lines have", () => {
  const callers = files.filter((path) => /\.importTranscript\(/.test(read(path)));
  expect(callers.sort()).toEqual(["server/backup/team-backup.ts", "server/bots/bot-zip.ts"]);
});

it.each([
  ['store.appendMessage(t, { role: "user", kind: "text", text });', 1],
  ['store.appendMessage(t, { role: "user" as const, kind: "text", text, ...marks });', 1],
  ['store.appendMessage(t, { role: "user", kind: "text", text, provenance: "person" });', 0],
  ['store.appendMessage(t, { role: "user", kind: "text", text, ...writtenOf(item) });', 0],
  ['store.appendMessage(t, { role: "bot", kind: "text", text });', 0],
])("reads %s", (code, count) => {
  expect(undeclared(code)).toHaveLength(count);
});
