// What the Customize browser suites share: a page whose files cannot be lost
// to a network change, and a page at rest before anything is measured.
import { Agent, get } from "node:http";

import type { BrowserContext, Page } from "playwright";
import { expect } from "vitest";

type PageFile = { status: number; contentType: string | undefined; body: Buffer };
/** Every file read from one server, kept for the next page. */
export type PageFiles = Map<string, Promise<PageFile>>;

/** A few at a time: a page can ask for more than the server accepts at once. */
const readers = new Agent({ maxSockets: 16 });
const readFile = (url: string, accept: string) => new Promise<PageFile>((resolve, reject) => {
  get(url, { agent: readers, headers: { accept } }, (answer) => {
    const parts: Buffer[] = [];
    answer.on("data", (part: Buffer) => parts.push(part)).on("error", reject)
      .on("end", () => resolve({ status: answer.statusCode!, contentType: answer.headers["content-type"], body: Buffer.concat(parts) }));
  }).on("error", reject);
});

/** The page's own files, read once by this process and handed to Chrome. Chrome
 * drops the scripts in flight when a network interface of the computer comes or
 * goes, loopback included: the page then stays blank, or reloads itself (#11765).
 * A file Chrome never asks the network for cannot be lost. */
export const serveFiles = (context: BrowserContext, origin: string, files: PageFiles) =>
  context.route((url) => url.origin === origin && !/^\/(api|pages|\.well-known)\//.test(url.pathname), async (route) => {
    const request = route.request();
    const file = files.get(request.url()) ?? readFile(request.url(), request.headers().accept ?? "*/*");
    files.set(request.url(), file);
    await route.fulfill(await file);
  });

/** Wait until the page is at rest: its fonts are read, nothing eases, and two
 * readings in a row agree. Two frames are not enough: the message box takes its
 * last height when the controls in it arrive, and the thread's room under the
 * messages follows it a few frames later (src/lib/composer-dock.ts). */
export async function atRest(page: Page, measure: () => unknown) {
  let last = "";
  await expect.poll(async () => {
    const easing = await page.evaluate(() => new Promise<boolean>((done) => {
      requestAnimationFrame(() => requestAnimationFrame(() => done(document.fonts.status !== "loaded"
        || document.getAnimations().some((animation) => animation.playState === "running" && animation.effect?.getComputedTiming().endTime !== Infinity))));
    }));
    const now = JSON.stringify(await page.evaluate(measure));
    const same = now === last;
    last = now;
    return same && !easing;
  }, { interval: 100, timeout: 10_000, message: "the page comes to rest" }).toBe(true);
}
