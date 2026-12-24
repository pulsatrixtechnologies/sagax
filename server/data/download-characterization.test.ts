// Characterization of the confined data download (#10498 rework): every
// outcome the download produces must be EXACTLY what origin/main produced,
// message for message, retryable flag for retryable flag. The fixture is a
// frozen copy of origin/main's server/data/download.ts; each scenario runs
// against both modules and the outcomes must be identical. The six outcomes
// the shared-fetch extraction had changed (redirect refusals that lost their
// message and became retryable, the wrong host named after a hop, 404/500
// answers over the declared cap rendered "too large") are pinned with their
// exact origin/main wording: the download module stays untouched by any
// extraction of shared code.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MediaProxyResolver, ResolvedAddress } from "../media/media-proxy-guard.ts";
import * as live from "./download.ts";
import * as origin from "./download-origin-main.fixture.ts";
import type { DataFailure } from "./types.ts";

type Module = typeof live;
type Call = { url: string; address: ResolvedAddress };
type Outcome = Record<string, unknown>;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

function target(): string {
  const dir = mkdtempSync(join(tmpdir(), "omb-download-characterization-"));
  dirs.push(dir);
  return join(dir, "nested", "file.csv");
}

/** A resolver from a fixed table; an unknown name does not resolve. */
function resolver(table: Record<string, string[]>): MediaProxyResolver {
  return async (hostname) => {
    const found = table[hostname];
    if (!found) throw new Error("ENOTFOUND");
    return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };
}

function reply(status: number, headers: Record<string, string> = {}, body: string | Buffer[] = ""): live.DownloadResponse {
  const stream = Readable.from(typeof body === "string" ? [Buffer.from(body)] : body) as live.DownloadResponse;
  stream.statusCode = status;
  stream.headers = headers;
  return stream;
}

/** Answers by URL; records each request with the address it was pinned to. */
function transport(routes: Record<string, () => live.DownloadResponse>) {
  const calls: Call[] = [];
  const open: live.DownloadTransport = async (url, address) => {
    calls.push({ url: url.href, address });
    const route = routes[url.href];
    if (!route) throw new Error(`unexpected request to ${url.href}`);
    return route();
  };
  return { open, calls };
}

const PUBLIC = resolver({ "data.example.com": ["93.184.216.34"], "cdn.example.net": ["2606:2800:220:1:248:1893:25c8:1946"] });

/** A thrown value as comparable fields: a DataFailure's own fields, anything
 * else by name and message (a scenario that lets a non-DataFailure escape is
 * a behavior difference the comparison must show). */
function fields(error: unknown): Record<string, unknown> {
  if (error instanceof Error && error.name === "DataFailure") {
    const failure = error as unknown as DataFailure;
    return { failure: true, name: failure.name, code: failure.error.code, message: failure.error.message, retryable: failure.error.retryable ?? null, hint: failure.error.hint ?? null };
  }
  return { failure: false, name: (error as Error)?.name, message: String((error as Error)?.message) };
}

/** The settled result of one downloadGuarded call. */
async function settled(promise: Promise<{ bytes: number }>, file: string): Promise<Outcome> {
  try {
    return { ok: (await promise).bytes, file: existsSync(file) ? readFileSync(file, "utf8") : null };
  } catch (error) {
    return { ...fields(error), file: existsSync(file) ? readFileSync(file, "utf8") : null };
  }
}

type Scenario = (mod: Module) => Promise<Outcome>;

/** The nineteen scenarios: the thirteen the download's own tests cover, then
 * the six outcomes the extraction had changed (each one asserted below with
 * its exact origin/main wording, so the comparison cannot pass vacuously). */
