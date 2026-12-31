import { createHash } from "node:crypto";
import { githubAccessFailure } from "../github/github-access.ts";
import type { PageFolder, PageRemoteRepository } from "../../shared/page-sync.ts";

/** The only files of a page folder this server reads or writes. */
export const PAGE_FILES = ["meta.json", "page.html", "page.md", "records.json"];

export type GithubRequest = (url: string, init: RequestInit) => Promise<Response>;

export class PageRequestError extends Error {
  readonly code: "rate_limited" | "network_error" | "access_denied" | "repository_not_found";

  constructor(code: PageRequestError["code"]) {
    super(code);
    this.code = code;
  }
}

function blobSha(content: string) {
  const bytes = Buffer.from(content);
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

/** A single pass over a page. Read only managed paths, once each. GitHub
 * checks the observed blob SHA on updates and deletes, including resolutions. */
export class GithubPageFolder implements PageRemoteRepository {
  private readonly files = new Map<string, { content: string; sha: string }>();
  private readonly root: string;

  private readonly request: GithubRequest;
  private readonly folder: string;
  private readonly current: () => boolean;
  private readonly wrote: (name: string, content: string | null) => void;

  constructor(request: GithubRequest, repository: string, folder: string, current: () => boolean, wrote: (name: string, content: string | null) => void = () => {}) {
    // Only slugs and page ids produced by assignPageFolders.
    if (!/^[A-Za-z0-9_\u0080-\uffff-]+$/.test(folder)) throw Error("Invalid page folder");
    this.request = request;
    this.folder = folder;
    this.current = current;
    this.wrote = wrote;
    this.root = "https://api.github.com/repos/" + repository;
  }

  private async send(path: string, method: string, body?: object): Promise<unknown> {
    if (!this.current()) throw Error("Page changed");
    const response = await this.request(this.root + path, {
      method, redirect: "manual", signal: AbortSignal.timeout(30_000),
      headers: { "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }).catch(() => { throw new PageRequestError("network_error"); });
    if (method === "GET" && response.status === 404 && path.startsWith("/contents/")) return null;
    if (response.status === 429 || (response.status === 403 && githubAccessFailure(response, this.root, null)?.code === "rate_limited")) {
      throw new PageRequestError("rate_limited");
    }
    if (response.status === 401 || response.status === 403) throw new PageRequestError("access_denied");
    // GitHub redirects a renamed repository. Never follow: the setting
    // holds this name, and another repository may take it.
    if ((response.status >= 300 && response.status < 400) || (response.status === 404 && (method === "PUT" || !path))) {
      throw new PageRequestError("repository_not_found");
    }
    if (!response.ok) throw Error("GitHub request failed");
    return response.json();
  }

  private async call(path: string, method: string, body?: object) {
    const value = await this.send(path, method, body);
    if (value === null) return null;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Invalid GitHub response");
    return value as Record<string, unknown>;
  }

  private path(name: string) {
    if (!PAGE_FILES.includes(name)) throw Error("Invalid page file");
    return "/contents/" + encodeURIComponent(this.folder) + "/" + encodeURIComponent(name);
  }

  /** Read the folder. A file whose blob is still the one of `base` is not
   * downloaded again. GitHub answers 404 for a missing file and for a
   * repository that is gone or out of reach alike, so when a file of
   * `expected` is missing without a folder listing, the repository itself
   * must answer before anyone reads that as a deletion. */
  async open(base: PageFolder, expected: string[]) {
    const listing = await this.send("/contents/" + encodeURIComponent(this.folder), "GET");
    if (listing !== null && !Array.isArray(listing)) throw Error("Expected a folder");
    const entries = new Map<unknown, unknown>();
    for (const entry of listing ?? []) entries.set(entry?.name, entry?.sha);
    const missing = PAGE_FILES.filter(name => {
      if (listing && !entries.has(name)) return false;
      const sha = entries.get(name);
      if (typeof sha !== "string" || base[name] === undefined || sha !== blobSha(base[name])) return true;
      this.files.set(name, { sha, content: base[name] });
      return false;
    });
    await this.load(missing);
    if (listing) {
      if (missing.some(name => !this.files.has(name))) throw Error("Folder changed");
    } else if (expected.some(name => !this.files.has(name))) await this.call("", "GET");
  }

  async load(names: string[]) {
    for (const name of names) {
      const file = await this.call(this.path(name), "GET");
      if (file === null) continue;
      if (file.type !== "file" || typeof file.sha !== "string" || !file.sha || file.submodule_git_url) throw Error("Expected a file");
      const blob = file.encoding === "none" ? await this.call("/git/blobs/" + encodeURIComponent(file.sha), "GET") : file;
      if (blob?.encoding !== "base64" || typeof blob.content !== "string") throw Error("Missing content");
      this.files.set(name, { sha: file.sha, content: new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(blob.content, "base64")) });
    }
  }

  async listFolders() { return [this.folder]; }
  async listFiles() { return [...this.files.keys()]; }
  async readFile(_folder: string, name: string) { return this.files.get(name)?.content ?? null; }

  async writeFile(_folder: string, name: string, content: string) {
    await this.call(this.path(name), "PUT", {
      message: "Sync " + this.folder + "/" + name,
      sha: this.files.get(name)?.sha, content: Buffer.from(content).toString("base64"),
    });
    this.files.set(name, { sha: blobSha(content), content });
    this.wrote(name, content);
  }

  async removeFile(_folder: string, name: string) {
    await this.call(this.path(name), "DELETE", {
      message: "Remove " + this.folder + "/" + name, sha: this.files.get(name)!.sha,
    });
    this.files.delete(name);
    this.wrote(name, null);
  }
}
