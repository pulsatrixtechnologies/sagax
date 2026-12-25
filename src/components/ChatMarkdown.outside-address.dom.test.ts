// @vitest-environment happy-dom
// A picture a message names by its address waits behind "Load image",
// whatever form the address takes; a GIF host's own file is the one exception.
// A video card a message writes loads nothing before Play.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatMarkdown } from "./ChatMarkdown";

// What Mermaid gives back for a diagram; the page it draws in needs a real
// browser (scripts/testing/outside-addresses.chrome.test.ts).
const mermaid = vi.hoisted(() => ({ initialize: vi.fn(), render: vi.fn() }));
vi.mock("mermaid", () => ({ default: mermaid }));
vi.mock("@/lib/diagram-frame", () => ({ renderDiagram: async (id: string, code: string) => (await mermaid.render(id, code)).svg }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let fetched: string[];
let mounted: string[];
const LOADERS = ["src", "srcset", "poster", "background", "data", "href", "xlink:href", "style"];

/** Every address an element of the page loads by being mounted. */
function loadedBy(node: Element): string[] {
  return [node, ...node.querySelectorAll("*")].flatMap((element) => LOADERS
    .filter((name) => !(name.endsWith("href") && element.localName === "a"))
    .map((name) => element.getAttribute(name) ?? "")
    .filter((value) => /(?:https?:|\/\/|\\\\)/i.test(value)));
}

beforeEach(() => {
  fetched = [];
  mounted = [];
  vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
    fetched.push(String(input));
    return new Response("{}", { status: 404 });
  }));
  // an image that is made, never mounted, loads too
  vi.stubGlobal("Image", class { set src(value: string) { mounted.push(value); } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function draw(text: string, props: { inert?: boolean; message?: { threadId: string; messageId: string } } = {}) {
  await act(async () => root.render(createElement(ChatMarkdown, { text, ...props })));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return [...loadedBy(container), ...mounted, ...fetched.filter((url) => /^(?:https?:)?\/\//i.test(url))];
}

const surfaces = [
  ["a reply", { message: { threadId: "thread-1", messageId: "message-1" } }],
  ["a card", { inert: true }],
] as const;

const PICTURES = [
  "https://pictures.example.test/notes-of-the-day.png",
  "https://pictures.example.test/a.gif",
  "http://192.0.2.10/a.jpg",
  "https://pictures.example.test/a.webp?note=1",
  "https://media.giphy.com.example.test/media/abc/giphy.gif",
  "https://media-giphy.com/media/abc/giphy.gif",
  "https://media.giphy.com@example.test/media/abc/giphy.gif",
  "https://media.giphy.com:8443/media/abc/giphy.gif",
  "https://media.giphy.com/media/abc/giphy.gif?note=1",
  "http://media.giphy.com/media/abc/giphy.gif",
  "https://user-pages.giphy.com/media/abc/giphy.gif",
];

describe.each(surfaces)("an outside picture in %s", (_name, props) => {
  it.each(PICTURES)("%s waits for the person", async (url) => {
    for (const text of [url, `Here it is.\n${url}\nDone.`, `<${url}>`, `- ${url}`, `> ${url}`, `![](${url})`, `[![](${url})](${url})`]) {
      expect(await draw(text, props), text).toEqual([]);
      expect(container.textContent, text).toContain("Load image");
    }
  });
});

it("draws the picture once the person asks for it", async () => {
  await draw(PICTURES[0]!);
  const load = [...container.querySelectorAll("button")].find((button) => button.textContent === "Load image")!;
  await act(async () => load.click());
  // in its own frame: the page's policy refuses it (shared/page-policy.ts)
  expect(container.querySelector("iframe")?.dataset.outsidePicture).toBe(PICTURES[0]);
  expect(container.querySelector("iframe")?.getAttribute("src")).toBe("/outside-picture.html");
});

it.each([
  "https://media3.giphy.com/media/abc123XYZ/giphy.gif",
  "https://i.giphy.com/media/abc/giphy.webp",
  "https://media.tenor.com/xyz/cat.gif",
  "https://c.tenor.com/xyz/cat.gif",
])("still draws a GIF host's own file: %s", async (url) => {
  await draw(url);
  expect(container.querySelector("[data-bare-image] img")?.getAttribute("src")).toBe(url);
});

const OUT = "https://pictures.example.test/note.png";
const DRAWINGS: Array<[string, string]> = [
  ["a label's picture", `<foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><img src="${OUT}"></div></foreignObject>`],
  ["a label's srcset", `<foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><img srcset="${OUT} 1x"></div></foreignObject>`],
  ["a label's style", `<foreignObject><div xmlns="http://www.w3.org/1999/xhtml" style="background:url(${OUT})">x</div></foreignObject>`],
  ["an escaped style", `<foreignObject><div xmlns="http://www.w3.org/1999/xhtml" style="background:\\75rl(${OUT})">x</div></foreignObject>`],
  ["an image shape", `<image href="${OUT}"></image>`],
  ["an xlink image", `<image xlink:href="//pictures.example.test/note.png"></image>`],
  ["a filter", `<filter id="f"><feImage href="${OUT}"></feImage></filter>`],
  ["a paint server", `<rect fill="url(${OUT}#p)"></rect>`],
  ["an animated address", `<image><set attributeName="href" to="${OUT}"></set></image>`],
];

describe.each(surfaces)("a diagram in %s", (_name, props) => {
  it.each(DRAWINGS)("loads nothing for %s before the person asks", async (label, inside) => {
    mermaid.render.mockResolvedValue({ svg: `<svg viewBox="0 0 200 100"><g class="node"><text>Ship</text></g>${inside}</svg>` });
    const loaded = await draw("```mermaid\nflowchart LR\n  %% " + label + (props as object === surfaces[1][1] ? " card" : "") + "\n```", props);
    expect(loaded.filter((value) => value !== "/outside-picture.html")).toEqual([]);
    expect(container.querySelector("svg .node")?.textContent).toBe("Ship");
    const load = [...container.querySelectorAll("button")].find((button) => button.textContent === "Load image")!;
    await act(async () => load.click());
    expect(container.querySelector("iframe")?.getAttribute("src")).toBe("/outside-picture.html");
  });

  it("is drawn as it came when it names nothing outside, its links kept", async () => {
    const svg = `<svg viewBox="0 0 200 100"><a href="https://docs.example.test/"><text>Docs https://docs.example.test</text></a><path marker-end="url(#d_arrow)" d="M0 0"></path></svg>`;
    mermaid.render.mockResolvedValue({ svg });
    await draw("```mermaid\nflowchart LR\n  Plain-->Diagram" + (props as object === surfaces[1][1] ? "2" : "") + "\n```", props);
    expect(container.querySelector("svg a")?.getAttribute("href")).toBe("https://docs.example.test/");
    expect(container.querySelector("[marker-end]")?.getAttribute("marker-end")).toBe("url(#d_arrow)");
    expect(container.textContent).not.toContain("Load image");
  });
});

describe.each(surfaces)("a video card in %s", (_name, props) => {
  it.each(["video", "json"])("loads nothing before Play (%s)", async (lang) => {
    const card = JSON.stringify({ sagaxVideos: [{
      url: "https://media.example.test/clip.mp4", title: "Clip",
      posterUrl: "https://pictures.example.test/poster.png", avatarUrl: "https://pictures.example.test/avatar.png",
    }] });
    expect(await draw("```" + lang + "\n" + card + "\n```", props)).toEqual([]);
    expect(await draw(card, props)).toEqual([]);
  });
});