const SCENARIOS: Array<[string, Scenario]> = [
  ["downloads a public https file to the destination, pinned", async (mod) => {
    const file = target();
    const { open, calls } = transport({ "https://data.example.com/a.csv?token=secret": () => reply(200, { "content-length": "8" }, "x\n1\n2\n3\n") });
    const outcome = await settled(mod.downloadGuarded("https://data.example.com/a.csv?token=secret", file, { resolver: PUBLIC, transport: open }), file);
    return { ...outcome, calls };
  }],

  ["refuses private, loopback, link-local and metadata literals before any request", async (mod) => {
    const { open, calls } = transport({});
    const out: Outcome[] = [];
    for (const url of ["https://127.0.0.1/a.csv", "https://10.1.2.3/a.csv", "https://192.168.1.10/a.csv", "https://169.254.169.254/latest/meta-data/", "https://168.63.129.16/machine", "https://[::1]/a.csv", "https://[fd00:ec2::254]/a.csv", "https://100.100.100.100/a.csv", "https://localhost/a.csv"]) {
      out.push(await settled(mod.downloadGuarded(url, target(), { resolver: PUBLIC, transport: open }), target()));
    }
    return { out, calls };
  }],

  ["refuses a name that resolves to a private or metadata address, even beside a public one", async (mod) => {
    const { open, calls } = transport({});
    const dns = resolver({ "inside.example.com": ["10.0.0.5"], "mixed.example.com": ["93.184.216.34", "169.254.169.254"], "cluster.example.com": ["172.20.0.1"] });
    const out: Outcome[] = [];
    for (const host of ["inside.example.com", "mixed.example.com", "cluster.example.com"]) {
      out.push(await settled(mod.downloadGuarded(`https://${host}/a.csv`, target(), { resolver: dns, transport: open }), target()));
    }
    return { out, calls };
  }],

  ["ignores the media proxy's operator allowlist", async (mod) => {
    vi.stubEnv("SAGAX_MEDIA_PROXY_ALLOW_HOSTS", "127.0.0.1,10.0.0.0/8,inside.example.com");
    const { open, calls } = transport({});
    const dns = resolver({ "inside.example.com": ["10.0.0.5"] });
    const out = [
      await settled(mod.downloadGuarded("https://127.0.0.1/a.csv", target(), { resolver: dns, transport: open }), target()),
      await settled(mod.downloadGuarded("https://inside.example.com/a.csv", target(), { resolver: dns, transport: open }), target()),
    ];
    return { out, calls };
  }],

  ["refuses http, other schemes and other ports", async (mod) => {
    const { open, calls } = transport({});
    const out: Outcome[] = [];
    for (const url of ["http://data.example.com/a.csv", "ftp://data.example.com/a.csv", "file:///etc/passwd", "https://data.example.com:8443/a.csv", "not a url"]) {
      out.push(await settled(mod.downloadGuarded(url, target(), { resolver: PUBLIC, transport: open }), target()));
    }
    return { out, calls };
  }],

  ["follows a redirect to another public https host, checking it again", async (mod) => {
    const file = target();
    const { open, calls } = transport({
      "https://data.example.com/a.csv": () => reply(302, { location: "https://cdn.example.net/blob/a.csv" }),
      "https://cdn.example.net/blob/a.csv": () => reply(200, {}, "ok"),
    });
    const outcome = await settled(mod.downloadGuarded("https://data.example.com/a.csv", file, { resolver: PUBLIC, transport: open }), file);
    return { ...outcome, calls };
  }],

  ["refuses a redirect to http", async (mod) => {
    const file = target();
    const { open, calls } = transport({ "https://data.example.com/a.csv": () => reply(301, { location: "http://data.example.com/a.csv" }) });
    const outcome = await settled(mod.downloadGuarded("https://data.example.com/a.csv", file, { resolver: PUBLIC, transport: open }), file);
    return { ...outcome, calls };
  }],

  ["refuses a redirect to a private or metadata address", async (mod) => {
    const out: Outcome[] = [];
    for (const location of ["https://169.254.169.254/latest/meta-data/iam", "https://10.0.0.5/x.csv", "https://localhost/x.csv", "https://[::1]/x"]) {
      const { open } = transport({ "https://data.example.com/a.csv": () => reply(307, { location }) });
      out.push(await settled(mod.downloadGuarded("https://data.example.com/a.csv", target(), { resolver: PUBLIC, transport: open }), target()));
    }
    return { out };
  }],

  ["stops after five redirects", async (mod) => {
    const routes: Record<string, () => live.DownloadResponse> = {};
    for (let i = 0; i <= live.DATA_DOWNLOAD_MAX_REDIRECTS + 1; i++) routes[`https://data.example.com/${i}`] = () => reply(302, { location: `/${i + 1}` });
    const { open, calls } = transport(routes);
    const outcome = await settled(mod.downloadGuarded("https://data.example.com/0", target(), { resolver: PUBLIC, transport: open }), target());
    return { ...outcome, requestCount: calls.length };
  }],

  ["refuses a body over the cap, declared or streamed, and leaves no file", async (mod) => {
    const declaredFile = target();
    const declared = transport({ "https://data.example.com/a.csv": () => reply(200, { "content-length": "11" }, "01234567890") });
    const declaredOut = await settled(mod.downloadGuarded("https://data.example.com/a.csv", declaredFile, { resolver: PUBLIC, transport: declared.open, maxBytes: 10 }), declaredFile);
    const streamedFile = target();
    const streamed = transport({ "https://data.example.com/a.csv": () => reply(200, {}, [Buffer.alloc(6), Buffer.alloc(6)]) });
    const streamedOut = await settled(mod.downloadGuarded("https://data.example.com/a.csv", streamedFile, { resolver: PUBLIC, transport: streamed.open, maxBytes: 10 }), streamedFile);
    return { declaredOut, streamedOut };
  }],

  ["times out a slow answer, naming the host it last went to", async (mod) => {
    const slow: live.DownloadTransport = (_url, _address, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    const outcome = await settled(mod.downloadGuarded("https://data.example.com/a.csv", target(), { resolver: PUBLIC, transport: slow, timeoutMs: 50 }), target());
    return outcome;
  }],

  ["says not found for a 404, and never echoes the path, query or a token", async (mod) => {
    const { open } = transport({
      "https://data.example.com/hidden/a.csv?token=s3cr3t": () => reply(404),
      "https://data.example.com/b.csv?sig=s3cr3t": () => reply(500),
    });
    const missing = await settled(mod.downloadGuarded("https://data.example.com/hidden/a.csv?token=s3cr3t", target(), { resolver: PUBLIC, transport: open }), target());
    const broken = await settled(mod.downloadGuarded("https://data.example.com/b.csv?sig=s3cr3t", target(), { resolver: PUBLIC, transport: open }), target());
    const failing: live.DownloadTransport = async () => { throw Object.assign(new Error("connect ECONNREFUSED https://data.example.com/c.csv?token=s3cr3t"), { code: "ECONNREFUSED" }); };
    const refused = await settled(mod.downloadGuarded("https://data.example.com/c.csv?token=s3cr3t", target(), { resolver: PUBLIC, transport: failing }), target());
    return { missing, broken, refused };
  }],

  ["pins the socket's DNS answer to the checked address", async (mod) => {
    const pin = (lookup: ReturnType<typeof live.pinnedLookup>) => {
      const single: unknown[] = [];
      const all: unknown[] = [];
      lookup("rebind.example.com", { family: 0 }, (...args: unknown[]) => single.push(args));
      lookup("rebind.example.com", { all: true }, (...args: unknown[]) => all.push(args));
      return { single, all };
    };
    const address = { address: "93.184.216.34", family: 4 } as const;
    return { live: pin(mod.pinnedLookup(address)), origin: pin(origin.pinnedLookup(address)) };
  }],

  // the six outcomes the extraction had changed, pinned with their exact
  // origin/main wording:
  ["a redirect without a destination keeps its own message, not retryable", async (mod) => {
    const { open } = transport({ "https://data.example.com/a.csv": () => reply(302, {}) });
    return await settled(mod.downloadGuarded("https://data.example.com/a.csv", target(), { resolver: PUBLIC, transport: open }), target());
  }],

  ["a redirect to an unusable address keeps its own message, not retryable", async (mod) => {
    // "://x" is the location that fails to resolve against the base; a mere
    // relative string with spaces is a valid redirect target
    const { open } = transport({ "https://data.example.com/a.csv": () => reply(302, { location: "://x" }) });
    return await settled(mod.downloadGuarded("https://data.example.com/a.csv", target(), { resolver: PUBLIC, transport: open }), target());
  }],

  ["a 404 over the declared cap stays a 404, not too large", async (mod) => {
    const { open } = transport({ "https://data.example.com/a.csv": () => reply(404, { "content-length": "999999999" }) });
    return await settled(mod.downloadGuarded("https://data.example.com/a.csv", target(), { resolver: PUBLIC, transport: open, maxBytes: 10 }), target());
  }],

  ["a 500 over the declared cap stays an HTTP answer, not too large", async (mod) => {
    const { open } = transport({ "https://data.example.com/a.csv": () => reply(500, { "content-length": "999999999" }) });
    return await settled(mod.downloadGuarded("https://data.example.com/a.csv", target(), { resolver: PUBLIC, transport: open, maxBytes: 10 }), target());
  }],

  ["a timeout after a redirect names the last hop, not the first", async (mod) => {
    const slow: live.DownloadTransport = async (url, _address, signal) => url.hostname === "data.example.com"
      ? reply(302, { location: "https://cdn.example.net/blob/a.csv" })
      : await new Promise((_resolve, reject) => { signal.addEventListener("abort", () => reject(signal.reason), { once: true }); });
    return await settled(mod.downloadGuarded("https://data.example.com/a.csv", target(), { resolver: PUBLIC, transport: slow, timeoutMs: 50 }), target());
  }],

  ["a connection failure after a redirect names the hop that failed", async (mod) => {
    const failing: live.DownloadTransport = async (url) => {
      if (url.hostname === "data.example.com") return reply(302, { location: "https://cdn.example.net/blob/a.csv" });
      throw Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" });
    };
    return await settled(mod.downloadGuarded("https://data.example.com/a.csv", target(), { resolver: PUBLIC, transport: failing }), target());
  }],
];

/** What each of the six changed outcomes must read, word for word. */
const PINS: Record<string, (outcome: Outcome) => void> = {
  "a redirect without a destination keeps its own message, not retryable": (outcome) => {
    expect(outcome).toMatchObject({ failure: true, code: "source_unsupported", message: "The server at data.example.com answered a redirect without a destination.", retryable: null });
  },
  "a redirect to an unusable address keeps its own message, not retryable": (outcome) => {
    expect(outcome).toMatchObject({ failure: true, code: "source_unsupported", message: "The server at data.example.com redirected to an address that is not valid.", retryable: null });
  },
  "a 404 over the declared cap stays a 404, not too large": (outcome) => {
    expect(outcome).toMatchObject({ failure: true, code: "source_not_found", message: "The server at data.example.com answered HTTP 404." });
  },
  "a 500 over the declared cap stays an HTTP answer, not too large": (outcome) => {
    expect(outcome).toMatchObject({ failure: true, code: "source_unsupported", retryable: true, message: "The server at data.example.com answered HTTP 500." });
  },
  "a timeout after a redirect names the last hop, not the first": (outcome) => {
    expect(outcome).toMatchObject({ failure: true, code: "timeout", retryable: true, message: "The download from cdn.example.net took too long." });
  },
  "a connection failure after a redirect names the hop that failed": (outcome) => {
    expect(outcome).toMatchObject({ failure: true, code: "source_unsupported", retryable: true, message: "The download from cdn.example.net failed (ETIMEDOUT)." });
  },
};

describe("the data download is exactly origin/main's (#10498 rework)", () => {
  it("produces the same outcome as the frozen module in all nineteen scenarios", async () => {
    expect(SCENARIOS).toHaveLength(19);
    for (const [name, scenario] of SCENARIOS) {
      const liveOutcome = await scenario(live);
      const originOutcome = await scenario(origin);
      expect(liveOutcome, name).toEqual(originOutcome);
      PINS[name]?.(liveOutcome);
    }
  });
});