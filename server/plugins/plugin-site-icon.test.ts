// #10462: the server takes a plugin's site mark from the plugin's own domain
// (never a third-party icon service), keeps it, and answers the page.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { clearSiteIcons, siteIcon } from "./plugin-site-icon.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8J8BAAj/Af9ZVk0AAAAAAElFTkSuQmCC", "base64");

beforeEach(() => clearSiteIcons());
afterEach(() => clearSiteIcons());

/** A fetch stub that records every address it was asked for. */
function stub(routes: Record<string, { status?: number; type?: string; body?: string }>) {
  const asked: string[] = [];
  const fetcher = (async (address: string | URL | Request) => {
    const url = String(address);
    asked.push(url);
    const hit = routes[url];
    if (!hit) return new Response("no", { status: 404 });
    return new Response(hit.body ?? PNG.toString("base64"), { status: hit.status ?? 200, headers: { "content-type": hit.type ?? "image/png" } });
  }) as unknown as typeof fetch;
  return { asked, fetcher };
}

describe("a plugin's site mark (#10462)", () => {
  it("takes /favicon.ico from the domain itself", async () => {
    const { asked, fetcher } = stub({ "https://mcp.notion.com/favicon.ico": { type: "image/x-icon" } });
    const icon = await siteIcon("mcp.notion.com", fetcher);
    expect(icon).toMatchObject({ type: "image/x-icon" });
    expect(asked).toEqual(["https://mcp.notion.com/favicon.ico"]);
  });

  it("falls to the icon the home page names when there is no readable /favicon.ico", async () => {
    const { asked, fetcher } = stub({
      "https://notes.example.test/favicon.ico": { status: 404 },
      "https://notes.example.test/": { type: "text/html", body: `<html><head><link rel="icon" href="/assets/icon.png"></head></html>` },
      "https://notes.example.test/assets/icon.png": { type: "image/png" },
    });
    const icon = await siteIcon("notes.example.test", fetcher);
    expect(icon).toMatchObject({ type: "image/png" });
    expect(asked).toEqual(["https://notes.example.test/favicon.ico", "https://notes.example.test/", "https://notes.example.test/assets/icon.png"]);
  });

  it("never fetches an address the page names off the domain's own names", async () => {
    const { asked, fetcher } = stub({
      "https://notes.example.test/favicon.ico": { status: 404 },
      "https://notes.example.test/": { type: "text/html", body: `<html><head><link rel="icon" href="https://elsewhere.example.net/i.png"></head></html>` },
    });
    expect(await siteIcon("notes.example.test", fetcher)).toBeNull();
    expect(asked.some((url) => url.includes("elsewhere.example.net"))).toBe(false);
  });

  it("answers null for a domain that has no mark, and keeps the miss for a while", async () => {
    const { asked, fetcher } = stub({});
    expect(await siteIcon("gone.example.test", fetcher)).toBeNull();
    expect(await siteIcon("gone.example.test", fetcher)).toBeNull();
    expect(asked).toHaveLength(2); // favicon.ico + home page, once
  });

  it("keeps a mark: the domain is asked once a day, not once per row", async () => {
    const { asked, fetcher } = stub({ "https://mcp.notion.com/favicon.ico": { type: "image/x-icon" } });
    const first = await siteIcon("mcp.notion.com", fetcher, 1_000);
    const second = await siteIcon("mcp.notion.com", fetcher, 60_000);
    expect(second).toBe(first);
    expect(asked).toHaveLength(1);
  });

  it("refuses a domain that is not one, and never fetches it", async () => {
    const { asked, fetcher } = stub({});
    for (const bad of ["", "https://x.test/a", "x.test/../y", "169.254.169.254", "a b.test"]) {
      expect(await siteIcon(bad, fetcher)).toBeNull();
    }
    expect(asked).toEqual([]);
  });

  it("refuses a mark a redirect moved off the domain's own names (#10466 review)", async () => {
    const fetcher = (async (address: string | URL | Request) => {
      const response = new Response(PNG.toString("base64"), { headers: { "content-type": "image/png" } });
      Object.defineProperty(response, "url", { value: `https://elsewhere.example.net${new URL(String(address)).pathname}` });
      return response;
    }) as unknown as typeof fetch;
    expect(await siteIcon("notes.example.test", fetcher)).toBeNull();
  });

  it("keeps a mark a redirect kept on a subdomain of the domain", async () => {
    const fetcher = (async () => {
      const response = new Response(PNG.toString("base64"), { headers: { "content-type": "image/png" } });
      Object.defineProperty(response, "url", { value: "https://cdn.notes.example.test/favicon.ico" });
      return response;
    }) as unknown as typeof fetch;
    expect(await siteIcon("notes.example.test", fetcher)).toMatchObject({ type: "image/png" });
  });

  it("keeps no svg: a third party's svg would run script in the app's origin", async () => {
    const { fetcher } = stub({ "https://notes.example.test/favicon.ico": { type: "image/svg+xml" } });
    expect(await siteIcon("notes.example.test", fetcher)).toBeNull();
  });

  it("keeps only pictures: a home page's text is not a mark", async () => {
    const { fetcher } = stub({
      "https://notes.example.test/favicon.ico": { status: 404 },
      "https://notes.example.test/": { type: "text/html", body: `<html><head><link rel="icon" href="/i.png"></head></html>` },
      "https://notes.example.test/i.png": { type: "text/html", body: "<html>not a picture</html>" },
    });
    expect(await siteIcon("notes.example.test", fetcher)).toBeNull();
  });
});