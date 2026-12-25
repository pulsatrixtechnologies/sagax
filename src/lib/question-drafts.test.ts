// @vitest-environment happy-dom
// #10167: the draft of a question card survives the card and a reload of its
// step, and a kept value of another shape is never taken for one.
import { beforeEach, expect, it } from "vitest";

import { answerDeviceRequest, type DeviceEnv } from "./device-settings";
import { forgetQuestionDraft, keepQuestionDraft, readQuestionDraft } from "./question-drafts";

beforeEach(() => sessionStorage.clear());

it("keeps the answers and the step per request until they are forgotten", () => {
  keepQuestionDraft("main:req-1", { drafts: { 0: { picked: ["Lint"] } }, at: 2, failed: true });
  expect(readQuestionDraft("main:req-1")).toEqual({ drafts: { 0: { picked: ["Lint"] } }, at: 2, failed: true });
  expect(readQuestionDraft("main:req-2")).toBeUndefined();
  forgetQuestionDraft("main:req-1");
  expect(readQuestionDraft("main:req-1")).toBeUndefined();
});

it("ignores what it cannot read, and keeps nothing for a card without a request", () => {
  sessionStorage.setItem("sagax.questionDraft.v1:main:req-1", "{not json");
  expect(readQuestionDraft("main:req-1")).toBeUndefined();
  sessionStorage.setItem("sagax.questionDraft.v1:main:req-1", '{"drafts":null,"at":-1}');
  expect(readQuestionDraft("main:req-1")).toBeUndefined();
  keepQuestionDraft(undefined, { drafts: {}, at: 0 });
  expect(sessionStorage.length).toBe(1);
});

it("keeps none once the device setting leaves the organization server", async () => {
  keepQuestionDraft("main:req-1", { drafts: {}, at: 0 });
  const env = { ogb: { serverMode: { leave: async () => ({ left: true }) } }, isPreferenceKey: () => false } as unknown as DeviceEnv;
  expect(await answerDeviceRequest({ op: "set", key: "device.serverMode", value: "leave" }, env)).toMatchObject({ value: '{"left":true}' });
  expect(readQuestionDraft("main:req-1")).toBeUndefined();
});
