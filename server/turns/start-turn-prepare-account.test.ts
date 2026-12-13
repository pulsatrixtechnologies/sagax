// [M-20261210-005] #6405: a person's next turn leaves an account whose sign-in
// was refused for another account of the same provider. A model of a computer
// listed under that engine runs on no account of it: it stays where it is.
import { afterEach, describe, expect, it } from "vitest";

import { clearEngineRefusal, noteEngineRefusal } from "../engines/engine-refusals.ts";
import { createAccountRemapStartTurn } from "./start-turn-prepare-account.ts";

const LOCAL = "deskab12cd::demo-local-7b";
const engines = ["demo-first", "demo-second"].map((instanceId) => ({
  instanceId, driverKind: "claudeAgent", models: { options: [{ id: "demo-cloud" }, { id: LOCAL, local: true }] },
}));
const remap = createAccountRemapStartTurn({
  IDENTITY: { kind: "personal" },
  cfg: { instances: [] },
  effectiveBotOwner: () => "pr_demo",
  peerOwnerPrincipal: () => undefined,
  registry: {
    get: (id: string) => engines.find((engine) => engine.instanceId === id),
    access: () => "subscription",
    instances: () => engines,
  },
  resolveTurnSpeaker: () => ({ origin: "person" }),
  speakerPayerMode: () => "owner",
  turnPayer: () => ({ principalId: "pr_demo" }),
  routineEngineForBot: (_bot: unknown, _speaker: unknown, instanceId: string) => ({ engine: instanceId, account: "demo-account", signedIn: instanceId !== "demo-first" }),
} as never);
const turn = (model: string) => ({ opts: {}, text: "hello", bot: { id: "demo-bot", modelSelection: { instanceId: "demo-first", model } } });

afterEach(() => clearEngineRefusal("demo-first", "demo-account"));

describe("a person's turn on an account whose sign-in was refused", () => {
  it("moves a cloud model to the provider's other account, and leaves a model of a computer on its row", async () => {
    noteEngineRefusal({ engine: "demo-first", account: "demo-account", cause: "signed_out", at: Date.now() });
    const cloud = turn("demo-cloud");
    await remap(cloud as never);
    expect(cloud.bot.modelSelection).toEqual({ instanceId: "demo-second", model: "demo-cloud" });
    const onComputer = turn(LOCAL);
    await remap(onComputer as never);
    expect(onComputer.bot.modelSelection).toEqual({ instanceId: "demo-first", model: LOCAL });
  });
});
