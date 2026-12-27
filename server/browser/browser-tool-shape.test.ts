import { describe, expect, it } from "vitest";
import { BUILT_IN_BROWSER_SYSTEM_PROMPT } from "./browser-engine.ts";
import { aroundBrowserRefusal, DEFAULT_BROWSER_RESULT_BUDGET, describePageChange, FLOWS_UNAVAILABLE, HARNESS_OWNED_BROWSER_PARAMS, NAMED_ADDRESS_REFUSAL, parsePageState, READ_OPEN_PAGE_ONLY, readsAroundBrowser, scrubBrowserResult, shapeBrowserToolResult, slimBrowserToolList, stripHarnessOwnedArguments, withoutLifecycle } from "./browser-tool-shape.ts";

const snapshotTool = {
  name: "agent_browser_snapshot",
  description: "Return an accessibility-tree snapshot with stable element refs.",
  inputSchema: {
    type: "object", additionalProperties: false,
    properties: {
      interactive: { type: "boolean", default: true }, compact: { type: "boolean", default: false }, depth: { type: "integer" }, selector: { type: "string" },
      session: { type: "string" }, namespace: { type: "string" }, extraArgs: { type: "array" }, caCert: { type: "string" }, clearCaCert: { type: "boolean" },
      allowedDomains: { type: "array" }, headed: { type: "boolean" }, idleTimeout: { type: "string" }, timeoutMs: { type: "integer" }, restore: { type: "boolean" },
      restoreCheckFn: { type: "string" }, restoreCheckText: { type: "string" }, restoreCheckUrl: { type: "string" }, restoreSave: { type: "string" },
    },
    required: ["session", "interactive"],
  },
};

