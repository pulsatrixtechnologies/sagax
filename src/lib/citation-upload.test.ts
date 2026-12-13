import { expect, it, vi } from "vitest";
import { citationAttachment } from "./citations";
import { sendCitationReply } from "./citation-reply";
import { appendDraftAttachments, changeDraftAttachmentPending, currentDraftAttachments, replaceDraftAttachment } from "./drafts";

it.each(["success", "failure", "removed"])("holds a citation for its own pending image: %s", outcome => {
  const draft = `group:studio:${outcome}`;
  const citation = citationAttachment({ ownerType: "group", ownerId: "studio", threadId: outcome, messageId: "memo" },
    { text: "Ink", start: 0, end: 3, prefix: "", suffix: "" }, "Use this");
  const image = { kind: "image" as const, id: "drawing", name: "ink.png", size: 23, mime: "image/png", path: "" };
  appendDraftAttachments(draft, [{ ...image, uploading: true }]);
  changeDraftAttachmentPending(draft, true);
  const dispatch = vi.fn();
  sendCitationReply(dispatch, citation, "group", "studio", outcome);
  expect(dispatch).not.toHaveBeenCalled();
  replaceDraftAttachment(draft, image.id, outcome === "removed" ? null :
    outcome === "failure" ? { ...image, uploadError: "Offline" } : { ...image, path: "gallery/ink.png" });
  changeDraftAttachmentPending(draft, false);
  if (outcome === "success") {
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "sendGroup", text: expect.stringContaining("gallery/ink.png") }));
    expect(currentDraftAttachments(draft)).toEqual([]);
  } else {
    expect(dispatch).not.toHaveBeenCalled();
    expect(currentDraftAttachments(draft)).toContainEqual(expect.objectContaining({ quote: "Ink" }));
  }
});
