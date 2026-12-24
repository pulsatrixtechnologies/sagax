// #10462: the server takes a plugin's site mark from the plugin's own domain
// (never a third-party icon service), keeps it, and answers the page.
// #10491: every request goes through the guarded fetch (the address a name
// resolves to is checked before the request, each redirect hop too, the
// socket pinned), and what is kept is bounded (a smaller cap per icon, a
// total byte budget, the oldest evicted first).
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { DownloadResponse, DownloadTransport } from "../data/guarded-fetch.ts";
import type { MediaProxyResolver } from "../media/media-proxy-guard.ts";
import { clearSiteIcons, siteIcon } from "./plugin-site-icon.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8J8BAAj/Af9ZVk0AAAAAAElFTkSuQmCC", "base64");

beforeEach(() => clearSiteIcons());
afterEach(() => clearSiteIcons());

/** Public addresses for the test names; a name outside resolves to a private
 * one (`privateNames`), and an unknown name does not resolve. */
const PUBLIC: Record<string, string> = {
  "mcp.notion.com": "93.184.216.34",
  "notes.example.test": "93.184.216.35",
  "cdn.notes.example.test": "93.184.216.36",
  "elsewhere.example.net": "93.184.216.37",
  "gone.example.test": "93.184.216.38",
};
function resolver(privateNames: Record<string, string> = {}): MediaProxyResolver {
  return async (hostname) => {
    if (privateNames[hostname]) return [{ address: privateNames[hostname]!, family: 4 }];
    const address = PUBLIC[hostname];
    if (!address) throw new Error("ENOTFOUND");
    return [{ address, family: 4 }];
  };
}

function reply(status: number, headers: Record<string, string> = {}, body: string | Buffer = ""): DownloadResponse {
  const stream = Readable.from([Buffer.from(body)]) as DownloadResponse;
  stream.statusCode = status;
  stream.headers = headers;
  return stream;
}

const picture = (body: string | Buffer = PNG) => reply(200, { "content-type": "image/png" }, body);

/** Answers by URL (an unlisted URL is a 404) and records each request. */
function transport(routes: Record<string, () => DownloadResponse>) {
  const asked: string[] = [];
  const open: DownloadTransport = async (url) => {
    asked.push(url.href);
    const route = routes[url.href];
    return route ? route() : reply(404);
  };
  return { asked, open };
}

