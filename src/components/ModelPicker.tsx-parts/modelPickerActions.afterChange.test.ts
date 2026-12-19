// #8701: the picker's handlers tell their caller when a pick changed the
// bot's model or mode (`afterChange`), so a layout whose box opens a new
// conversation on a model change can. The same model again, a bot in a turn
// and an effort change tell nothing; without the callback nothing changes.
import { describe, expect, it, vi } from "vitest";
import type { Bot, InstanceInfo, ModelSelection } from "@/state/store";
import { makeModelPickerActions, type ModelPickerActionsCtx } from "./modelPickerActions";

const instance = (instanceId: string) => ({
  instanceId, driverKind: "claude", displayName: instanceId,
  models: { options: [{ id: "one", label: "One" }, { id: "two", label: "Two" }] },
}) as unknown as InstanceInfo;

function actions(selection: ModelSelection, extra: Partial<ModelPickerActionsCtx> = {}, busy = false) {
  const dispatch = vi.fn();
  const afterChange = vi.fn();
  const bot = { id: "nova", threadId: "t-nova", busy, modelSelection: selection } as unknown as Bot;
  const made = makeModelPickerActions({
    getState: () => ({ bots: [bot] }), dispatch, bot, viewerLocal: false, selection, autoOn: selection.auto === true,
    busyUpdatesBotDefault: false, notAllowed: () => false, closeAll: vi.fn(), afterChange, ...extra,
  });
  return { ...made, dispatch, afterChange };
}

describe("afterChange: a pick that changed the model or the mode (#8701)", () => {
  it("another model: the model is written, then the caller is told", () => {
    const { pick, dispatch, afterChange } = actions({ instanceId: "a", model: "one" });
    pick(instance("a"), "two");
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "setModel", botId: "nova", updateBotDefault: true, selection: expect.objectContaining({ model: "two" }) }));
    expect(afterChange).toHaveBeenCalledOnce();
    expect(dispatch.mock.invocationCallOrder[0]!).toBeLessThan(afterChange.mock.invocationCallOrder[0]!);
  });

  it("the same model again, or a bot in a turn: nothing told", () => {
    const same = actions({ instanceId: "a", model: "one" });
    same.pick(instance("a"), "one");
    expect(same.afterChange).not.toHaveBeenCalled();
    const busy = actions({ instanceId: "a", model: "one" }, {}, true);
    busy.pick(instance("a"), "two");
    expect(busy.afterChange).not.toHaveBeenCalled();
    expect(busy.dispatch).not.toHaveBeenCalled();
  });

  it("a model picked over Auto, and a mode chosen: told; the same mode: not", () => {
    const overAuto = actions({ instanceId: "a", model: "one", auto: true });
    overAuto.pick(instance("a"), "one");
    expect(overAuto.afterChange).toHaveBeenCalledOnce();
    const mode = actions({ instanceId: "a", model: "one" });
    mode.chooseMode("auto");
    expect(mode.afterChange).toHaveBeenCalledOnce();
    const sameMode = actions({ instanceId: "a", model: "one", auto: true });
    sameMode.chooseMode("auto");
    sameMode.chooseAuto();
    expect(sameMode.afterChange).not.toHaveBeenCalled();
  });

  it("an effort change is not a model change", () => {
    const { setEffort, afterChange } = actions({ instanceId: "a", model: "one" });
    setEffort("high");
    expect(afterChange).not.toHaveBeenCalled();
  });

  it("a shared bot: this person's own model change is told too", () => {
    const { pick, afterChange } = actions({ instanceId: "a", model: "one" }, { viewerLocal: true });
    pick(instance("a"), "two");
    expect(afterChange).toHaveBeenCalledOnce();
  });

  it("a shared bot: the same model again, with no mode to replace, is not a change (#8739 review)", () => {
    const same = actions({ instanceId: "a", model: "one" }, { viewerLocal: true });
    same.pick(instance("a"), "one");
    expect(same.afterChange).not.toHaveBeenCalled();
    // the same model over a mode is a change: it replaces the mode
    const overMode = actions({ instanceId: "a", model: "one", auto: true, mode: "auto" as never }, { viewerLocal: true });
    overMode.pick(instance("a"), "one");
    expect(overMode.afterChange).toHaveBeenCalledOnce();
  });
});
