// The body of a reader's comment form on a published page. Out of
// server/routes/published-pages.ts so that file stays under its size pin.
import type { IncomingMessage } from "node:http";

const READER_BODY_MAX = 16 * 1024;

export function readForm(req: IncomingMessage): Promise<URLSearchParams | null> {
  return new Promise((resolve) => {
    const type = String(req.headers["content-type"] ?? "");
    if (!/^application\/x-www-form-urlencoded\b/i.test(type)) return resolve(null);
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > READER_BODY_MAX) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(Buffer.from(chunk));
    });
    req.on("end", () => resolve(new URLSearchParams(Buffer.concat(chunks).toString("utf8"))));
    req.on("error", () => resolve(null));
  });
}
