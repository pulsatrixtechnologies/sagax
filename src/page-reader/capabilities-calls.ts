// The broker's own calls to the server's store and files routes, and the file
// helpers they use, moved out of capabilities.ts unchanged so that
// createCapabilityBroker stays under the function-size guard (#7050). Nothing
// here imports capabilities.ts.
import {
  PAGE_CAP_DENY_REASONS,
  PAGE_CAP_FILE_MIMES,
  PAGE_CAP_LIMITS,
  PAGE_FILE_ID,
  PAGE_STORE_DOC_ID,
  pageCapFileData,
  pageCapFileName,
  parsePageStoreQuery,
  type PageCapDenyReason,
  type PageCapError,
  type PageCapRequest,
} from "../../shared/page-capabilities";

const KNOWN_ERRORS: readonly PageCapError[] = ["sign_in", "not_declared", "denied", "ask_first", "rate_limited", "too_large", "unavailable", "not_found", "bad_request", "shared_write_after_data", "not_allowed"];

/** What a failed call tells the page: the server's own code when it is one
 * the contract knows, else the one its status means. Pure. */
export function capFailure(cause: unknown): { error: PageCapError; message?: string; reason?: PageCapDenyReason } {
  const record = cause && typeof cause === "object" ? cause as { status?: unknown; code?: unknown; reason?: unknown; body?: { code?: unknown; reason?: unknown }; message?: unknown } : {};
  const code = typeof record.code === "string" ? record.code : typeof record.body?.code === "string" ? record.body.code : "";
  const status = typeof record.status === "number" ? record.status : 0;
  const error: PageCapError = (KNOWN_ERRORS as readonly string[]).includes(code) ? code as PageCapError
    : status === 401 ? "sign_in" : status === 403 ? "not_declared" : status === 404 ? "not_found" : status === 409 ? "ask_first"
      : status === 413 ? "too_large" : status === 429 ? "rate_limited" : status === 400 ? "bad_request" : "unavailable";
  const message = status > 0 && typeof record.message === "string" && record.message ? record.message.slice(0, 200) : undefined;
  // who refused a `denied` read (#3449): the organization or the reader
  const said = typeof record.reason === "string" ? record.reason : record.body?.reason;
  const reason = error === "denied" && (PAGE_CAP_DENY_REASONS as readonly unknown[]).includes(said) ? said as PageCapDenyReason : undefined;
  return { error, ...(message ? { message } : {}), ...(reason ? { reason } : {}) };
}

/** pageCapFileData checks the whole string at once. Near fileBytes that check
 * overflows, so a large payload is read in pieces through the same helper. */
const PAGE_CAP_FILE_CHUNK = 1_048_576;

export function pageCapFileBytes(data: unknown): { ok: true; bytes: Uint8Array } | { ok: false; error: "bad_request" | "too_large" } {
  try {
    return pageCapFileData(data);
  } catch (cause) {
    if (!(cause instanceof RangeError) || typeof data !== "string" || data.length % 4 !== 0) {
      if (cause instanceof RangeError) return { ok: false, error: "bad_request" };
      throw cause;
    }
    const parts: Uint8Array[] = [];
    let total = 0;
    for (let i = 0; i < data.length; i += PAGE_CAP_FILE_CHUNK) {
      const part = pageCapFileData(data.slice(i, i + PAGE_CAP_FILE_CHUNK));
      if (!part.ok) return part;
      total += part.bytes.length;
      if (total > PAGE_CAP_LIMITS.fileBytes) return { ok: false, error: "too_large" };
      parts.push(part.bytes);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.length;
    }
    return { ok: true, bytes };
  }
}

/** Default files.download save: one anchor, download set to the cleaned name,
 * a blob of the allowed MIME, then the object URL is revoked. */
export function defaultSaveFile(file: { name: string; mime: string; bytes: Uint8Array }): void {
  const body = new ArrayBuffer(file.bytes.byteLength);
  new Uint8Array(body).set(file.bytes);
  const url = URL.createObjectURL(new Blob([body], { type: file.mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.name;
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }
}

/** Default files.add picker: one file input in the wrapper, the reader's
 * own choice, read once. */
export function defaultPickFile(accept: readonly string[]): Promise<{ name: string; mime: string; bytes: Uint8Array } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept.join(",");
    input.style.display = "none";
    const done = (value: { name: string; mime: string; bytes: Uint8Array } | null) => {
      input.remove();
      resolve(value);
    };
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) return done(null);
      void file.arrayBuffer().then((buffer) => done({ name: file.name, mime: file.type, bytes: new Uint8Array(buffer) }), () => done(null));
    });
    input.addEventListener("cancel", () => done(null));
    document.body.appendChild(input);
    input.click();
  });
}

/** Standard base64 of some bytes, in pieces (a large file). Pure. */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += btoa(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return out;
}


/** What the calls need of the broker: its server access and its file hooks. */
export interface CapCallDeps {
  api<T>(path: string, init?: { method: "POST" | "PUT" | "DELETE"; body?: unknown }): Promise<T>;
  saveFile?(file: { name: string; mime: string; bytes: Uint8Array }): void;
  pickFile?(accept: readonly string[]): Promise<{ name: string; mime: string; bytes: Uint8Array } | null>;
}

