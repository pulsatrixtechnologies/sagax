// The files of a previewed page, handed to Chrome by the test itself (#11765).
import { Agent, get } from "node:http";

import type { BrowserContext } from "playwright";

export type PageFile = { status: number; contentType: string | undefined; body: Buffer };
/** A few at a time: a page asks for over a thousand, more than the preview can accept at once. */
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
 * goes, loopback included: the app then stays blank, or reloads itself in the
 * middle of a test to fetch a screen again (src/components/lazy-screen.tsx).
 * A file Chrome never asks the network for cannot be lost. */
export const serveFiles = (context: BrowserContext, origin: string, files: Map<string, Promise<PageFile>>) =>
  context.route((url) => url.origin === origin && !/^\/(api|pages|\.well-known)\//.test(url.pathname), async (route) => {
    const request = route.request();
    const file = files.get(request.url()) ?? readFile(request.url(), request.headers().accept ?? "*/*");
    files.set(request.url(), file);
    await route.fulfill(await file);
  });
