import { expect, it, vi } from "vitest";
import { startDictation } from "./dictation-target.mjs";

it("claims the final before the adapter can deliver it again", () => {
  const final = { partial: false, text: "Hello" };
  const insert = vi.fn().mockImplementationOnce(() => session.receive(final));
  const session = startDictation({
    focusedField: () => ({ id: "field", protected: false }),
    insert,
  });
  session.receive(final);
  expect(insert).toHaveBeenCalledTimes(1);
});
