// The samples of the gallery (#6419): each one is a whole page the sandbox
// can run as it is (no network, no nested frame, scripts that parse), marked
// "Sample data", generated from one seed and under the size a version may
// have. A copy is that same document.
import { describe, expect, it } from "vitest";
import { pageCapabilitiesOf } from "../../shared/page-capabilities.ts";
import { PAGE_LIMITS } from "../../shared/published-pages.ts";
import { stateRulesOf } from "../../shared/page-state.ts";
import { neuterPageHtml } from "../../server/pages/published-pages-render.ts";
import { pageAppSample, pageAppSampleFacts, PAGE_APP_SAMPLES, sampleCopyTitle } from "./page-app-samples.ts";

const scripts = (html: string) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]!);

describe("the gallery's samples (#6419)", () => {
  it("each has a name for an id, its own title and a summary", () => {
    const ids = PAGE_APP_SAMPLES.map((sample) => sample.id);
    expect(new Set(ids).size).toBe(ids.length);
    // the five concepts of #6419, in the order the gallery shows them
    expect(ids).toEqual(["sample-service-desk", "sample-accounting", "sample-law-25", "sample-people", "sample-devices"]);
    for (const sample of PAGE_APP_SAMPLES) {
      // the preview address takes it (server/pages/page-sample-preview.ts)
      expect(sample.id).toMatch(/^sample-[a-z0-9-]{1,33}$/);
      expect(sample.title.length).toBeGreaterThan(3);
      expect(sample.summary.length).toBeGreaterThan(40);
      expect(pageAppSample(sample.id)).toBe(sample);
    }
    expect(pageAppSample("sample-nothing")).toBeUndefined();
  });

  it.each(PAGE_APP_SAMPLES.map((sample) => [sample.id, sample] as const))("%s is one page the sandbox runs as it is", (_id, sample) => {
    const html = sample.content;
    expect(sample.kind).toBe("html");
    expect(Buffer.byteLength(html)).toBeLessThanOrEqual(PAGE_LIMITS.contentBytes);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    // nothing the server would rewrite, nothing that reaches a network
    expect(neuterPageHtml(html)).toBe(html);
    expect(html).not.toMatch(/https?:\/\/|\/\/[a-z0-9-]+\.[a-z]{2,}|@import|url\(|\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB|document\.cookie/);
    // it reads no account and keeps nothing: no declaration to approve
    const facts = pageAppSampleFacts(sample);
    expect(facts.capabilities).toBeNull();
    expect(pageCapabilitiesOf(html)).toBeNull();
    expect(stateRulesOf(html)).toEqual({});
    expect(html).not.toContain("window.sagax");
    // the mark a reader sees, and one seed behind every row
    expect(html).toMatch(/class="sample-mark"[^>]*>Sample data</);
    expect(html).toMatch(/var SEED=\d+/);
    expect(html).not.toMatch(/Math\.random|Date\.now|new Date\(\)/);
    // light and dark from tokens, phone width, reduced motion, keyboard
    expect(html).toContain("light-dark(");
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(html).toContain("prefers-reduced-motion");
    expect(html).toMatch(/@media \(max-width:\d+px\)/);
    expect(html).toContain(":focus-visible");
    expect(html).toMatch(/K\.reduced\(\)/);
    // no em dash, no en dash (the standing rule, in a page a person will edit)
    expect(html).not.toMatch(/[–—]/);
    // its scripts parse: the kit, then the page's own
    const own = scripts(html);
    expect(own).toHaveLength(2);
    for (const source of own) expect(() => new Function(source)).not.toThrow();
  });

  it("a copy's title says it is one, and a second copy takes another name", () => {
    expect(sampleCopyTitle("Service desk", [])).toBe("Service desk (copy)");
    expect(sampleCopyTitle("Service desk", ["service desk (copy)"])).toBe("Service desk (copy 2)");
    expect(sampleCopyTitle("Service desk (copy)", ["Service desk (copy)", "Service desk (copy 2)"])).toBe("Service desk (copy 3)");
    // #10224: the suffix follows the person's language, and a copy of a copy
    // still numbers up whichever word the first copy used
    expect(sampleCopyTitle("Service desk", [], "copie")).toBe("Service desk (copie)");
    expect(sampleCopyTitle("Service desk (copie)", ["Service desk (copie)"], "copie")).toBe("Service desk (copie 2)");
    expect(sampleCopyTitle("Service desk (copie)", ["Service desk (copie 2)"], "copy")).toBe("Service desk (copy)");
  });
});
