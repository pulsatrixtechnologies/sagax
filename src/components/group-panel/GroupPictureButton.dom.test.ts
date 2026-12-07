// @vitest-environment happy-dom
// M-20261207-033 (#6664): whoever may rename a group sets its picture from the
// avatar at the top of its panel. No picture: a click opens the file picker.
// A picture: a click opens Change photo / Remove photo. Anyone else sees the
// avatar only. The file goes through a bot picture's upload, then the group
// patch; the group's avatar draws the picture.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Bot } from "@/state/store";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), store: vi.fn() }));

vi.mock("@/state/store-selector", async (original) => ({
  ...await original<typeof import("@/state/store-selector")>(),
  useStoreDispatch: () => fixture.dispatch,
}));
vi.mock("../appearance/AvatarSources", async (original) => ({
  ...await original<typeof import("../appearance/AvatarSources")>(),
  storeAvatarImage: fixture.store,
}));

const { setLocale } = await import("@/lib/i18n");
const { GroupPictureButton } = await import("./GroupPictureButton");
const { GroupAvatarStack } = await import("../GroupPanel");

const PICTURE = "/api/attachments/crew-photo.png";
const osprey = { id: "osprey", threadId: "t-osprey", name: "Osprey", color: "green", messages: [], tasks: [] } as unknown as Bot;

let host: HTMLDivElement;
let root: Root;
const render = (props: { avatarUrl?: string | null; canEdit?: boolean; members?: Bot[] } = {}) => {
  const members = props.members ?? [];
  flushSync(() => root.render(createElement(GroupPictureButton, {
    group: { id: "crew", avatarUrl: props.avatarUrl ?? null },
    canEdit: props.canEdit ?? true,
    empty: members.length === 0,
    size: 144,
    children: createElement(GroupAvatarStack, { members, size: 144, picture: props.avatarUrl ?? null }),
  })));
};
const button = () => host.querySelector<HTMLButtonElement>("[data-group-picture-button]");
const fileInput = () => host.querySelector<HTMLInputElement>("[data-group-picture-file]")!;
const choose = async (file: File) => {
  Object.defineProperty(fileInput(), "files", { value: [file], configurable: true });
  flushSync(() => fileInput().dispatchEvent(new Event("change", { bubbles: true })));
  await vi.waitFor(() => expect(fixture.store.mock.calls.length + (host.querySelector('[role="alert"]') ? 1 : 0)).toBeGreaterThan(0));
};

beforeEach(async () => {
  await setLocale("en");
  fixture.dispatch.mockReset();
  fixture.store.mockReset();
  fixture.store.mockResolvedValue(PICTURE);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
});

describe("the group panel's picture", () => {
  it("opens the file picker on a group with no picture, whose box shows the people glyph", () => {
    render();
    expect(host.querySelector("[data-group-picture-empty]")).not.toBeNull();
    expect(button()?.getAttribute("aria-label")).toBe("Add a group photo");
    const click = vi.spyOn(fileInput(), "click").mockImplementation(() => {});
    flushSync(() => button()!.click());
    expect(click).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it("uploads the chosen image as a bot picture is, then sets it on the group", async () => {
    render({ members: [osprey] });
    await choose(new File(["png"], "crew.png", { type: "image/png" }));
    await vi.waitFor(() => expect(fixture.dispatch).toHaveBeenCalledWith({ type: "patchGroup", groupId: "crew", patch: { avatarUrl: PICTURE } }));
    expect(fixture.store).toHaveBeenCalledTimes(1);
  });

  it("says why a file that is not a picture is refused, and sends nothing", async () => {
    render();
    await choose(new File(["%PDF"], "notes.pdf", { type: "application/pdf" }));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Choose a PNG, JPEG, GIF, or WebP image.");
    expect(fixture.store).not.toHaveBeenCalled();
    expect(fixture.dispatch).not.toHaveBeenCalled();
  });

  it("draws the picture and offers Change photo and Remove photo once the group has one", () => {
    render({ avatarUrl: PICTURE, members: [osprey] });
    expect(host.querySelector<HTMLImageElement>("[data-group-picture] img")?.getAttribute("src")).toBe(PICTURE);
    expect(button()?.getAttribute("aria-label")).toBe("Change the group photo");
    flushSync(() => button()!.click());
    const items = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
    expect(items.map((item) => item.textContent)).toEqual(["Change photo", "Remove photo"]);
    flushSync(() => items[1]!.click());
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "patchGroup", groupId: "crew", patch: { avatarUrl: null } });
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("shows the picture to someone who may not rename the group, with nothing to click", () => {
    render({ avatarUrl: PICTURE, canEdit: false });
    expect(button()).toBeNull();
    expect(host.querySelector("[data-group-picture-file]")).toBeNull();
    expect(host.querySelector<HTMLImageElement>("[data-group-picture] img")?.getAttribute("src")).toBe(PICTURE);
  });

  it("goes back to the member faces when the picture fails to load, and ignores an address outside the store", () => {
    render({ avatarUrl: PICTURE, members: [osprey], canEdit: false });
    flushSync(() => host.querySelector("[data-group-picture] img")!.dispatchEvent(new Event("error")));
    expect(host.querySelector("[data-group-picture]")).toBeNull();
    render({ avatarUrl: "https://example.test/track.png", members: [osprey], canEdit: false });
    expect(host.querySelector("[data-group-picture]")).toBeNull();
  });
});
