import { existsSync, realpathSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { chromium, type Browser, type Page } from "playwright";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRIMARY_PILL, Switch } from "../../src/components/SettingsPrimitives";
import { CIRCLE_CLOSE_BUTTON } from "../../src/lib/circle-button";
import { MENU_ROW } from "../../src/components/menu-look";
import { ModeMenu } from "../../src/components/ModeMenu";
import { COMPOSER_PILL } from "../../src/components/Composer.tsx-parts/ComposerEditor";
import { MessageActions } from "../../src/components/MessageActions";
import { StatusDot } from "../../src/components/StatusDot";
import { MessageBar } from "../../src/components/MessageBar";
import { CTA_CIRCLE } from "../../src/lib/voice-cta";
import { MOTION_MS } from "../../src/lib/motion";

const root = fileURLToPath(new URL("../../", import.meta.url));
const executablePath = process.env.SAGAX_CAPTURE_CHROME;
const available = existsSync(executablePath || chromium.executablePath());
const required = process.env.SAGAX_UI_E2E === "1";
const suite = available || required ? describe : describe.skip;

suite("shared control transitions", () => {
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  let page: Page;
  let base: string;

  beforeAll(async () => {
    vite = await createServer({
      configFile: false,
      envFile: false,
      root,
      plugins: [tailwindcss()],
      optimizeDeps: { noDiscovery: true },
      server: { host: "127.0.0.1", watch: null, hmr: false, fs: { allow: [root, realpathSync("node_modules")] } },
    });
    await vite.listen(0);
    base = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}`;
    browser = await chromium.launch({ headless: true, executablePath });
    page = await browser.newPage();
    const controls = renderToStaticMarkup(createElement("main", null,
      createElement("button", { className: PRIMARY_PILL }, "Save"),
      createElement("button", { className: CIRCLE_CLOSE_BUTTON }, "Close"),
      createElement("button", { className: "ui-icon-button" }, "Icon"),
      createElement("button", { className: "ui-pill" }, "Pill"),
      createElement("button", { className: CTA_CIRCLE }, "Send"),
      createElement("button", { className: MENU_ROW }, "Row"),
      createElement("section", { className: "w-64" }, createElement(ModeMenu, {
        current: "fast", onPick: () => {}, custom: { onOpen: () => {} }, effort: { row: { shown: true, disabled: false, choices: [] }, label: () => "", onOpen: () => {} },
      })),
      createElement("button", { className: "one-off" }, "Plain"),
      createElement("button", { className: "cursor-pointer" }, "Hand"),
      createElement("div", { role: "option", "aria-selected": false }, "Choice"),
      createElement("button", { disabled: true }, "Off"),
      createElement("a", { href: "#", className: "cursor-pointer" }, "Link"),
      createElement(Switch, { checked: false, "aria-label": "Notifications" }),
      createElement("article", { className: "group w-40 p-4" }, "Message", createElement(MessageBar, { side: "bot", time: "1:54 PM", copy: "an answer", onReply: () => {} }),
        createElement("div", { "data-room-message-bar": "bot" }, createElement(MessageActions, { side: "bot", onReply: () => {} }))),
      createElement("aside", { "data-sidebar": "" }, createElement("button", { "data-sidebar-bot-row": "nova", className: "outline-none" }, "Nova")),
    ));
    await page.route(`${base}/`, (route) => route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html data-skin="pulsatrix"><link rel="stylesheet" href="/src/styles.css"><body>${controls}</body></html>`,
    }));
  }, 60_000);

  afterAll(async () => {
    try {
      // Dispose of the page before requesting the browser shutdown.
      await page?.close();
    } finally {
      try { await browser?.close(); } finally { await vite?.close(); }
    }
  });

  it.each(["full", "system", "in-app"] as const)("uses the expected transitions with %s motion", async (preference) => {
    await page.emulateMedia({ reducedMotion: preference === "system" ? "reduce" : "no-preference" });
    await page.goto(base);
    if (preference === "in-app") {
      await page.evaluate(() => { document.documentElement.dataset.reducedMotion = "true"; });
    }
    const reduced = preference !== "full";
    const track = page.getByRole("switch");
    const controls = [
      // the press lands on `instant`, the colours on `micro` (#11694)
      ...["Save", "Close", "Icon", "Pill", "Send", "Row"].flatMap((name) => {
        const locator = page.getByRole("button", { name });
        return [{ locator, property: "scale", duration: MOTION_MS.instant }, { locator, property: "background-color", duration: MOTION_MS.micro }];
      }),
      { locator: track, property: "background-color", duration: MOTION_MS.ui },
      { locator: track.locator("span"), property: "translate", duration: MOTION_MS.ui },
    ];
    for (const { locator, property, duration } of controls) {
      const style = await locator.evaluate((element) => {
        const { transitionProperty, transitionDuration } = getComputedStyle(element);
        return { transitionProperty, transitionDuration };
      });
      if (reduced) {
        expect(style.transitionProperty).toBe("none");
      } else {
        const at = style.transitionProperty.split(", ").indexOf(property);
        expect(at, property).toBeGreaterThanOrEqual(0);
        const durations = style.transitionDuration.split(", ");
        expect(durations[at % durations.length]).toBe(`${duration / 1000}s`);
      }
    }
    for (const { locator } of controls.filter(({ property }) => property === "scale")) {
      await locator.hover();
      await page.mouse.down();
      try {
        await expect.poll(() => locator.evaluate((element) => getComputedStyle(element).scale))
          .toBe(reduced ? "none" : "0.98");
      } finally {
        await page.mouse.up();
      }
    }
  });

  it("presses a row of the mode menu whole, and keeps still a row that opens a level", async () => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(base);
    const held = async (name: string) => {
      const row = page.locator(`[data-mode-row="${name}"]`);
      await row.hover();
      await page.mouse.down();
      try {
        await page.waitForTimeout(MOTION_MS.instant * 3);
        return await row.evaluate((element) => [getComputedStyle(element).scale, getComputedStyle(element).backgroundColor !== "rgba(0, 0, 0, 0)"]);
      } finally { await page.mouse.up(); }
    };
    expect(await held("heavy")).toEqual(["0.98", true]);
    expect(await held("all")).toEqual(["none", true]);
    expect(await held("reasoning")).toEqual(["none", true]);
  });

  it("eases the colours of a button that says nothing about it", async () => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(base);
    const style = await page.getByRole("button", { name: "Plain" }).evaluate((element) => {
      const { transitionProperty, transitionDuration } = getComputedStyle(element);
      return { transitionProperty, transitionDuration };
    });
    expect(style.transitionProperty.split(", ")).toContain("background-color");
    expect(new Set(style.transitionDuration.split(", "))).toEqual(new Set([`${MOTION_MS.micro / 1000}s`]));
  });

  it("shows the hand on every live control, or the arrow when the person keeps it", async () => {
    await page.goto(base);
    const cursors = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("button, a, [role=option]")]
      .map((element) => [element.textContent, getComputedStyle(element).cursor])));
    expect(await cursors()).toMatchObject({ Save: "pointer", Plain: "pointer", Hand: "pointer", Choice: "pointer", Off: "default", Link: "pointer" });
    await page.evaluate(() => { document.documentElement.dataset.pointer = "arrow"; });
    expect(await cursors()).toMatchObject({ Save: "default", Plain: "default", Hand: "default", Choice: "default", Off: "default", Link: "pointer" });
  });

  it("fades the actions beside a message in and out under the pointer, and gives them to the keyboard at once", async () => {
    const bar = page.locator("[data-message-bar]");
    const transition = async () => {
      // the same answer beside a bot's message and in a group
      const [bot, room] = await Promise.all([bar, page.locator("[data-room-message-bar] > *")].map((actions) => actions.evaluate((element) => {
        const { transitionProperty, transitionDuration } = getComputedStyle(element);
        return [transitionProperty, transitionDuration];
      })));
      expect(room).toEqual(bot);
      return bot!;
    };
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(base);
    await page.mouse.move(0, 0);
    expect(await transition()).toEqual(["opacity", `${MOTION_MS.instant / 1000}s`]);
    await page.locator("article").hover();
    expect(await transition()).toEqual(["opacity", `${MOTION_MS.micro / 1000}s`]);
    await expect.poll(() => bar.evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
    await bar.getByRole("button").first().focus();
    expect((await transition())[0]).toBe("none");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(base);
    expect((await transition())[1]).toMatch(/^0s$|e-05s$/);
  });

  it.each([["claude", "claude-dark"], ["claude", "claude-light"], ["grok", "reference-dark"], ["dots", "dots-dark"]])("marks the message box that would take a dragged file: %s, %s", async (layout, skin) => {
    await page.goto(base);
    // the layout's own sheet comes with its frame (LayoutFrame.tsx)
    await page.addStyleTag({ url: "/src/styles/layout-claude.css" });
    await page.addStyleTag({ content: "* { transition: none !important; }" });
    const [rest, marked, accent] = await page.evaluate(([layout, skin, pill]) => {
      Object.assign(document.documentElement.dataset, { interfaceLayout: layout, skin });
      const host = document.body.appendChild(document.createElement("div"));
      host.innerHTML = `<span hidden></span><div><div data-composer-box class="${pill}">Message</div></div><i style="color: var(--color-accent)"></i>`;
      const edge = () => getComputedStyle(host.querySelector("[data-composer-box]")!).borderTopColor;
      const before = edge();
      host.querySelector("span")!.dataset.dropTaking = "";
      return [before, edge(), getComputedStyle(host.querySelector("i")!).color];
    }, [layout, skin, COMPOSER_PILL]);
    expect(rest).not.toBe(accent);
    expect(marked).toBe(accent);
  });

  it("rings a sidebar avatar's status dot in the fill of the row under the pointer", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(base);
    // what the eye sees: the pixels of the ring and of the hole, against the row's own
    const html = [false, true].map((hollow) => renderToStaticMarkup(createElement(StatusDot, { tone: "warning", hollow, sizeClassName: "size-10" }))).join("");
    await page.evaluate((dots) => {
      document.body.innerHTML = `<div style="background:var(--color-sidebar);position:fixed;inset:0"><button id="row" class="hover:bg-sidebar-hover hover:[--avatar-wash:var(--color-sidebar-hover)]" style="display:flex;gap:20px;padding:20px;border:0;width:200px">${dots}</button></div>`;
    }, html);
    const pixels = async () => {
      const image = (await page.screenshot({ clip: { x: 0, y: 0, width: 200, height: 80 } })).toString("base64");
      return page.evaluate(async (data) => {
        const picture = new Image();
        picture.src = `data:image/png;base64,${data}`;
        await picture.decode();
        const canvas = Object.assign(document.createElement("canvas"), { width: picture.width, height: picture.height }).getContext("2d")!;
        canvas.drawImage(picture, 0, 0);
        const at = (x: number, y: number) => canvas.getImageData(x, y, 1, 1).data.slice(0, 3).join();
        // the row, the first dot's ring (its left edge), the second's ring, its hole
        return [at(8, 40), at(21, 40), at(81, 40), at(100, 40)];
      }, image);
    };
    await page.mouse.move(190, 200);
    const [rest, ...restDots] = await pixels();
    expect(restDots).toEqual([rest, rest, rest]);
    await page.locator("#row").hover();
    const [hover, ...hoverDots] = await pixels();
    expect(hover).not.toBe(rest);
    expect(hoverDots).toEqual([hover, hover, hover]);
  });

  it("draws the keyboard ring of a sidebar row inside it, where the list cannot cut it", async () => {
    await page.goto(base);
    await page.keyboard.press("Tab");
    const row = page.getByRole("button", { name: "Nova" });
    await row.focus();
    expect(await row.evaluate((element) => {
      const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(element);
      return [outlineStyle, outlineWidth, outlineOffset];
    })).toEqual(["solid", "2px", "-2px"]);
  });
});
