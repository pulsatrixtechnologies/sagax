// @vitest-environment happy-dom
// #10167: a request that closes without its card on screen (the pinned X,
// another device, its expiry) keeps nothing of what was typed, and neither
// does a sign-in that ended.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { keepQuestionDraft, readQuestionDraft } from "@/lib/question-drafts";
import { readSessionState } from "@/lib/session";
import type { ServerFrame } from "../../../shared/wire";
import { dispatchSendEffects } from "./dispatch-send";
import type { DispatchEnv } from "./dispatch-types";
import { foldLiveFrame, type FoldLiveFrameCtx } from "./fold-live-frame";
import { initialState, type Action } from "./model";

let refuse: number | undefined;
vi.mock("./api", async (original) => ({
  ...await original<typeof import("./api")>(),
  api: vi.fn(async () => {
    if (refuse) throw Object.assign(new Error("no"), { status: refuse });
    return {};
  }),
}));

const KEY = "th:req-1";
const keep = () => keepQuestionDraft(KEY, { drafts: { 0: { picked: ["Lint"] } }, at: 0 });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const env = { stateRef: { current: initialState }, rawDispatch: () => {}, showError: () => {}, dispatch: () => {} } as unknown as DispatchEnv;
const ctx: FoldLiveFrameCtx = {
  rawDispatch: () => {}, dispatch: () => {}, stateRef: { current: initialState },
  clearStream: () => {}, flushDeltas: () => {}, deltaBuffer: { push: () => {} },
  withTaskWrites: (bot) => bot, botPatchQueue: { overlayFor: () => ({}), cancel: () => {} },
  showThreadsRef: { current: false }, refreshInstancesPeripheral: () => {},
};
const patch = (card: Record<string, unknown>) => ({ kind: "message.patch", threadId: "th", message: { id: "m", role: "bot", kind: "options", at: 1, card: { requestId: "req-1", options: [], ...card } } }) as unknown as ServerFrame;
const skip = async () => {
  dispatchSendEffects({ type: "skipCard", threadId: "th", requestId: "req-1" } as Action, env);
  await settle();
};

beforeEach(() => { sessionStorage.clear(); refuse = undefined; });

describe("closing a question forgets its draft", () => {
  it("skipped with an X", async () => {
    keep();
    await skip();
    expect(readQuestionDraft(KEY)).toBeUndefined();
  });

  it("keeps it when the skip did not reach the server", async () => {
    keep();
    refuse = 500;
    await skip();
    expect(readQuestionDraft(KEY)).toBeTruthy();
  });

  it("skipped a card already closed elsewhere", async () => {
    keep();
    refuse = 409;
    await skip();
    expect(readQuestionDraft(KEY)).toBeUndefined();
  });

  it.each([["answered", { answered: "answer" }], ["expired", { expired: true }]])("patched %s by the server", (_name, card) => {
    keep();
    foldLiveFrame(patch(card), ctx);
    expect(readQuestionDraft(KEY)).toBeUndefined();
  });

  it("keeps it on a patch of a card still open", () => {
    keep();
    foldLiveFrame(patch({}), ctx);
    expect(readQuestionDraft(KEY)).toBeTruthy();
  });

  it("forgets every draft when the server refuses the sign-in", async () => {
    keep();
    sessionStorage.setItem("something.else", "kept");
    await readSessionState((async () => new Response("{}", { status: 401 })) as typeof fetch);
    expect(readQuestionDraft(KEY)).toBeUndefined();
    expect(sessionStorage.getItem("something.else")).toBe("kept");
  });
});
