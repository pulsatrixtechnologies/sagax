import type { PageRemoteRepository } from "../../shared/page-sync.ts";

export type GithubRequest = (url: string, init: RequestInit) => Promise<Response>;

export class PageRequestError extends Error {
  readonly code: "network_error" | "access_denied" | "repository_not_found";

  constructor(code: PageRequestError["code"]) {
    super(code);
    this.code = code;
  }
}

/** A single pass over a page. Read only managed paths, once each. GitHub
 * checks the observed blob SHA on updates and deletes, including resolutions. */
export class GithubPageFolder implements PageRemoteRepository {
  private readonly files = new Map<string, { content: string; sha: string }>();
  private readonly root: string;

  private readonly request: GithubRequest;
  private readonly folder: string;
  private readonly current: () => boolean;

  constructor(request: GithubRequest, repository: string, folder: string, current: () => boolean) {
    // Only slugs and page ids produced by assignPageFolders.
    if (!/^[A-Za-z0-9_\u0080-\uffff-]+$/.test(folder)) throw Error("Invalid page folder");
    this.request = request;
    this.folder = folder;
    this.current = current;
    this.root = "https://api.github.com/repos/" + repository;
  }

  private async call(path: string, method: string, body?: object) {
    if (!this.current()) throw Error("Page changed");
    const response = await this.request(this.root + path, {
      method, redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }).catch(() => { throw new PageRequestError("network_error"); });
    if (method === "GET" && response.status === 404 && path.startsWith("/contents/")) return null;
    if (response.status === 401 || response.status === 403) throw new PageRequestError("access_denied");
    if (response.status === 404 && method === "PUT") throw new PageRequestError("repository_not_found");
    if (!response.ok) throw Error("GitHub request failed");
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Invalid GitHub response");
    return value as Record<string, unknown>;
  }

  private path(name: string) {
    if (!["page.md", "page.html", "meta.json", "records.json"].includes(name)) throw Error("Invalid page file");
    return "/contents/" + encodeURIComponent(this.folder) + "/" + encodeURIComponent(name);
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
  }

  async removeFile(_folder: string, name: string) {
    await this.call(this.path(name), "DELETE", {
      message: "Remove " + this.folder + "/" + name, sha: this.files.get(name)!.sha,
    });
  }
}