describe("browser tool shaping", () => {
  it("removes every harness-owned parameter from advertised schemas and keeps the tool's own", () => {
    const slim = slimBrowserToolList({ tools: [snapshotTool, { name: "agent_browser_close" }], nextCursor: "x" }) as { tools: Array<typeof snapshotTool>; nextCursor: string };
    expect(slim.nextCursor).toBe("x");
    expect(Object.keys(slim.tools[0].inputSchema.properties).sort()).toEqual(["compact", "depth", "interactive", "selector"]);
    expect(slim.tools[0].inputSchema.required).toEqual(["interactive"]);
    expect(slim.tools[0].inputSchema.additionalProperties).toBe(false);
    expect(slim.tools[1]).toEqual({ name: "agent_browser_close" });
    // the fixture covers the whole set, so a new owned parameter cannot slip past this test
    for (const name of HARNESS_OWNED_BROWSER_PARAMS) expect(snapshotTool.inputSchema.properties).toHaveProperty(name);
    expect(snapshotTool.inputSchema.properties).toHaveProperty("session"); // input untouched
  });

  it("offers agent_browser_read only for the open page, which went through the egress gate, never an address it would fetch itself", () => {
    const read = { name: "agent_browser_read", inputSchema: { type: "object", properties: { url: { type: "string" }, filter: { type: "string" }, session: { type: "string" } }, required: ["url"] } };
    const open = { name: "agent_browser_open", inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } };
    const [slimRead, slimOpen] = (slimBrowserToolList({ tools: [read, open] }) as { tools: Array<typeof read> }).tools;
    expect(Object.keys(slimRead!.inputSchema.properties)).toEqual(["filter"]);
    expect(slimRead!.inputSchema.required).toEqual([]);
    expect(Object.keys(slimOpen!.inputSchema.properties)).toEqual(["url"]);
    // agent-browser's own description offers the hidden url; the bot reads the open page's instead
    expect((slimRead as { description?: string }).description).toBe("Read the page open in this browser as agent-readable text. To read another address, open it with agent_browser_open first.");
    expect(slimOpen).not.toHaveProperty("description");
    expect(readsAroundBrowser({ name: "agent_browser_read", arguments: { url: "http://127.0.0.1:8799/api/config" } })).toBe(true);
    expect(readsAroundBrowser({ name: "agent_browser_read", arguments: { url: "" } })).toBe(true);
    expect(readsAroundBrowser({ name: "agent_browser_read", arguments: { filter: "main" } })).toBe(false);
    expect(readsAroundBrowser({ name: "agent_browser_read" })).toBe(false);
    expect(readsAroundBrowser({ name: "agent_browser_open", arguments: { url: "https://example.com" } })).toBe(false);
  });

  it("never offers saved flows, and refuses a call that would leave the browser", () => {
    expect(aroundBrowserRefusal({ name: "agent_browser_read", arguments: { url: "https://example.com" } })).toBe(READ_OPEN_PAGE_ONLY);
    for (const name of ["agent_browser_flow_run", "agent_browser_flow_save", "agent_browser_flow_list", "agent_browser_flow_steps"]) {
      expect(aroundBrowserRefusal({ name, arguments: {} })).toBe(FLOWS_UNAVAILABLE);
    }
    expect(aroundBrowserRefusal({ name: "agent_browser_open", arguments: { url: "https://example.com" } })).toBeNull();
    const listed = slimBrowserToolList({ tools: ["agent_browser_open", "agent_browser_flow_run", "agent_browser_flow_save", "agent_browser_click"].map((name) => ({ name, inputSchema: { type: "object", properties: {} } })) }) as { tools: Array<{ name: string }> };
    expect(listed.tools.map((tool) => tool.name)).toEqual(["agent_browser_open", "agent_browser_click"]);
  });

  it("reads an address as the browser does when it looks for a user name in it", () => {
    const refusal = (url: string) => aroundBrowserRefusal({ name: "agent_browser_open", arguments: { url } });
    for (const url of ["https://a:b@example.com", "HTTPS://a@example.com", "https:a@example.com", "https:\\\\a@example.com", "https:///a@example.com", " \thttps://a@example.com", "ht\ntps://a@example.com", "a:b@example.com", "a@example.com/x", "view-source:https://a@example.com", "https://known.example%2F@example.com"]) {
      expect(refusal(url), url).toBe(NAMED_ADDRESS_REFUSAL);
    }
    for (const url of ["https://example.com", "example.com", "example.com:8080/a", "https://example.com/@ada", "https://example.com?to=a@example.com", "https://example.com#a@b", "about:blank", "data:text/plain,a@b"]) {
      expect(refusal(url), url).toBeNull();
    }
  });

  it("drops harness-owned arguments from a call and leaves ordinary calls identical", () => {
    const ordinary = { name: "agent_browser_click", arguments: { ref: "@e3" } };
    expect(stripHarnessOwnedArguments(ordinary)).toBe(ordinary);
    expect(stripHarnessOwnedArguments({ name: "agent_browser_open", arguments: { url: "https://example.com", session: "other-bot", extraArgs: ["--remote-debugging-port=9222"], caCert: "/tmp/x.pem" } }))
      .toEqual({ name: "agent_browser_open", arguments: { url: "https://example.com" } });
    // headed is harness-owned too: a call must not pin the daemon to a launch
    // mode the host cannot satisfy (#1383)
    expect(stripHarnessOwnedArguments({ name: "agent_browser_open", arguments: { url: "https://example.com", headed: true } }))
      .toEqual({ name: "agent_browser_open", arguments: { url: "https://example.com" } });
    expect(stripHarnessOwnedArguments({ name: "agent_browser_close" })).toEqual({ name: "agent_browser_close" });
  });

  it("keeps text, drops the structured duplicate, and leaves images and small results alone", () => {
    const small = { content: [{ type: "text", text: "- button \"Buy\" [ref=e1]" }, { type: "image", data: "AAAA", mimeType: "image/png" }], structuredContent: { refs: { e1: {} } }, isError: false };
    const shaped = shapeBrowserToolResult(small) as Record<string, unknown>;
    expect(shaped).not.toHaveProperty("structuredContent");
    expect(shaped.content).toEqual(small.content);
    expect(shaped.isError).toBe(false);
    // an image-only result has no text form to fall back to, so its structured payload stays
    const imageOnly = { content: [{ type: "image", data: "AAAA", mimeType: "image/png" }], structuredContent: { ok: true } };
    expect(shapeBrowserToolResult(imageOnly)).toEqual(imageOnly);
    expect(shapeBrowserToolResult({ error: "x" })).toEqual({ error: "x" });
  });

  it("tells the bot how to install a missing Chrome library on Linux", () => {
    const shaped = shapeBrowserToolResult({
      isError: true,
      content: [{ type: "text", text: "Chrome exited early (exit code: 127)\nerror while loading shared libraries: libnss3.so: cannot open shared object file" }],
    }) as { content: Array<{ text: string }> };
    expect(shaped.content.map((part) => part.text).join("\n")).toContain('sudo env "PATH=$PATH" sagax browser install --with-deps');
  });

  it("cuts oversized text to the budget and says how to narrow the next call", () => {
    const text = "line of accessibility tree\n".repeat(4_000);
    const shaped = shapeBrowserToolResult({ content: [{ type: "text", text }], structuredContent: {} }, { toolName: "agent_browser_snapshot" }) as { content: Array<{ text: string }> };
    expect(shaped.content[0].text.length).toBeLessThan(DEFAULT_BROWSER_RESULT_BUDGET + 600);
    expect(shaped.content[0].text).toContain("TRUNCATED by Sagax");
    expect(shaped.content[0].text).toContain("agent_browser_get_text");
    const custom = shapeBrowserToolResult({ content: [{ type: "text", text }] }, { budget: 1_000 }) as { content: Array<{ text: string }> };
    expect(custom.content[0].text.length).toBeLessThan(1_600);
  });

  it("names only tools the pinned engine advertises", () => {
    // `agent-browser mcp --tools core` on the pinned 0.37.0, plus the
    // harness's own restart tool. A name the engine does not list costs the
    // bot a failed call, so guidance must never point at one.
    const advertised = new Set([
      "agent_browser_tools_profiles", "agent_browser_open", "agent_browser_read", "agent_browser_snapshot", "agent_browser_click",
      "agent_browser_fill", "agent_browser_type", "agent_browser_press", "agent_browser_check", "agent_browser_uncheck",
      "agent_browser_select", "agent_browser_scroll", "agent_browser_wait_ms", "agent_browser_wait_for_selector",
      "agent_browser_wait_for_text", "agent_browser_wait_for_load", "agent_browser_screenshot", "agent_browser_get_text",
      "agent_browser_get_url", "agent_browser_get_title", "agent_browser_eval", "agent_browser_close", "agent_browser_back",
      "agent_browser_forward", "agent_browser_reload", "agent_browser_tab_new", "agent_browser_tab_list", "agent_browser_tab_switch",
      "agent_browser_tab_close",
    ]);
    const hint = (shapeBrowserToolResult({ content: [{ type: "text", text: "x\n".repeat(40_000) }] }, { toolName: "agent_browser_snapshot" }) as { content: Array<{ text: string }> }).content[0].text;
    for (const text of [BUILT_IN_BROWSER_SYSTEM_PROMPT, hint]) {
      const names = text.match(/agent_browser_[a-z_]+/g) ?? [];
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) {
        // "agent_browser_tab_*" names a family by its prefix.
        const known = name.endsWith("_") ? [...advertised].some((tool) => tool.startsWith(name)) : advertised.has(name);
        expect(known, name).toBe(true);
      }
    }
  });

  it("tells the bot that opening a page already returns its refs", () => {
    expect(BUILT_IN_BROWSER_SYSTEM_PROMPT).toContain("agent_browser_open already returns the loaded page's snapshot with current refs");
    expect(BUILT_IN_BROWSER_SYSTEM_PROMPT).not.toContain("Take a fresh snapshot after navigation");
  });

  it("drops the engine's lifecycle block and keeps a relaunch", () => {
    const action = (relaunchedBrowser: boolean) => JSON.stringify({
      data: { filled: "@e4", lifecycle: { launched: false, relaunchedBrowser, reused: true, launchHash: 5915462868 } },
      error: null, success: true,
    }, null, 2);
    expect(JSON.parse(withoutLifecycle(action(false)))).toEqual({ data: { filled: "@e4" }, error: null, success: true });
    expect(JSON.parse(withoutLifecycle(action(true))).data).toEqual({ filled: "@e4", browserRelaunched: true });
    expect(withoutLifecycle(action(false)).length).toBeLessThan(80);
    // Snapshots, page text and errors are not action results.
    for (const text of ["- button \"Say hello\" [ref=e5]", "Element not found", "{\"data\":{\"title\":\"x\"}}"]) expect(withoutLifecycle(text)).toBe(text);
    const shaped = shapeBrowserToolResult({ content: [{ type: "text", text: action(false) }] }) as { content: Array<{ text: string }> };
    expect(shaped.content[0].text).not.toContain("lifecycle");
  });

  it("reads the page state eval returns as a JSON string", () => {
    const state = { url: "https://example.test/", title: "Example", text: "Ready" };
    expect(parsePageState({ content: [{ type: "text", text: JSON.stringify(JSON.stringify(state)) }] })).toEqual(state);
    expect(parsePageState({ content: [{ type: "text", text: JSON.stringify(state) }] })).toEqual(state);
    expect(parsePageState({ isError: true, content: [{ type: "text", text: JSON.stringify(JSON.stringify(state)) }] })).toBeNull();
    expect(parsePageState({ content: [{ type: "text", text: "\"not a page\"" }] })).toBeNull();
  });

  it("describes a page change by its visible text, or by where the page went", () => {
    const page = (text: string, url = "https://shop.test/order", title = "Order") => ({ url, title, text });
    expect(describePageChange(page("Order\nNot submitted"), page("Order\nOrder placed. Confirmation number: C-9719")))
      .toBe('Text that appeared on the page: "Order placed. Confirmation number: C-9719". Text that disappeared: "Not submitted".');
    expect(describePageChange(page("Order\nReady"), page("Order\nReady"))).toBe("The visible text of the page did not change.");
    // A repeated line counts once per occurrence.
    expect(describePageChange(page("Item"), page("Item\nItem"))).toBe('Text that appeared on the page: "Item".');
    expect(describePageChange(page("Search"), page("Ada Lovelace was born in 1815.", "https://en.wikipedia.org/wiki/Ada_Lovelace", "Ada Lovelace - Wikipedia")))
      .toBe('The page is now https://en.wikipedia.org/wiki/Ada_Lovelace ("Ada Lovelace - Wikipedia"). Refs from earlier snapshots do not apply to it; take a snapshot before acting on refs.');
    const many = Array.from({ length: 50 }, (_, index) => `Row ${index}`).join("\n");
    const summary = describePageChange(page(""), page(many));
    expect(summary).toContain('"Row 19"');
    expect(summary).not.toContain('"Row 20"');
    expect(summary).toContain("and 30 more lines");
  });
});

