import assert from "node:assert/strict";
import test from "node:test";
import { startDictation } from "./dictation-target.mjs";

const final = { partial: false, text: "One phrase" };

function setup(initial = "first", protectedField = false) {
  const insertions = [];
  let field = { id: initial, protected: protectedField };
  const session = startDictation({
    focusedField: () => field && { ...field },
    insert: (id, text) => insertions.push([id, text]),
  });
  return { session, insertions, focus(next) { field = next; } };
}

test("only the first final reaches the original field", () => {
  const { session, insertions, focus } = setup();
  session.receive({ partial: true, text: "One" });
  assert.deepEqual(insertions, []);
  session.receive(final);
  session.receive(final);
  focus({ id: "second", protected: false });
  session.receive(final);
  assert.deepEqual(insertions, [["first", final.text]]);
});

for (const target of [null, { id: "second", protected: false }, { id: "first", protected: true }]) {
  test(`a lost or unsafe target ends the session: ${JSON.stringify(target)}`, () => {
    const { session, insertions, focus } = setup();
    focus(target);
    session.receive(final);
    focus({ id: "first", protected: false });
    session.receive(final);
    assert.deepEqual(insertions, []);
  });
}

test("a protected field cannot become a target mid-session", () => {
  const { session, insertions, focus } = setup("first", true);
  focus({ id: "first", protected: false });
  session.receive(final);
  assert.deepEqual(insertions, []);
});

test("cancellation discards a late final", () => {
  const { session, insertions } = setup();
  session.cancel();
  session.receive(final);
  assert.deepEqual(insertions, []);
});
