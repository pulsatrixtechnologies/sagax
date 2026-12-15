// @vitest-environment happy-dom
// A message cancelled before it leaves (the row's "Cancel reply", while a
// settings save is still pending): only words that left the message box go
// back into it. A chosen follow-up suggestion never touched the box, so its
// cancel must leave the draft being typed and its files exactly as they are
// (review of the pull request that sends a chosen suggestion at once).
import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn());
vi.mock("./api", async (original) => ({ ...await original<typeof import("./api")>(), api }));

import type { Attachment } from "@/lib/composer-attachments";
import { appendDraftAttachments, currentDraftAttachments, currentDraftText, replaceComposerDraft, restoreComposerDraft } from "@/lib/drafts";
import { followUpSend } from "@/lib/follow-up-composer";
import { cancelLocalSend, resetSendCancel } from "@/lib/send-cancel";
import { dispatchSendEffects } from "./dispatch-send";
import type { DispatchEnv } from "./dispatch-types";
import type { Action } from "./model";

const draftId = "bot:nimbus:main";
const file: Attachment = { kind: "file", id: "upload-1", name: "notes.txt", size: 12, path: "/uploads/notes.txt" };

/** A send that waits on a settings save, as in the app; `release` ends the wait. */
function waitingSend(action: Extract<Action, { type: "send" }>) {
  let release = () => {};
  const rawDispatch = vi.fn();
  dispatchSendEffects(action, {
    rawDispatch,
    stateRef: { current: { bots: [], freshTopic: {} } },
    waitForExecutionSettings: () => new Promise<void>((done) => { release = done; }),
    showError: vi.fn(),
    persistCard: vi.fn(),
    executionBotsBeforeAction: [],
  } as unknown as DispatchEnv);
  return { rawDispatch, release: () => release() };
}

beforeEach(() => {
  api.mockReset();
  resetSendCancel();
  localStorage.clear();
  restoreComposerDraft(draftId, { text: "", attachments: [] });
  replaceComposerDraft(draftId, "A draft I am still writing");
  appendDraftAttachments(draftId, [file]);
});

it("cancelling a chosen suggestion removes it and leaves the draft and its file as they were", async () => {
  const action = followUpSend({ botId: "nimbus", threadId: "main" }, "Close the ticket") as Extract<Action, { type: "send" }>;
  const { rawDispatch, release } = waitingSend(action);
  expect(cancelLocalSend(action.sendId!)).toBe("cancelled");
  release();
  await expect.poll(() => rawDispatch.mock.calls[0]?.[0]).toEqual({ type: "optimisticMessageRemoved", threadId: "main", sendId: action.sendId });
  expect(api).not.toHaveBeenCalled();
  expect(currentDraftText(draftId)).toBe("A draft I am still writing");
  expect(currentDraftAttachments(draftId)).toEqual([file]);
});

it("cancelling a message typed in the message box still puts its words back there", async () => {
  // the box was emptied by the send, as the composer does
  restoreComposerDraft(draftId, { text: "", attachments: [] });
  const { rawDispatch, release } = waitingSend({ type: "send", botId: "nimbus", threadId: "main", text: "Close the ticket", sendId: "typed", fromMessageBox: true });
  expect(cancelLocalSend("typed")).toBe("cancelled");
  release();
  await expect.poll(() => rawDispatch.mock.calls[0]?.[0]).toEqual({ type: "optimisticMessageRemoved", threadId: "main", sendId: "typed" });
  expect(api).not.toHaveBeenCalled();
  expect(currentDraftText(draftId)).toBe("Close the ticket");
});
