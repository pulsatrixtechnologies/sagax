// What one request to the desktop-model proxy carries: its grant token, its
// body within a cap, and the model it names. The proxy
// (desktop-local-models.ts) decides from these which computer may take it.
import type { IncomingMessage } from "node:http";

export function tokenFrom(req: IncomingMessage): string | undefined {
  const authorization = req.headers.authorization;
  if (typeof authorization === "string") {
    const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization);
    if (match) return match[1];
  }
  const key = req.headers["x-api-key"];
  return typeof key === "string" ? key.trim() : undefined;
}

export function safeType(value: unknown): string {
  if (typeof value !== "string" || !/^[\x20-\x7e]{1,100}$/.test(value)) return "application/json";
  // an image and a spoken answer come back as bytes (#6100, D-20261129-059)
  if (!/^(application|text|image|audio)\/[\w.+-]+/.test(value)) return "application/json";
  return value;
}

/** The request body, whole up to `cap`, or null when it is over it (the
 * socket is then closed, as before). Bytes, because a transcription's body is
 * multipart and must not be read as text. */
export function readLimited(req: IncomingMessage, cap: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (value: Buffer | null) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    req.on("data", (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > cap) {
        chunks.length = 0;
        finish(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => { if (!done) finish(Buffer.concat(chunks, size)); });
    req.on("error", () => finish(null));
  });
}

/** A JSON body as an object, or undefined when it is not one. */
export function jsonObject(raw: Buffer): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(raw.toString("utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

/** Every value a multipart body gives the text field `name`. */
function multipartField(raw: Buffer, contentType: string, name: string): string[] {
  const boundary = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const mark = boundary?.[1] ?? boundary?.[2];
  if (!mark) return [];
  const delimiter = Buffer.from(`--${mark}`, "latin1");
  const field = new RegExp(`^content-disposition:[^\\r\\n]*[;\\s]name="?${name}"?\\s*(?:;|$)`, "im");
  const values: string[] = [];
  for (let at = raw.indexOf(delimiter); at >= 0;) {
    const start = at + delimiter.length;
    const next = raw.indexOf(delimiter, start);
    if (next < 0) break;
    const head = raw.indexOf("\r\n\r\n", start);
    if (head >= 0 && head < next && field.test(raw.subarray(start, head).toString("latin1"))) {
      values.push(raw.subarray(head + 4, Math.max(head + 4, next - 2)).toString("utf8").trim());
    }
    at = next;
  }
  return values;
}

/** The one model a request names: a JSON body's `model`, or the `model`
 * field of a transcription's multipart body. Undefined when it names none,
 * or names several (a body that says two models is not read as either). */
export function requestedModel(body: Record<string, unknown> | undefined, multipart?: { raw: Buffer; contentType: string }): string | undefined {
  if (multipart) {
    const named = multipartField(multipart.raw, multipart.contentType, "model");
    return named.length === 1 && named[0] ? named[0] : undefined;
  }
  return typeof body?.model === "string" && body.model ? body.model : undefined;
}
