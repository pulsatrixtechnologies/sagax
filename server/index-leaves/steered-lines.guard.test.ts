// Every place of the server that hands words to an engine in the middle of its turn. The engine may act on them before
// it answers, and their line is written after: the rule must know them first (botmailConfined.joining). A new place fails
// this test until it is read and put in its group.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const SERVER = fileURLToPath(new URL("..", import.meta.url));
/** Writes a line of the conversation, with its marks. */
const LINES = ["index-leaves/acceptDirectSend.ts", "routes/bots-messages-queue.ts", "routes/bots-messages-send.ts", "routes/groups-http-queue.ts"];
/** Writes none that answers a confined turn or was set off by one: a teammate's aside (a confined turn is refused it,
 * mail/bot-inbound-mail.ts), a cloud runner, whose server is the one that steers. */
const NONE = ["routes/internal-bot-chat-handlers.ts", "runner/runner.ts"];

it("words handed to an engine in the middle of its turn are declared before, and until it has answered", () => {
  const found = new Map<string, string>();
  for (const entry of readdirSync(SERVER, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".ts") || entry.name.endsWith(".test.ts")) continue;
    const path = join(entry.parentPath, entry.name);
    const file = relative(SERVER, path).replaceAll("\\", "/");
    if (file.startsWith("testing/")) continue;
    const source = readFileSync(path, "utf8");
    if (/adapter\s*\.steer\(/.test(source)) found.set(file, source);
  }
  expect([...found.keys()].sort()).toEqual([...LINES, ...NONE].sort());
  for (const file of LINES) {
    const source = found.get(file)!;
    expect(source.match(/adapter\s*\.steer\(/g), file).toHaveLength(1);
    expect(source, file).toMatch(/const joined = (?:\w+\.)*joining\([^\n]*\);\n\s*try \{\n\s*steered = await instance\.adapter\s*\.steer\([^;]*;\n\s*\} finally \{ joined\(\); \}/);
  }
});
