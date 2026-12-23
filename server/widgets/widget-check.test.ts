import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { userInfo } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import {
  checkWidgetForTurn,
  IMPERFECT_WIDGET_FENCE,
  resolveWidgetChrome,
  WidgetCheckAttempts,
  widgetCheckReport,
  widgetChromeNoSandbox,
  widgetHostPage,
  WidgetRenderer,
  widgetChromeCommand,
  type WidgetCheckResult,
} from "./widget-check.ts";

const FIXTURES = join(import.meta.dirname, "..", "testing", "widget-check-fixtures");
const fixture = (name: string) => readFileSync(join(FIXTURES, `${name}.html`), "utf8");

describe("widget check report", () => {
  const failed: WidgetCheckResult = {
    status: "failed",
    ms: 900,
    defects: [{ kind: "crushed", target: "label.checkbox \"Inclure\"", detail: "4 words on 13 lines", views: ["desktop light", "desktop dark", "phone light", "phone dark"] }],
  };

  it("asks for a fix and a new check while attempts remain", () => {
    const report = widgetCheckReport(failed, { attempt: 1, repeated: false, best: { attempt: 1, defects: 1 } });
    expect(report.isError).toBe(true);
    expect(report.text).toContain("attempt 1 of 3");
    expect(report.text).toContain("- crushed text [all views] label.checkbox");
    expect(report.text).toContain("call check_widget again");
  });

  it("after the last attempt, names the best version and the imperfect fence", () => {
    const report = widgetCheckReport(failed, { attempt: 3, repeated: false, best: { attempt: 2, defects: 1 } });
    expect(report.text).toContain("attempt 2, 1 defect(s)");
    expect(report.text).toContain(`\`\`\`${IMPERFECT_WIDGET_FENCE} fence`);
  });

  it("a pass says to show that exact HTML; no renderer is not an error", () => {
    expect(widgetCheckReport({ status: "passed", defects: [], ms: 800 }, { attempt: 2, repeated: false, best: null })).toMatchObject({ isError: false, text: expect.stringContaining("Show this exact HTML") });
    expect(widgetCheckReport({ status: "unavailable", defects: [], reason: "no headless browser on this server", ms: 0 }, { attempt: 0, repeated: false, best: null })).toMatchObject({ isError: false });
  });

  it("counts attempts per turn, a repeated HTML once, and keeps the best", () => {
    const attempts = new WidgetCheckAttempts();
    expect(attempts.record("t:1", "a", 4)).toMatchObject({ attempt: 1, repeated: false });
    expect(attempts.record("t:1", "b", 1)).toMatchObject({ attempt: 2, best: { attempt: 2, defects: 1 } });
    expect(attempts.record("t:1", "a", 4)).toMatchObject({ attempt: 2, repeated: true });
    expect(attempts.record("t:1", "c", 2)).toMatchObject({ attempt: 3, best: { attempt: 2, defects: 1 } });
    expect(attempts.record("t:2", "c", 2)).toMatchObject({ attempt: 1 });
  });
});

