// #9918: a server notice a wait posted when it ended reads in the reader's
// language, the way the conversation itself draws it, in the bot preview and
// in the room preview, and follows the language when it changes. A plain
// message stays as written.
import { afterEach, describe, expect, it } from "vitest";

import { groupPreview, preview } from "./preview";
import { setLocale } from "@/lib/i18n";
import type { Bot, Group, Message } from "@/state/store";
import { waitNoticeTool } from "../../../shared/wait-request";

const text = (id: string, body: string, at: number): Message => ({ id, role: "bot", kind: "text", text: body, at }) as Message;

/** The notice the server posts when a file wait fires, as stored: English
 * words for older clients, the key and the values for this one. */
function firedNotice(id: string, at: number): Message {
  return { ...text(id, "the build: done. /r.txt is there now.", at), wait: { id: "w1", status: "fired" },
    tool: waitNoticeTool({ status: "fired", text: "the build: done. /r.txt is there now." }, {
      kind: "file_exists", path: "/r.txt", label: "the build",
    }) } as Message;
}

const bot = (messages: Message[]): Bot => ({ id: "b1", name: "Scout", messages, modelSelection: { instanceId: "claude" } }) as unknown as Bot;
const group = (messages: Message[]): Group => ({ id: "g1", threadId: "g1", name: "Ops", memberIds: ["b1"], defaultResponder: { kind: "mentions" }, bulletin: "", unread: false, createdAt: 1, messages }) as unknown as Group;

describe("a wait's notice in the sidebar previews (#9918)", () => {
  afterEach(() => { setLocale("en"); });

  it("reads a fired file wait in French in the bot preview, once the language changes", () => {
    const messages = [text("m1", "Je surveille la compilation.", 1), firedNotice("m2", 2)];
    setLocale("en");
    expect(preview(bot(messages), messages, [])).toBe("the build: done. /r.txt is there now.");
    setLocale("fr");
    expect(preview(bot(messages), messages, [])).toBe("La compilation : c'est fait. /r.txt est là.");
    setLocale("en");
    expect(preview(bot(messages), messages, [])).toBe("the build: done. /r.txt is there now.");
  });

  it("reads the same notice in French in the room preview", () => {
    const messages = [text("r1", "Le plan est prêt.", 1), firedNotice("r2", 2)];
    setLocale("fr");
    expect(groupPreview(group(messages), [], null, [])).toContain("/r.txt est là");
  });

  it("reads an expired notice in the reader's language", () => {
    const messages = [text("m1", "hello", 1), { ...text("m2", "Stopped waiting for the build after 24 hours.", 2),
      wait: { id: "w1", status: "expired" },
      tool: waitNoticeTool({ status: "expired", text: "Stopped waiting for the build after 24 hours." }, { kind: "file_exists", path: "/r", label: "the build" }) }] as Message[];
    setLocale("fr");
    expect(preview(bot(messages), messages, [])).toBe("J'ai arrêté d'attendre la compilation après 24 heures.");
  });

  it("leaves a plain message as written, whatever the language", () => {
    const messages = [text("m1", "plain words: done. kept as written.", 1)];
    setLocale("fr");
    expect(preview(bot(messages), messages, [])).toBe("plain words: done. kept as written.");
    setLocale("en");
    expect(preview(bot(messages), messages, [])).toBe("plain words: done. kept as written.");
  });
});