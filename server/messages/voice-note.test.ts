import { expect, it } from "vitest";
import { messageAttachmentTags } from "./message-file.ts";

it("recognizes a timed recording only on its own attachment line", () => {
  const tag = '<attached-file path="clip.wav" name="voice-note-123.wav" timings="[[9,4,0,0.5]]" />';
  expect(messageAttachmentTags(tag)).toEqual([{ kind: "file", path: "clip.wav", name: "voice-note-123.wav" }]);
  expect(messageAttachmentTags("Example: " + tag)).toEqual([]);
});

it("keeps timing metadata out of quoted replies", async () => {
  const { replyExcerpt } = await import("./replies.ts");
  const tag = '<attached-file path="clip.wav" name="voice-note-123.wav" timings="[[9,4,0,0.5]]" />';
  expect(replyExcerpt("echo echo\n\n" + tag)).toBe("echo echo [file]");
});