describe("a plugin's site mark (#10462)", () => {
  it("takes /favicon.ico from the domain itself", async () => {
    const { asked, open } = transport({ "https://mcp.notion.com/favicon.ico": () => reply(200, { "content-type": "image/x-icon" }, PNG) });
    const icon = await siteIcon("mcp.notion.com", { transport: open, resolver: resolver() });
    expect(icon).toMatchObject({ type: "image/x-icon" });
    expect(asked).toEqual(["https://mcp.notion.com/favicon.ico"]);
  });

  it("falls to the icon the home page names when there is no readable /favicon.ico", async () => {
    const { asked, open } = transport({
      "https://notes.example.test/": () => reply(200, { "content-type": "text/html" }, `<html><head><link rel="icon" href="/assets/icon.png"></head></html>`),
      "https://notes.example.test/assets/icon.png": picture,
    });
    const icon = await siteIcon("notes.example.test", { transport: open, resolver: resolver() });
    expect(icon).toMatchObject({ type: "image/png" });
    expect(asked).toEqual(["https://notes.example.test/favicon.ico", "https://notes.example.test/", "https://notes.example.test/assets/icon.png"]);
  });

  it("never fetches an address the page names off the domain's own names", async () => {
    const { asked, open } = transport({
      "https://notes.example.test/": () => reply(200, { "content-type": "text/html" }, `<html><head><link rel="icon" href="https://elsewhere.example.net/i.png"></head></html>`),
    });
    expect(await siteIcon("notes.example.test", { transport: open, resolver: resolver() })).toBeNull();
    expect(asked.some((url) => url.includes("elsewhere.example.net"))).toBe(false);
  });

  it("answers null for a domain that has no mark, and keeps the miss for a while", async () => {
    const { asked, open } = transport({});
    expect(await siteIcon("gone.example.test", { transport: open, resolver: resolver() })).toBeNull();
    expect(await siteIcon("gone.example.test", { transport: open, resolver: resolver() })).toBeNull();
    expect(asked).toHaveLength(2); // favicon.ico + home page, once
  });

  it("keeps a mark: the domain is asked once a day, not once per row", async () => {
    const { asked, open } = transport({ "https://mcp.notion.com/favicon.ico": () => reply(200, { "content-type": "image/x-icon" }, PNG) });
    const first = await siteIcon("mcp.notion.com", { transport: open, resolver: resolver(), now: 1_000 });
    const second = await siteIcon("mcp.notion.com", { transport: open, resolver: resolver(), now: 60_000 });
    expect(second).toBe(first);
    expect(asked).toHaveLength(1);
  });

  it("refuses a domain that is not one, and never fetches it", async () => {
    const { asked, open } = transport({});
    for (const bad of ["", "https://x.test/a", "x.test/../y", "169.254.169.254", "a b.test"]) {
      expect(await siteIcon(bad, { transport: open, resolver: resolver() })).toBeNull();
    }
    expect(asked).toEqual([]);
  });

  it("refuses a mark a redirect moved off the domain's own names (#10466 review)", async () => {
    const { open } = transport({
      "https://notes.example.test/favicon.ico": () => reply(302, { location: "https://elsewhere.example.net/favicon.ico" }),
      "https://elsewhere.example.net/favicon.ico": picture,
    });
    expect(await siteIcon("notes.example.test", { transport: open, resolver: resolver() })).toBeNull();
  });

  it("keeps a mark a redirect kept on a subdomain of the domain", async () => {
    const { open } = transport({
      "https://notes.example.test/favicon.ico": () => reply(302, { location: "https://cdn.notes.example.test/favicon.ico" }),
      "https://cdn.notes.example.test/favicon.ico": picture,
    });
    expect(await siteIcon("notes.example.test", { transport: open, resolver: resolver() })).toMatchObject({ type: "image/png" });
  });

  it("keeps no svg: a third party's svg would run script in the app's origin", async () => {
    const { open } = transport({ "https://notes.example.test/favicon.ico": () => reply(200, { "content-type": "image/svg+xml" }, PNG) });
    expect(await siteIcon("notes.example.test", { transport: open, resolver: resolver() })).toBeNull();
  });

  it("keeps only pictures: a home page's text is not a mark", async () => {
    const { open } = transport({
      "https://notes.example.test/": () => reply(200, { "content-type": "text/html" }, `<html><head><link rel="icon" href="/i.png"></head></html>`),
      "https://notes.example.test/i.png": () => reply(200, { "content-type": "text/html" }, "<html>not a picture</html>"),
    });
    expect(await siteIcon("notes.example.test", { transport: open, resolver: resolver() })).toBeNull();
  });
});

describe("the outgoing-address guard on the site mark (#10491)", () => {
  it("refuses a name that resolves to a private address without any request", async () => {
    const { asked, open } = transport({});
    for (const host of ["inside.example.test", "loop.test", "metadata.test"]) {
      const dns = resolver({ [host]: { "inside.example.test": "10.0.0.5", "loop.test": "127.0.0.1", "metadata.test": "169.254.169.254" }[host]! });
      expect(await siteIcon(host, { transport: open, resolver: dns })).toBeNull();
    }
    expect(asked).toEqual([]);
  });

  it("refuses a redirect to a private address at the hop, before its request", async () => {
    const { asked, open } = transport({
      "https://notes.example.test/favicon.ico": () => reply(302, { location: "https://inside.example.test/i.png" }),
    });
    const dns = resolver({ "inside.example.test": "192.168.1.10" });
    expect(await siteIcon("notes.example.test", { transport: open, resolver: dns })).toBeNull();
    // the refused hop was never requested; the home page after it is the domain's own
    expect(asked).toEqual(["https://notes.example.test/favicon.ico", "https://notes.example.test/"]);
  });

  it("refuses a redirect to a loopback literal at the hop", async () => {
    const { asked, open } = transport({
      "https://notes.example.test/favicon.ico": () => reply(301, { location: "http://127.0.0.1/favicon.ico" }),
    });
    expect(await siteIcon("notes.example.test", { transport: open, resolver: resolver() })).toBeNull();
    expect(asked).toEqual(["https://notes.example.test/favicon.ico", "https://notes.example.test/"]);
  });
});

