import { expect, it } from "vitest";

import { writtenBy, writtenOf } from "./written-by.ts";

const pressedOn = { threadId: "t-1", messageId: "m-1" };

it("reads what a client says of its words, and the message pressed only for a press", () => {
  expect(writtenBy({})).toEqual({});
  expect(writtenBy({ pressedOn })).toEqual({});
  for (const wrong of ["true", 1, null]) expect(writtenBy({ typed: wrong })).toEqual({});
  expect(writtenBy({ typed: true, pressedOn })).toEqual({ typed: true });
  expect(writtenBy({ typed: false })).toEqual({ typed: false });
  expect(writtenBy({ typed: false, pressedOn: { ...pressedOn, more: 1 } })).toEqual({ typed: false, pressedOn });
  for (const wrong of [null, "m-1", { messageId: "m-1" }, { threadId: "t-1", messageId: 1 }, { threadId: "t-1", messageId: "" }, { threadId: "t-1", messageId: "m".repeat(201) }]) {
    expect(writtenBy({ typed: false, pressedOn: wrong })).toEqual({ typed: false });
  }
  expect(writtenOf({ typed: false, pressedOn, text: "x" } as never)).toEqual({ typed: false, pressedOn });
});
