// @vitest-environment happy-dom
// #11827: in the Claude layout the strip unfolds, a new file moves in, a
// removed one fades out where it stood and the others travel to their place.
// happy-dom has no layout: each file stands where its index says.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Attachment } from "@/lib/composer-attachments";
import { INTERFACE_LAYOUT_IDS, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { ComposerAttachments } from "./ComposerAttachments";

type Played = { node: HTMLElement; frames: PropertyIndexedKeyframes; animation: { cancel: () => void; onfinish?: () => void } };
let played: Played[] = [];
let host: HTMLElement;
let root: Root;
let items: Attachment[];
let layout: InterfaceLayoutId;
const original = { animate: HTMLElement.prototype.animate, rect: HTMLElement.prototype.getBoundingClientRect };

const file = (id: string): Attachment => ({ kind: "file", id, name: `${id}.txt`, path: `/${id}`, size: 1 });
const nothing = () => {};
const draw = (next: Attachment[], draftId = "one") => {
  items = next;
  interfaceLayoutChoice.set(layout);
  flushSync(() => root.render(createElement(ComposerAttachments, {
    items, draftId, notice: null, uploadImage: async () => null, onAdd: nothing, onNotice: nothing, onChangeCitation: nothing, onDisplayInChatBox: nothing,
    onRemove: (id: string) => draw(items.filter((item) => item.id !== id), draftId),
  })));
};
const strip = () => host.querySelector<HTMLElement>("[data-composer-attachments]");
const chip = (id: string) => [...host.querySelectorAll<HTMLElement>("[data-composer-attachments] > *")].find((node) => node.textContent?.includes(`${id}.txt`))!;
const remove = (id: string) => flushSync(() => chip(id).querySelector<HTMLButtonElement>(":scope > button")!.click());
const moves = () => played.map(({ node, frames }) => [node === strip() ? "strip" : node.textContent!.match(/\w+(?=\.txt)/)![0], Object.keys(frames).join("+")]);

beforeEach(() => {
  layout = "claude";
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: PropertyIndexedKeyframes) {
    const animation = { cancel: nothing };
    played.push({ node: this, frames, animation });
    return animation as unknown as Animation;
  } as typeof original.animate;
  HTMLElement.prototype.getBoundingClientRect = function () {
    const at = this.parentElement === strip() && strip() ? [...strip()!.children].indexOf(this) : 0;
    return new DOMRect(at * 180, 0, 172, 120);
  };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  HTMLElement.prototype.animate = original.animate;
  HTMLElement.prototype.getBoundingClientRect = original.rect;
  interfaceLayoutChoice.set("sagax");
  delete document.documentElement.dataset.reducedMotion;
  vi.restoreAllMocks();
});

it("unfolds with the first file, then moves only the new one in", () => {
  draw([]);
  draw([file("a")]);
  expect(moves()).toEqual([["strip", "clipPath"], ["a", "opacity+transform"]]);
  played = [];
  draw([file("a"), file("b")]);
  expect(moves()).toEqual([["b", "opacity+transform"]]);
});

it("fades the removed file out where it stood, out of reach, and moves only the ones after it", () => {
  const eight = ["a", "b", "c", "d", "e", "f", "g", "h"];
  draw([]);
  draw(eight.map(file));
  played = [];
  const leaving = chip("c");
  remove("c");
  expect(moves()).toEqual([["strip", "overflow"], ...["d", "e", "f", "g", "h"].map((id) => [id, "transform"]), ["c", "opacity+transform"]]);
  expect(played[1]!.frames.transform).toEqual(["translate(180px, 0px)", "none"]);
  expect([leaving.isConnected, leaving.inert, leaving.style.position, leaving.style.left, strip()!.contains(leaving)]).toEqual([true, true, "absolute", "360px", false]);
  // under the files that travel over it
  expect(leaving.compareDocumentPosition(strip()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  played.at(-1)!.animation.onfinish!();
  expect(leaving.isConnected).toBe(false);
});

it("moves nothing for a draft already there, another draft, a sent one, or a file's progress", () => {
  draw([file("a"), file("b")]);
  draw([file("a"), { ...file("b"), uploading: true } as Attachment]);
  draw([file("x")], "two");
  draw([], "two");
  expect([moves(), host.querySelectorAll("[inert]").length]).toEqual([[], 0]);
});

it("moves nothing under reduced motion, nor in another layout", () => {
  document.documentElement.dataset.reducedMotion = "true";
  draw([]);
  draw([file("a"), file("b")]);
  remove("a");
  expect(moves()).toEqual([]);
  delete document.documentElement.dataset.reducedMotion;
  for (layout of INTERFACE_LAYOUT_IDS.filter((id) => id !== "claude")) {
    draw([]);
    draw([file("a"), file("b")]);
    remove("a");
    expect(moves(), layout).toEqual([]);
  }
});