describe("what is kept is bounded (#10491)", () => {
  it("keeps no icon over the per-icon cap, and keeps the largest one seen in the wild", async () => {
    const big = picture(Buffer.alloc(256 * 1024 + 1, 7));
    const wild = picture(Buffer.alloc(205_556, 7)); // the largest favicon seen on a real domain
    const { open } = transport({
      "https://notes.example.test/favicon.ico": () => big,
      "https://mcp.notion.com/favicon.ico": () => wild,
    });
    expect(await siteIcon("notes.example.test", { transport: open, resolver: resolver() })).toBeNull();
    expect(await siteIcon("mcp.notion.com", { transport: open, resolver: resolver() })).toMatchObject({ type: "image/png" });
  });

  it("finds the icon of a home page over a megabyte, reading only its beginning", async () => {
    const early = `<html><head><link rel="icon" href="/i.png"></head>${"x".repeat(2 * 1024 * 1024)}`;
    const late = `<html><head>${"x".repeat(300_000)}<link rel="icon" href="/i.png"></head></html>`;
    const { open } = transport({
      "https://notes.example.test/": () => reply(200, { "content-type": "text/html", "content-length": String(early.length) }, early),
      "https://gone.example.test/": () => reply(200, { "content-type": "text/html", "content-length": String(late.length) }, late),
      "https://notes.example.test/i.png": picture,
    });
    // the page is never refused for its size: the icon link in its first
    // 200 000 characters is found; one past them is not
    expect(await siteIcon("notes.example.test", { transport: open, resolver: resolver() })).toMatchObject({ type: "image/png" });
    expect(await siteIcon("gone.example.test", { transport: open, resolver: resolver() })).toBeNull();
  });

  it("evicts the oldest marks when the kept bytes pass the budget", async () => {
    const routes: Record<string, () => DownloadResponse> = {};
    const names: string[] = [];
    for (let i = 0; i < 70; i++) {
      // each name is PUBLIC-resolvable and asks one 120 KiB picture: 70 of
      // them pass the 8 MiB budget, so the first ones are evicted
      const host = `site${String(i).padStart(2, "0")}.example.test`;
      names.push(host);
      PUBLIC[host] = `93.184.${Math.floor(i / 256)}.${(i % 256) + 1}`;
      routes[`https://${host}/favicon.ico`] = () => picture(Buffer.alloc(120 * 1024, 3));
    }
    const { asked, open } = transport(routes);
    for (const host of names) expect(await siteIcon(host, { transport: open, resolver: resolver(), now: 0 })).toMatchObject({ type: "image/png" });
    expect(asked).toHaveLength(70);
    // the first domain was evicted: asking it again fetches it anew
    expect(await siteIcon(names[0]!, { transport: open, resolver: resolver(), now: 1_000 })).toMatchObject({ type: "image/png" });
    expect(asked).toHaveLength(71);
    // the last one is still kept: asking it again fetches nothing
    expect(await siteIcon(names[names.length - 1]!, { transport: open, resolver: resolver(), now: 2_000 })).toMatchObject({ type: "image/png" });
    expect(asked).toHaveLength(71);
  });
});