describe("widget check setup", () => {
  it("never picks the person's browser: explicit, the bots' Chrome, then nothing", () => {
    const exists = (path: string) => path === "/opt/chrome" || path === "/x/chrome";
    expect(resolveWidgetChrome({ SAGAX_WIDGET_CHECK_CHROME: "off", AGENT_BROWSER_EXECUTABLE_PATH: "/opt/chrome" }, exists)).toBeNull();
    expect(resolveWidgetChrome({ SAGAX_WIDGET_CHECK_CHROME: "/x/chrome" }, exists)).toBe("/x/chrome");
    expect(resolveWidgetChrome({ AGENT_BROWSER_EXECUTABLE_PATH: "/opt/chrome", PLAYWRIGHT_BROWSERS_PATH: "/nowhere" }, exists)).toBe("/opt/chrome");
    expect(resolveWidgetChrome({ PLAYWRIGHT_BROWSERS_PATH: "/nowhere" }, exists)).toBeNull();
  });

  it("starts a .cjs stand-in with node on Windows, and leaves a real browser path alone", () => {
    // The capture-order stand-in was a POSIX shell script named chrome.
    // Windows spawn of that file is ENOENT, captureDocument returned null,
    // and the JPEG marker assertion never ran (two red runs on main).
    const script = "C:\\stand-in\\fake-cdp-chrome.cjs";
    const launched = widgetChromeCommand(script, ["--headless", "--remote-debugging-pipe", "about:blank"], "win32", "C:\\node\\node.exe");
    expect(launched.command).toBe("C:\\node\\node.exe");
    expect(launched.args).toEqual([script, "--headless", "--remote-debugging-pipe", "about:blank"]);
    expect(widgetChromeCommand("/opt/chrome", ["--headless"], "linux", "/usr/bin/node")).toEqual({ command: "/opt/chrome", args: ["--headless"] });
    expect(widgetChromeCommand("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", ["--headless"], "win32", "C:\\node\\node.exe").command).toBe("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe");
  });

  it("drops Chrome's own sandbox only where it cannot start: a container or root on Linux", () => {
    // prod 2026-11-02: the server container (uid 1001, cap_drop ALL,
    // no-new-privileges) aborted Chrome with "No usable sandbox!"
    const docker = (path: string) => path === "/.dockerenv";
    const none = () => false;
    expect(widgetChromeNoSandbox({ platform: "linux", uid: 1001, env: {}, exists: docker })).toBe(true);
    expect(widgetChromeNoSandbox({ platform: "linux", uid: 1001, env: { KUBERNETES_SERVICE_HOST: "10.0.0.1" }, exists: none })).toBe(true);
    expect(widgetChromeNoSandbox({ platform: "linux", uid: 0, env: {}, exists: none })).toBe(true);
    // a desktop or a VPS host keeps the sandbox
    expect(widgetChromeNoSandbox({ platform: "linux", uid: 1000, env: {}, exists: none })).toBe(false);
    expect(widgetChromeNoSandbox({ platform: "darwin", uid: 501, env: {}, exists: docker })).toBe(false);
    // the switch wins both ways
    expect(widgetChromeNoSandbox({ platform: "linux", uid: 1001, env: { SAGAX_WIDGET_CHECK_SANDBOX: "on" }, exists: docker })).toBe(false);
    expect(widgetChromeNoSandbox({ platform: "linux", uid: 1000, env: { SAGAX_WIDGET_CHECK_SANDBOX: "off" }, exists: none })).toBe(true);
  });

  it("draws the widget in the chat's sandboxed frame with its document", () => {
    const page = widgetHostPage("<p>Hi</p>", "dark", "");
    expect(page).toContain('sandbox="allow-scripts"');
    expect(page).toContain("background:#161616");
    expect(page).toContain("Content-Security-Policy");
    expect(page).not.toMatch(/srcdoc=[^;]*<\/script>/);
  });

  it("starts nothing while memory is short", async () => {
    let spawned = 0;
    const renderer = new WidgetRenderer({ chromePath: "/bin/false", memoryOk: () => false, onSpawn: () => { spawned += 1; } });
    const result = await renderer.check("<p>x</p>");
    expect(result.status).toBe("unavailable");
    expect(result.reason).toContain("memory");
    expect(spawned).toBe(0);
  });

  it("refuses empty or oversized HTML before rendering", async () => {
    const renderer = new WidgetRenderer({ chromePath: null });
    const attempts = new WidgetCheckAttempts();
    expect((await checkWidgetForTurn(renderer, attempts, "t:1", { html: "" })).status).toBe(400);
    expect((await checkWidgetForTurn(renderer, attempts, "t:1", { html: "x".repeat(200_001) })).status).toBe(400);
    expect((await checkWidgetForTurn(renderer, attempts, "t:1", { html: "<p>x</p>" })).body.text).toContain("unavailable");
  });
});

