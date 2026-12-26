// @vitest-environment happy-dom
// Bot > Model > Photo model: the model that reads the photos a message
// carries and writes that turn's answer. It reuses the bot's model menu in
// its pick-only form, over the engines that take pictures, and saves on the bot.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Bot, ConfigStatus, InstanceInfo } from "@/state/store";
import { withCatalogPictures } from "../../../shared/picture-read";
import { setLocale } from "@/lib/i18n";
import { SettingsSurfaceProvider } from "../SettingsPrimitives";
import type { ModelChoose } from "../ModelPicker";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  config: null as ConfigStatus | null,
  instances: [] as InstanceInfo[],
  dispatch: vi.fn(),
  pickers: [] as Array<{ choose?: ModelChoose }>,
}));

vi.mock("@/state/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/store")>();
  return { ...actual, useStore: () => ({ state: { ...actual.initialState, config: fixture.config, instances: fixture.instances, bots: [] }, dispatch: fixture.dispatch }) };
});
vi.mock("../ModelPicker", () => ({
  ModelPicker: (props: { choose?: ModelChoose; label?: unknown }) => {
    fixture.pickers.push(props);
    return createElement("div", props.choose ? { "data-photo-picker": "" } : { "data-model-picker": "" }, props.label as never, props.choose?.label);
  },
}));
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/perspicax-org")>(), usePerspicaxOrg: () => null, useMyEngines: () => null }));
vi.mock("@/lib/offered-instances", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/offered-instances")>(), useOfferedInstances: () => fixture.instances }));
vi.mock("./BotHostSettings", () => ({ BotHostSettings: () => null }));

const { ModelSection } = await import("./ModelSection");
const { BotEditorContext } = await import("./BotEditorContext");

const engine = (instanceId: string, displayName: string, models: Array<[string, string, boolean?]>, images: boolean, state = "available"): InstanceInfo => ({
  instanceId, driverKind: "codex", displayName, access: "api", cliDefault: instanceId,
  snapshot: { state, authenticated: true }, capabilities: { images },
  models: { default: models[0]![0], options: models.map(([id, label, reads]) => ({ id, label, ...(reads === undefined ? {} : { images: reads }) })) },
} as InstanceInfo);

const bot = (over: Partial<Bot> = {}): Bot => ({
  id: "bot-1", threadId: "thread-1", name: "Ada", title: "", description: "", notifications: false, color: "green", unread: false,
  modelSelection: { instanceId: "writer", model: "nimbus-large" }, messages: [], ...over,
} as Bot);

let host: HTMLDivElement;
let root: Root;
const render = async (current: Bot, draft = false) => {
  fixture.pickers.length = 0;
  const section = createElement(ModelSection, { bot: current });
  await act(async () => { root.render(draft ? createElement(BotEditorContext.Provider, { value: { request: vi.fn() as never, draft: true } }, section) : section); });
  return host.querySelector<HTMLElement>("[data-bot-photo-model]");
};
const choose = () => fixture.pickers.find((props) => props.choose)!.choose!;
const readsWhileAway = "This model is not available right now. The bot's own model reads the photos until it comes back.";
const photosHeld = "This model is not available right now. Photos are not read until it comes back.";
const textOnly = "This model reads text only. The bot's own model handles photos.";
const textOnlyHeld = "This model reads text only. Photos are not read.";
const textOnlyFr = "Ce modèle lit seulement le texte. Le modèle du Bot s'occupe des photos.";
const textOnlyHeldFr = "Ce modèle lit seulement le texte. Les photos ne sont pas lues.";
const warning = (row: HTMLElement | null) => row?.querySelector("[data-photo-model-unavailable]")?.textContent;

beforeEach(() => {
  setLocale("en");
  fixture.config = null;
  fixture.dispatch.mockReset();
  fixture.instances = [
    engine("writer", "Nimbus", [["nimbus-large", "Nimbus Large"]], false),
    engine("computer", "This computer", [["acme-vision", "Acme Vision"]], true),
  ];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe("Bot > Model > Photo model", () => {
  it("sits in the Model card, on the bot's own model until one is chosen", async () => {
    const row = await render(bot());
    expect(row?.dataset.botPhotoModel).toBe("same");
    // in the same card as the bot's own model, right under it
    expect(row?.parentElement?.contains(host.querySelector("[data-model-picker]"))).toBe(true);
    expect(row?.textContent).toContain("Photo model");
    expect(row?.textContent).toContain("A message that carries photos or images runs on this model");
    expect(choose().value).toBeNull();
    expect(choose().label).toBe("Same as the bot's model");
  });

  it("offers the engines that take pictures only, in the bot's own model menu", async () => {
    await render(bot());
    expect(fixture.instances.filter((instance) => choose().engine!(instance)).map((instance) => instance.instanceId)).toEqual(["computer"]);
  });

  it("leaves a model known not to read images out of the photo menu", async () => {
    fixture.instances = [
      engine("writer", "Nimbus", [["nimbus-large", "Nimbus Large"]], false),
      engine("computer", "This computer", [["acme-vision", "Acme Vision", true], ["acme-text", "Acme Text", false]], true),
      engine("blind", "Blind", [["pen", "Pen", false]], true),
    ];
    await render(bot());
    const menu = choose();
    const computer = fixture.instances.find((instance) => instance.instanceId === "computer")!;
    const vision = computer.models.options.find((option) => option.id === "acme-vision")!;
    const text = computer.models.options.find((option) => option.id === "acme-text")!;
    expect(menu.model!(vision)).toBe(true);
    expect(menu.model!(text)).toBe(false);
    expect(fixture.instances.filter((instance) => menu.engine!(instance)).map((instance) => instance.instanceId)).toEqual(["computer"]);
  });

  it("leaves out a silent row the catalogue says cannot read pictures, beside a text-only main engine", async () => {
    const [writer, lens] = withCatalogPictures([
      engine("writer", "Nimbus", [["nimbus-large", "Nimbus Large"]], false),
      engine("lens", "Lens", [["lens-eye", "Lens Eye"], ["lens-open", "Lens Open"]], true),
    ], (_driver, id) => (id === "lens-eye" ? { vision: false } : undefined));
    fixture.instances = [writer!, lens!];
    await render(bot());
    const menu = choose();
    const eye = lens!.models.options.find((option) => option.id === "lens-eye")!;
    const open = lens!.models.options.find((option) => option.id === "lens-open")!;
    expect(eye.images).toBe(false);
    expect(menu.model!(eye)).toBe(false);
    expect(menu.model!(open)).toBe(true);
    expect(fixture.instances.filter((instance) => menu.engine!(instance)).map((instance) => instance.instanceId)).toEqual(["lens"]);
  });

  it("shows a saved choice the catalogue says cannot read pictures as text only after a refresh, beside a text-only main engine", async () => {
    const [writer, lens] = withCatalogPictures([
      engine("writer", "Nimbus", [["nimbus-large", "Nimbus Large"]], false),
      engine("lens", "Lens", [["lens-eye", "Lens Eye"], ["lens-open", "Lens Open"]], true),
    ], (_driver, id) => (id === "lens-eye" ? { vision: false } : undefined));
    fixture.instances = [writer!, lens!];
    const saved = bot({ imageModelSelection: { instanceId: "lens", model: "lens-eye" } });
    const row = await render(saved);
    const eye = lens!.models.options.find((option) => option.id === "lens-eye")!;
    expect(choose().model!(eye)).toBe(false);
    expect(row?.dataset.botPhotoModel).toBe("unavailable");
    // The old sentence promised this text-only model reads the photos. Paste and retry refuse them, so the warning stays and must not say that.
    expect(warning(row)).toBe(textOnlyHeld);
    setLocale("fr");
    expect(warning(await render(saved))).toBe(textOnlyHeldFr);
  });

  it("says a text-only photo choice reads text only, never that it will come back", async () => {
    const [writer, lens] = withCatalogPictures([
      engine("writer", "Nimbus", [["nimbus-large", "Nimbus Large", true]], true),
      engine("lens", "Lens", [["lens-eye", "Lens Eye"], ["lens-open", "Lens Open"]], true),
    ], (_driver, id) => (id === "lens-eye" ? { vision: false } : undefined));
    fixture.instances = [writer!, lens!];
    const saved = bot({ imageModelSelection: { instanceId: "lens", model: "lens-eye" } });
    expect(warning(await render(saved))).toBe(textOnly);
    setLocale("fr");
    expect(warning(await render(saved))).toBe(textOnlyFr);
  });

  it("saves the picked model on the bot, and null when the first row puts the bot's own model back", async () => {
    await render(bot());
    choose().onPick({ instanceId: "computer", model: "acme-vision" });
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "updateBot", botId: "bot-1", patch: { imageModelSelection: { instanceId: "computer", model: "acme-vision" } } });
    choose().keep!.onKeep();
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "updateBot", botId: "bot-1", patch: { imageModelSelection: null } });
  });

  it("never lets the photo menu replace the saved choice on its own", async () => {
    await render(bot({ imageModelSelection: { instanceId: "computer", model: "acme-vision" } }));
    expect(choose().pickedOnly).toBe(true);
  });

  it("sets its note under the title, past the row's icon", async () => {
    fixture.instances = [fixture.instances[0]!];
    const section = createElement(ModelSection, { bot: bot({ imageModelSelection: { instanceId: "computer", model: "acme-vision" } }) });
    await act(async () => { root.render(createElement(SettingsSurfaceProvider, { surface: "plain", children: section })); });
    // the icon (20px) and its gap (8px): the title and description start there
    expect(host.querySelector("[data-photo-model-unavailable]")!.className).toContain("pl-7");
    await act(async () => { root.render(createElement(SettingsSurfaceProvider, { surface: "plain", children: createElement(ModelSection, { bot: bot() }) })); });
    expect(host.querySelector("[data-photo-model-none]")!.className).toContain("pl-7");
  });

  it("names the chosen model by its label", async () => {
    const row = await render(bot({ imageModelSelection: { instanceId: "computer", model: "acme-vision" } }));
    expect(row?.dataset.botPhotoModel).toBe("chosen");
    expect(choose().label).toBe("Acme Vision");
    expect(row?.querySelector("[data-photo-model-unavailable]")).toBeNull();
  });

  it("keeps a chosen model no engine offers now, without promising a text-only model reads the photos", async () => {
    fixture.instances = [fixture.instances[0]!, engine("computer", "This computer", [["acme-vision", "Acme Vision"]], true, "unavailable")];
    const row = await render(bot({ imageModelSelection: { instanceId: "computer", model: "acme-vision" } }));
    expect(row?.dataset.botPhotoModel).toBe("unavailable");
    // Same correction as the catalogue refresh: this main engine takes no pictures, so the warning must not say it reads them.
    expect(warning(row)).toBe(photosHeld);
  });

  it("says the bot's own model reads the photos when the photo engine is away and that model reads pictures", async () => {
    fixture.instances = [
      engine("writer", "Nimbus", [["nimbus-large", "Nimbus Large", true]], true),
      engine("computer", "This computer", [["acme-vision", "Acme Vision"]], true, "unavailable"),
    ];
    const row = await render(bot({ imageModelSelection: { instanceId: "computer", model: "acme-vision" } }));
    expect(row?.dataset.botPhotoModel).toBe("unavailable");
    expect(warning(row)).toBe(readsWhileAway);
  });

  it("says so when no connected provider reads images, and is in French for a French reader", async () => {
    fixture.instances = [fixture.instances[0]!];
    expect((await render(bot()))?.querySelector("[data-photo-model-none]")?.textContent).toBe("None of your connected providers reads images yet.");
    setLocale("fr");
    expect((await render(bot()))?.textContent).toContain("Modèle pour les photos");
  });

  it("is not offered while a bot is being created", async () => {
    expect(await render(bot(), true)).toBeNull();
  });
});
