// [M-20261210-005] A turn refused before it started because its engine is
// signed out holds that engine for its payer (#3315), except a turn on a model
// of a computer listed under the engine: that turn used no account of it.
import { afterEach, describe, expect, it } from "vitest";

import { activeEngineRefusal, clearEngineRefusal } from "../engines/engine-refusals.ts";
import { createNoteSignedOutTurn } from "./signedOutTurnSelection.ts";

const ENGINE = "demo-signed-out-engine";
const ACCOUNT = "demo-account";
const note = createNoteSignedOutTurn(() => ({
  routineEngineForBot: () => ({ engine: ENGINE, account: ACCOUNT }),
}));
const bot = (model: string) => ({ id: "demo-bot", modelSelection: { instanceId: ENGINE, model } });

afterEach(() => clearEngineRefusal(ENGINE, ACCOUNT));

describe("a turn its engine's sign-in refused before it started", () => {
  it("holds the engine's account for a cloud model", () => {
    note(bot("demo-cloud"), { origin: "person" }, ENGINE);
    expect(activeEngineRefusal(ENGINE, ACCOUNT, Date.now())?.cause).toBe("signed_out");
  });

  it("holds nothing for a model of a computer listed under it", () => {
    note(bot("deskab12cd::demo-local-7b"), { origin: "person" }, ENGINE);
    expect(activeEngineRefusal(ENGINE, ACCOUNT, Date.now())).toBeUndefined();
  });
});
