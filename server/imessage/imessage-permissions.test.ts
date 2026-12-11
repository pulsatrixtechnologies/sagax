import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";

import { appleDate } from "../../electron/mac-apps.mjs";
import { askMessagesAutomation, probeAutomation, probeFullDiskAccess, testMessagesConversationNames } from "./imessage-permissions.ts";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixtureHome(): string {
  const home = mkdtempSync(join(tmpdir(), "msg-perm-"));
  dirs.push(home);
  const messages = join(home, "Library", "Messages");
  mkdirSync(messages, { recursive: true });
  const db = new DatabaseSync(join(messages, "chat.db"));
  db.exec(`
    CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, guid TEXT, chat_identifier TEXT, display_name TEXT, service_name TEXT);
    CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT);
    CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
    -- #4158: chat.db's one reader (electron/mac-apps.mjs) lists chats with their messages, as every real chat.db has.
    CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT, date INTEGER, is_from_me INTEGER, handle_id INTEGER, service TEXT);
    CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
    INSERT INTO chat (ROWID, guid, chat_identifier, display_name, service_name)
      VALUES (1, 'iMessage;-;+15145551234', '+15145551234', 'Ada Lovelace', 'iMessage');
    INSERT INTO chat (ROWID, guid, chat_identifier, display_name, service_name)
      VALUES (2, 'SMS;-;+15145555678', '+15145555678', 'Bea Example', 'SMS');
    INSERT INTO handle (ROWID, id, service) VALUES (1, '+15145551234', 'iMessage');
    INSERT INTO chat_handle_join (chat_id, handle_id) VALUES (1, 1);
  `);
  db.close();
  return home;
}

const onMac = process.platform === "darwin";

describe("imessage-permissions", () => {
  it("grants Full Disk Access when chat.db opens", () => {
    const home = fixtureHome();
    // chat.db is a macOS Messages file. Every other platform reports
    // unsupported before it opens the fixture.
    expect(probeFullDiskAccess(home)).toBe(onMac ? "granted" : "unsupported");
  });

  it("denies Full Disk Access when the Messages folder is missing", () => {
    const home = mkdtempSync(join(tmpdir(), "msg-perm-empty-"));
    dirs.push(home);
    expect(probeFullDiskAccess(home)).toBe(onMac ? "denied" : "unsupported");
  });

  it("returns conversation name counts without message bodies", async () => {
    const home = fixtureHome();
    const result = await testMessagesConversationNames(home);
    // Off macOS the probe is unsupported, so the test returns no names.
    if (!onMac) {
      expect(result).toEqual({ conversationCount: 0, names: [] });
      return;
    }
    expect(result.conversationCount).toBe(2);
    expect(result.names).toEqual(expect.arrayContaining(["Ada Lovelace", "Bea Example"]));
    expect(result.names).toHaveLength(2);
    expect(JSON.stringify(result)).not.toMatch(/hello|secret|body/i);
  });

  it("returns an empty test when chat.db cannot open", async () => {
    const home = mkdtempSync(join(tmpdir(), "msg-perm-bad-"));
    dirs.push(home);
    mkdirSync(join(home, "Library", "Messages"), { recursive: true });
    writeFileSync(join(home, "Library", "Messages", "chat.db"), "not-a-db");
    expect(probeFullDiskAccess(home)).toBe(onMac ? "denied" : "unsupported");
    expect(await testMessagesConversationNames(home)).toEqual({ conversationCount: 0, names: [] });
  });
  // Native layer mocked: the status never prompts, the ask goes to Sagax's helper.
  it.runIf(process.platform === "darwin")("reads the live Automation state without prompting", async () => {
    const probe = vi.fn(async () => "denied" as const);
    await expect(probeAutomation(probe as never)).resolves.toBe("denied");
    expect(probe).toHaveBeenCalledWith("messages");
    await expect(probeAutomation((async () => null) as never)).resolves.toBe("unknown");
    await expect(probeAutomation((async () => { throw new Error("helper gone"); }) as never)).resolves.toBe("unknown");
  });

  it.runIf(process.platform === "darwin")("asks for Messages through the request layer", async () => {
    const request = vi.fn(async () => "granted" as const);
    await expect(askMessagesAutomation("/data", request as never)).resolves.toBe("granted");
    expect(request).toHaveBeenCalledWith("/data", "messages");
  });

  // "Value is too large to be represented as a JavaScript number" (2026-11-06):
  // chat.db dates are nanoseconds since 2001, beyond 2^53.
  it("converts BigInt chat.db dates, and old ones stored in seconds", () => {
    expect(appleDate(815692699090360064n)).toBe("2026-11-06T21:18:19.090Z");
    expect(appleDate(815692699)).toBe("2026-11-06T21:18:19.000Z");
    expect(appleDate(0)).toBeNull();
    expect(appleDate(null)).toBeNull();
  });
});
