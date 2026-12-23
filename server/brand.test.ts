import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { brandForPage, DEFAULT_BRAND, describeBrand, loadBrand } from "./brand.ts";

const dirs: string[] = [];
// What the gate answers: every feature on (the source-available edition, or a layer
// granting whitelabel), or an enterprise layer that withholds it.
const whitelabelOn = (feature: string) => feature === "whitelabel";
const layerWithholds = () => false;

function brandFile(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "omb-brand-"));
  dirs.push(dir);
  const file = join(dir, "brand.json");
  writeFileSync(file, content);
  return file;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("brand.json", () => {
  it("is the default brand when no file exists, pointing at where one would go", () => {
    const file = join(tmpdir(), "omb-brand-missing", "brand.json");
    expect(loadBrand({ file, isEntitled: whitelabelOn })).toEqual({ brand: DEFAULT_BRAND, source: "default", file });
    expect(describeBrand(loadBrand({ file, isEntitled: whitelabelOn }))).toBe("brand: default");
  });

  it("applies a valid file when whitelabel is on", () => {
    const file = brandFile(JSON.stringify({
      name: "Reliable Platform",
      tagline: "Back office, on autopilot",
      accent: "#1D4ED8",
      logo: "data:image/svg+xml;base64,PHN2Zy8+",
      supportUrl: "https://help.reliable.example",
    }));
    const status = loadBrand({ file, isEntitled: whitelabelOn });
    expect(status.source).toBe("file");
    expect(status.brand.name).toBe("Reliable Platform");
    expect(status.brand.accent).toBe("#1D4ED8");
    expect(status.notice).toBeUndefined();
    expect(describeBrand(status)).toBe(`brand: Reliable Platform (from ${file})`);
  });

  it("applies a valid file on the source-available edition, with no enterprise layer and no key", () => {
    const file = brandFile(JSON.stringify({ name: "Acme", accent: "#1D4ED8" }));
    const status = loadBrand({ file });
    expect(status).toEqual({ brand: { name: "Acme", accent: "#1D4ED8" }, source: "file", file });
  });

  it("keeps the default brand when an enterprise layer withholds whitelabel, and says so", () => {
    const file = brandFile(JSON.stringify({ name: "Acme" }));
    const status = loadBrand({ file, isEntitled: layerWithholds });
    expect(status.brand).toEqual(DEFAULT_BRAND);
    expect(status.source).toBe("default");
    expect(status.notice).toContain("the enterprise layer on this server does not grant whitelabel");
  });

  it("explains a broken file in terms of what to change, and never applies it", () => {
    const cases: Array<[string, RegExp]> = [
      ["{not json", /not valid JSON/],
      [JSON.stringify({ name: "" }), /name: name must not be empty/],
      [JSON.stringify({ name: "x".repeat(41) }), /name must be 40 characters or fewer/],
      [JSON.stringify({ name: "Acme", accent: "blue" }), /accent: accent must be a 6-digit hex colour/],
      [JSON.stringify({ name: "Acme", logo: "http://insecure.example/logo.png" }), /logo: logo must be a data:image/],
      [JSON.stringify({ name: "Acme", supportUrl: "http://help.example" }), /supportUrl: supportUrl must be an https/],
      [JSON.stringify({ name: "Acme", colour: "#000000" }), /colour/],
    ];
    for (const [content, expected] of cases) {
      const status = loadBrand({ file: brandFile(content), isEntitled: whitelabelOn });
      expect(status.brand, content).toEqual(DEFAULT_BRAND);
      expect(status.notice, content).toMatch(expected);
      expect(status.notice, content).toMatch(/using the default brand$/);
    }
  });

  it("validates before gating, so an operator whose layer withholds whitelabel still learns about a broken file", () => {
    const status = loadBrand({ file: brandFile(JSON.stringify({ name: "Acme", accent: "nope" })), isEntitled: layerWithholds });
    expect(status.notice).toMatch(/accent/);
  });
});

describe("the brand's favicon", () => {
  it("accepts a small data URI or an https URL and refuses anything else", async () => {
    const { brandSchema } = await import("./brand.ts");
    expect(brandSchema.safeParse({ name: "Agent Ada", favicon: "data:image/png;base64,iVBORw0KGgo=" }).success).toBe(true);
    expect(brandSchema.safeParse({ name: "Agent Ada", favicon: "https://agentada.cc/icon.png" }).success).toBe(true);
    expect(brandSchema.safeParse({ name: "Agent Ada", favicon: "http://agentada.cc/icon.png" }).success).toBe(false);
    expect(brandSchema.safeParse({ name: "Agent Ada", favicon: "/icon.png" }).success).toBe(false);
    expect(brandSchema.safeParse({ name: "Agent Ada", favicon: `data:image/png;base64,${"A".repeat(130_000)}` }).success).toBe(false);
  });
});

describe("the brand as the web page reads it", () => {
  const status = (favicon?: string) => ({ brand: { name: "Acme", ...(favicon ? { favicon } : {}) }, source: "file" as const, file: "brand.json" });
  const icon = (type = "image/png", body = "icon") => async () => new Response(body, { headers: { "content-type": type } });

  it("carries an https tab icon inline, read once an hour", async () => {
    let reads = 0;
    const read = async () => { reads += 1; return icon()(); };
    const at = "https://acme.example.test/icon.png";
    const inline = `data:image/png;base64,${Buffer.from("icon").toString("base64")}`;
    expect((await brandForPage(status(at), read as typeof fetch, 0)).brand.favicon).toBe(inline);
    expect((await brandForPage(status(at), read as typeof fetch, 1_000)).brand.favicon).toBe(inline);
    expect(reads).toBe(1);
  });

  it("keeps the address when it answers no picture, and leaves the rest alone", async () => {
    const at = "https://acme.example.test/other.png";
    expect((await brandForPage(status(at), icon("text/html") as typeof fetch, 0)).brand.favicon).toBe(at);
    const refused = async () => { throw new Error("offline"); };
    expect((await brandForPage(status(`${at}?2`), refused as typeof fetch, 0)).brand.favicon).toBe(`${at}?2`);
    expect(await brandForPage(status("data:image/png;base64,AAAA"), refused as typeof fetch)).toEqual(status("data:image/png;base64,AAAA"));
    expect(await brandForPage(status())).toEqual(status());
  });
});