/** The store, files and download calls, bound to one broker's deps and route. */
export function createCapCalls(deps: CapCallDeps, route: (path: string, extra?: Record<string, string>) => string) {
  /** Lot 3: one store call, to the server's store routes. */
  const storeCall = async (request: PageCapRequest, collection: string): Promise<{ ok: true; value: unknown } | { ok: false; error: PageCapError; message?: string }> => {
    const id = request.args?.id;
    const docPath = (doc: string) => `store/${encodeURIComponent(collection)}/${encodeURIComponent(doc)}`;
    if (request.cap === "store.list") {
      const query = parsePageStoreQuery(request.args?.query);
      if (!query) return { ok: false, error: "bad_request", message: "This store query is not valid." };
      const body = await deps.api<{ docs?: unknown }>(route(`store/${encodeURIComponent(collection)}`, Object.keys(query).length ? { q: JSON.stringify(query) } : {}));
      return { ok: true, value: Array.isArray(body.docs) ? body.docs : [] };
    }
    if (request.cap === "store.put" && (id === null || id === undefined)) {
      return { ok: true, value: await deps.api(route(`store/${encodeURIComponent(collection)}`), { method: "POST", body: { value: request.args?.value ?? null } }) };
    }
    if (typeof id !== "string" || !PAGE_STORE_DOC_ID.test(id)) return { ok: false, error: "bad_request", message: "A document id is 1 to 64 letters, digits, _ or -." };
    if (request.cap === "store.get") {
      try {
        return { ok: true, value: await deps.api(route(docPath(id))) };
      } catch (cause) {
        // a document that is not there reads as null, not as an error
        if (capFailure(cause).error === "not_found") return { ok: true, value: null };
        throw cause;
      }
    }
    if (request.cap === "store.put") return { ok: true, value: await deps.api(route(docPath(id)), { method: "PUT", body: { value: request.args?.value ?? null } }) };
    await deps.api(route(docPath(id)), { method: "DELETE" });
    return { ok: true, value: true };
  };


  /** Lot 5: the files readers add, through the server's files routes. */
  const filesCall = async (request: PageCapRequest, fromClick: boolean): Promise<{ ok: true; value: unknown } | { ok: false; error: PageCapError; message?: string }> => {
    if (request.cap === "files.list") {
      const body = await deps.api<{ files?: unknown }>(route("files"));
      return { ok: true, value: Array.isArray(body.files) ? body.files : [] };
    }
    if (request.cap === "files.add") {
      // the picker opens from the reader's own click in the page, never on its own
      if (!fromClick) return { ok: false, error: "bad_request", message: "A file is added from a click." };
      const picked = await (deps.pickFile ?? defaultPickFile)(PAGE_CAP_FILE_MIMES);
      if (!picked) return { ok: true, value: null };
      if (!(PAGE_CAP_FILE_MIMES as readonly string[]).includes(picked.mime)) return { ok: false, error: "bad_request", message: "This file type is not allowed." };
      if (picked.bytes.byteLength > PAGE_CAP_LIMITS.fileBytes) return { ok: false, error: "too_large", message: "This file is too large." };
      const name = pageCapFileName(picked.name);
      if (!name) return { ok: false, error: "bad_request", message: "This file name is not allowed." };
      return { ok: true, value: await deps.api(route("files"), { method: "POST", body: { name, mime: picked.mime, data: bytesToBase64(picked.bytes) } }) };
    }
    const fileId = request.args?.id;
    if (typeof fileId !== "string" || !PAGE_FILE_ID.test(fileId)) return { ok: false, error: "bad_request", message: "A file id is needed." };
    const path = `files/${encodeURIComponent(fileId)}`;
    if (request.cap === "files.get") return { ok: true, value: await deps.api(route(path)) };
    await deps.api(route(path), { method: "DELETE" });
    return { ok: true, value: true };
  };

  const downloadFile = (request: PageCapRequest, fromClick: boolean): { ok: true; value: true } | { ok: false; error: PageCapError; message?: string } => {
    // fromClick was read off this message before the capabilities load.
    // The gesture flag is the page's own boolean, so it is not a click.
    if (!fromClick) return { ok: false, error: "bad_request", message: "A download starts from a click." };
    const mime = request.args?.mime;
    if (typeof mime !== "string" || !(PAGE_CAP_FILE_MIMES as readonly string[]).includes(mime)) {
      return { ok: false, error: "bad_request", message: "This file type is not allowed." };
    }
    const name = pageCapFileName(request.args?.name);
    if (!name) return { ok: false, error: "bad_request", message: "This file name is not allowed." };
    const decoded = pageCapFileBytes(request.args?.data);
    if (!decoded.ok) {
      return { ok: false, error: decoded.error, message: decoded.error === "too_large" ? "This file is too large." : "This file data is not valid." };
    }
    const file = { name, mime, bytes: decoded.bytes };
    if (deps.saveFile) deps.saveFile(file);
    else defaultSaveFile(file);
    return { ok: true, value: true };
  };

  return { storeCall, filesCall, downloadFile };
}