// The real renderer: a headless Chrome (the bots' Chrome on a server, a
// Playwright headless shell here). Skipped where none is installed.
// (server/testing/setup.ts moves HOME, so look in the real one)
const chrome = resolveWidgetChrome({
  ...process.env,
  PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH
    || join(userInfo().homedir, ...(process.platform === "darwin" ? ["Library", "Caches"] : [".cache"]), "ms-playwright"),
});
describe.skipIf(!chrome)("widget check in a headless Chrome", () => {
  const renderer = new WidgetRenderer({ chromePath: chrome });
  afterAll(() => renderer.close());

  const kinds = async (name: string) => {
    const result = await renderer.check(fixture(name));
    return { result, kinds: new Set(result.defects.map((defect) => defect.kind)) };
  };

  it("passes healthy widgets with no false positive", async () => {
    for (const name of ["healthy-form", "healthy-calculator"]) {
      const { result } = await kinds(name);
      expect(result.defects, name).toEqual([]);
      expect(result.status).toBe("passed");
      expect(result.screenshot).toBeUndefined();
    }
  }, 60_000);

  it("catches the checkbox labels of before #809: crushed text and overlap", async () => {
    const { result, kinds: found } = await kinds("broken-checkbox-809");
    expect(result.status).toBe("failed");
    expect(found).toContain("crushed");
    expect(found).toContain("overlap");
    expect(result.defects.find((defect) => defect.kind === "crushed")?.target).toContain("label.checkbox");
    expect(result.screenshot?.length).toBeGreaterThan(100);
  }, 60_000);

  it("catches overflow, overlap, a script error, low contrast and small targets", async () => {
    expect((await kinds("broken-overflow")).kinds).toContain("clipped");
    expect((await kinds("broken-overlap")).kinds).toContain("overlap");
    const script = await kinds("broken-js");
    expect(script.kinds).toEqual(new Set(["script"]));
    expect(script.result.defects[0]!.detail).toContain("addEventListener");
    expect((await kinds("broken-contrast")).kinds).toContain("contrast");
    expect((await kinds("broken-targets")).kinds).toContain("target");
  }, 90_000);

  it("catches a document wider than the frame", async () => {
    const result = await renderer.check('<div style="width:900px">Large tableau sans retour</div>');
    expect(result.defects.map((defect) => defect.kind)).toContain("hscroll");
    expect(result.defects.find((defect) => defect.kind === "hscroll")?.views).toEqual(["desktop light", "desktop dark", "phone light", "phone dark"]);
  }, 60_000);

  it("names a box that scrolls sideways once, not every item hidden in it", async () => {
    const result = await renderer.check('<div class="card"><div style="display:flex;gap:8px;overflow-x:auto">' + Array.from({ length: 8 }, (_, n) => `<label style="white-space:nowrap;flex-shrink:0"><input type="checkbox"> Option de rapport numéro ${n}</label>`).join("") + "</div></div>");
    expect(result.defects.map((defect) => defect.kind)).toEqual(["hscroll"]);
  }, 60_000);

  it("stops after three failed checks in a turn", async () => {
    const attempts = new WidgetCheckAttempts();
    const broken = fixture("broken-overlap");
    let last = "";
    for (let n = 0; n < 3; n += 1) {
      last = (await checkWidgetForTurn(renderer, attempts, "thread:7", { html: `${broken}<!-- ${n} -->` })).body.text ?? "";
    }
    expect(last).toContain("attempt 3 of 3");
    expect(last).toContain("widget-imperfect");
  }, 90_000);

  it("never reaches the network, loopback included, even when the widget leaves its frame", async () => {
    let hits = 0;
    const server = createServer((_req, res) => { hits += 1; res.end("secret page"); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const result = await renderer.check(`<p>x</p><img src="http://127.0.0.1:${port}/img"><script>setTimeout(function(){location.href="http://127.0.0.1:${port}/admin"},0)</script>`);
      expect(hits).toBe(0);
      expect(JSON.stringify(result)).not.toContain("secret page");
      expect(result.status).toBe("failed");
    } finally {
      server.close();
    }
  }, 60_000);

  it("leaves a widget no way to open a connection its policy does not see, and its own scripts whole", async () => {
    // each line makes, a way the web allows, a <link> (preconnect, dns-prefetch) or a frame; WebRTC is gone
    const result = await renderer.check(`<p id="p">Hi</p><LINK/rel="preconnect" href="https://pictures.example.test/"><script>(function(){
      var H="http://www.w3.org/1999/xhtml",L="<li"+"nk rel=preconnect href=https://pictures.example.test/>",bad=[],p=document.getElementById("p");
      function look(name,make){var node;try{node=make()}catch(e){return}var all=node?[node].concat(node.querySelectorAll?[].slice.call(node.querySelectorAll("*")):[]):[];if(all.some(function(n){return n instanceof HTMLLinkElement||n instanceof HTMLIFrameElement}))bad.push(name)}
      look("source",function(){return document.documentElement});
      look("createElement",function(){return document.createElement("LINK")});
      look("createElement iframe",function(){return document.createElement("iframe")});
      look("createElementNS",function(){return document.createElementNS(H,"h:link")});
      look("createDocument",function(){return document.implementation.createDocument(H,"link",null).documentElement});
      look("innerHTML",function(){var d=document.createElement("div");d.innerHTML=L;return d});
      look("fragment",function(){return document.createRange().createContextualFragment(L)});
      look("parser",function(){return new DOMParser().parseFromString("<a xmlns='"+H+"'><li"+"nk/></a>","application/xhtml+xml").documentElement});
      look("entity",function(){return new DOMParser().parseFromString('<!DOCTYPE a [<!ENTITY l "&#60;li'+'nk xmlns=\\''+H+'\\'/>">]><a>&l;</a>',"application/xhtml+xml").documentElement});
      look("policy",function(){var d=document.createElement("div");d.innerHTML=trustedTypes.createPolicy("mine",{createHTML:function(s){return s}}).createHTML(L);return d});
      look("custom element",function(){var C=class extends HTMLLinkElement{};customElements.define("x-l",C,{extends:"link"});return new C});
      RegExp.prototype.exec=function(){return null};String.prototype.replace=function(){return ""+this};
      look("tampered",function(){var d=document.createElement("div");d.innerHTML=L;return d});
      if(typeof RTCPeerConnection!=="undefined"||typeof webkitRTCPeerConnection!=="undefined")bad.push("WebRTC");
      p.innerHTML="<b>Hello</b>";if(p.firstChild.localName!=="b")bad.push("its own markup");
      if(bad.length)throw new Error("open: "+bad.join(", "));
    })()</script>`);
    expect(result.defects).toEqual([]);
    expect(result.status).toBe("passed");
  }, 60_000);

  it("does not call text without spaces crushed", async () => {
    const result = await renderer.check('<div class="card"><p>这是一个健康的段落，用于测试中文文本在正常宽度的容器中换行时不会被误报为文字被压扁的问题，因为中文没有空格。这是一个健康的段落，用于测试中文文本。</p></div>');
    expect(result.defects).toEqual([]);
  }, 60_000);

  it("refuses a fourth check in the turn without drawing", async () => {
    const attempts = new WidgetCheckAttempts();
    for (let n = 0; n < 3; n += 1) attempts.record("thread:9", `v${n}`, 2);
    const refused = await checkWidgetForTurn(new WidgetRenderer({ chromePath: "/nonexistent" }), attempts, "thread:9", { html: "<p>v4</p>" });
    expect(refused.body.text).toContain("No check left");
  });

  it("gives up on a widget that never finishes drawing, and recovers", async () => {
    const slow = new WidgetRenderer({ chromePath: chrome, deadlineMs: 3_000 });
    try {
      const stuck = await slow.check("<p>x</p><script>while(true){}</script>");
      expect(stuck.status).toBe("unavailable");
      expect((await slow.check(fixture("healthy-form"))).status).toBe("passed");
    } finally {
      await slow.close();
    }
  }, 60_000);

  it("is quick once warm", async () => {
    await renderer.check(fixture("healthy-form"));
    const result = await renderer.check(fixture("healthy-calculator"));
    expect(result.ms).toBeLessThan(4_000);
  }, 60_000);
});