describe("held secrets in browser results", () => {
  const secret = "fake-pw-4242";
  const scrub = (text: string) => text.split(secret).join("••••••");

  it("are replaced in every string a result carries, structured copies and errors included", () => {
    const result = {
      isError: true,
      content: [
        { type: "text", text: `- textbox "Password" [ref=e3]: ${secret}` },
        { type: "text", text: JSON.stringify({ success: true, data: { result: secret } }) },
        { type: "resource", resource: { uri: `https://example.com/?p=${secret}`, text: `console: logged ${secret}` } },
      ],
      structuredContent: { requests: [{ url: `https://example.com/login?password=${secret}`, body: `password=${secret}` }] },
    };
    const scrubbed = scrubBrowserResult(result, scrub);
    expect(JSON.stringify(scrubbed)).not.toContain(secret);
    expect((scrubbed as typeof result).content[0]!.text).toBe('- textbox "Password" [ref=e3]: ••••••');
    expect((scrubbed as typeof result).isError).toBe(true);
  });

  it("leave images and binary data as they are: a screenshot cannot be scrubbed", () => {
    const image = { type: "image", data: `iVBORw0KGgo${secret}`, mimeType: "image/png" };
    const blob = { type: "resource", resource: { uri: "file:///x", blob: secret } };
    expect(scrubBrowserResult({ content: [image, blob] }, scrub)).toEqual({ content: [image, blob] });
  });
});
