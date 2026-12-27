// The offline brief (#6579): what the desktop keeps of one bot, with the
// date and the hash Settings shows. The visible behaviour: the saved file
// appears when the bot changes, keeps its old date while nothing changes,
// gets a new date and hash when a fact does, and never carries a secret.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { isOwnerOnlyProtected } from "../owner-only-acl.ts";
import {
  MEMORY_HEAD_LINES,
  forgetOfflineBrief,
  offlineBriefFacts,
  offlineBriefHash,
  readStoredOfflineBrief,
  refreshOfflineBrief,
  storeOfflineBrief,
  watchOfflineBriefStores,
} from "./offline-brief.ts";
import { noteOfflineBriefWrite } from "./offline-brief-note.ts";
import { installSkill } from "../skills/skills.ts";
import type { BotRecord } from "../store.ts";
import { writeMemoryDoc } from "../memory/memory-store.ts";
import { writeMemoryFile } from "../workspace/workspace.ts";

let counter = 0;
const dirs: string[] = [];
const freshDir = () => { const dir = mkdtempSync(join(tmpdir(), "omb-offline-brief-")); dirs.push(dir); return dir; };
const freshBotId = () => `brief-bot-${process.pid}-${counter++}`;

afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

const bot = (id: string, extra: Record<string, unknown> = {}) => ({ id, soul: "Careful and brief.", modelSelection: { instanceId: "engine-a", model: "model-a" }, ...extra });

describe("the saved brief", () => {
  it("saves 0600 with the date and the hash, and keeps the old date while the facts do not change", () => {
    const dir = freshDir();
    const first = storeOfflineBrief("bot-1", offlineBriefFacts(bot("bot-1"), "bot-1", []), dir);
    const file = join(dir, "bot-1.json");
    expect(readFileSync(file, "utf8")).toContain(first.hash);
    expect(isOwnerOnlyProtected(file)).toBe(true);
    const again = storeOfflineBrief("bot-1", offlineBriefFacts(bot("bot-1"), "bot-1", []), dir);
    expect(again.savedAt).toBe(first.savedAt);
    expect(again.hash).toBe(first.hash);
    const changed = storeOfflineBrief("bot-1", offlineBriefFacts(bot("bot-1", { soul: "Careful, brief and warm." }), "bot-1", []), dir);
    expect(changed.hash).not.toBe(first.hash);
    expect(changed.savedAt).toBeGreaterThanOrEqual(first.savedAt);
    expect(offlineBriefHash(changed.brief)).toBe(changed.hash);
    expect(readStoredOfflineBrief("bot-1", dir)).toMatchObject({ hash: changed.hash });
  });

  it("carries the soul, the rules, the memory head, the skill names and the model, redacted", () => {
    const botId = freshBotId();
    writeMemoryDoc(botId, "RULES.md", "- Never quote a price. Key: sk-test-abcdef0123456789\n");
    writeMemoryFile(botId, "- The person prefers short answers.\n- Older line\n");
    const facts = offlineBriefFacts(bot(botId, {
      soul: "Be kind. Token sk-test-zyxwvutsrqponmlk.",
      modelSelection: { instanceId: "sk-test-enginecarrier00003344", model: "model-a" },
    }), botId, ["zebra", "apple", "zebra", "field-notes-sk-test-skillcarrier00001122"]);
    expect(facts.soul).not.toContain("sk-test-zyxwvutsrqponmlk");
    expect(facts.rules).toContain("Never quote a price.");
    expect(facts.rules).not.toContain("sk-test-abcdef0123456789");
    expect(facts.memory).toContain("short answers");
    expect(facts.memory.split("\n").length).toBeLessThanOrEqual(MEMORY_HEAD_LINES);
    // A skill name and the model id may carry a secret: the brief keeps the
    // shape and loses the value.
    expect(facts.skills).toHaveLength(3);
    expect(facts.skills[0]).toBe("apple");
    expect(facts.skills.at(-1)).toBe("zebra");
    expect(facts.skills.join(" ")).toContain("field-notes-");
    expect(facts.skills.join(" ")).not.toContain("sk-test-skillcarrier00001122");
    expect(facts.model).toContain("model-a");
    expect(facts.model).not.toContain("sk-test-enginecarrier00003344");
    expect(offlineBriefHash(facts)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refreshOfflineBrief reads the record's own skills and forgetOfflineBrief drops the file", () => {
    const dir = freshDir();
    const botId = freshBotId();
    refreshOfflineBrief({ id: botId, soul: "", assignedSkills: ["b", "a"] }, undefined, dir);
    expect(readStoredOfflineBrief(botId, dir)?.brief.skills).toEqual(["a", "b"]);
    forgetOfflineBrief(botId, dir);
    expect(readStoredOfflineBrief(botId, dir)).toBeNull();
  });
});

describe("the watch", () => {
  type Change = { type: string; botId?: string };
  /** A watch over one fake bot, capturing the store's change listener. */
  const watching = (botId: string, dir: string) => {
    const seen: { listener: ((change: Change) => void) | null } = { listener: null };
    const fake = bot(botId) as unknown as BotRecord;
    const stop = watchOfflineBriefStores({
      store: {
        bot: (id: string) => (id === botId ? fake : null),
        onChange: (fn: (change: Change) => void) => { seen.listener = fn; return () => { seen.listener = null; }; },
      } as unknown as Parameters<typeof watchOfflineBriefStores>[0]["store"],
      dir,
    });
    return { stop, seen };
  };

  it("saves the brief when the bot changes and drops it when the bot is gone", () => {
    const dir = freshDir();
    const botId = freshBotId();
    const { stop, seen } = watching(botId, dir);
    seen.listener?.({ type: "bot", botId });
    const saved = readStoredOfflineBrief(botId, dir);
    expect(saved?.brief.soul).toBe("Careful and brief.");
    expect(saved?.brief.model).toBe("engine-a/model-a");
    seen.listener?.({ type: "bot.erased", botId });
    expect(readStoredOfflineBrief(botId, dir)).toBeNull();
    stop();
  });

  it("saves the brief when a memory or skill write notes one", () => {
    const dir = freshDir();
    const botId = freshBotId();
    const { stop } = watching(botId, dir);
    noteOfflineBriefWrite(botId);
    expect(readStoredOfflineBrief(botId, dir)?.brief.soul).toBe("Careful and brief.");
    stop();
  });

  it("saves the brief when a skill manifest write notes one", () => {
    const dir = freshDir();
    const botId = freshBotId();
    const { stop } = watching(botId, dir);
    const skill = "---\nname: packing-list\ndescription: Lists what to pack.\n---\n\n# packing-list\n";
    expect(installSkill(botId, "local:test", [{ path: "SKILL.md", content: skill }])).not.toHaveProperty("error");
    expect(readStoredOfflineBrief(botId, dir)?.brief.soul).toBe("Careful and brief.");
    stop();
  });
});
