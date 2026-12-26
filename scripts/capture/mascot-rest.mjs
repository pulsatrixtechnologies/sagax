// Run build, then cost or frames with the same output directory and label.
// node scripts/capture/mascot-rest.mjs build /tmp/sample main
import { build, preview } from "vite";
import { chromium } from "playwright";
import { loadavg } from "node:os";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const [action, dir, label] = process.argv.slice(2);
const outDir = resolve(dir, label);
const configFile = resolve("vite.gallery.config.ts");
const entry = "src/gallery/app-shell-sidebar.html";
const port = 56317;
const fixture = {
  name: "mascot-sample",
  enforce: "pre",
  transform(code, id) {
    if (!id.endsWith("app-shell-sidebar.tsx")) return;
    return code.replace("shapeCount ? shapeTeam :", `shapeCount ? shapeTeam.slice(0,10).map((bot,i) =>
        params.has("mixed") && i<8 ? {...bot,busy:true,activity:"waiting-on-you"} : bot) :`) + `
import {ShapeMascot as Sample} from "../components/ShapeMascot";
import {createRoot as sampleRoot} from "react-dom/client";
if(params.has("probe")){
 const el=document.createElement("div");
 el.style.cssText="position:fixed;inset:0;z-index:99999;background:white";
 document.body.append(el);
 sampleRoot(el).render(<>{[96,58].map(size=><Sample key={size} alive size={size} shape="circle" color="#ff0000" className="probe" />)}</>);
}`;
  }
};
if (action === "build") {
  await build({
    configFile,
    mode: "production",
    logLevel: "error",
    plugins: [fixture],
    build: {
      outDir,
      target: "esnext",
      rollupOptions: {
        input: resolve(entry)
      }
    }
  });
  process.exit(0);
}
const server = await preview({
  configFile,
  build: {
    outDir
  },
  preview: {
    host: "127.0.0.1",
    port,
    strictPort: true
  }
});
let browser;
try {
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    ignoreDefaultArgs: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"]
  });
  await run();
} finally {
  await browser?.close();
  await server.close();
}
async function open(query = "", layout = "sagax", skin = "daylight", reducedMotion = "no-preference") {
  const context = await browser.newContext({
    viewport: {
      width: 1440,
      height: 1050
    },
    reducedMotion,
    deviceScaleFactor: 2
  });
  const page = await context.newPage();
  await page.addInitScript(l => localStorage.setItem("sagax.interfaceLayout.v1", l), layout);
  if (action === "frames") {
    await page.clock.install({
      time: 0
    });
    await page.clock.pauseAt(1000);
  }
  await page.goto(`http://127.0.0.1:${port}/${entry}?lang=en&${action === "frames" ? "scene=idle&" : ""}shapes=10&calm=1&skin=${skin}&${query}`);
  if (action === "frames") {
    await page.clock.runFor(300);
    await page.waitForTimeout(500);
    await page.clock.runFor(200);
  } else {
    await page.waitForSelector("[data-shape-drawn]");
    await page.waitForTimeout(2000);
  }
  return page;
}
async function run() {
  if (action === "frames") return frames();
  for (const state of ["idle", "mixed", "reduced"]) {
    const page = await open("shape=circle" + (state === "mixed" ? "&mixed" : ""), "sagax", "daylight", state === "reduced" ? "reduce" : "no-preference");
    // With scene=idle the gallery opens a team-work panel with a running
    // coding spinner. Leave the panel closed for both cost samples.
    const states = await page.locator(".shape-mascot:visible").evaluateAll(nodes => nodes.map(node => node.dataset.agentState));
    console.log(state, states);
    if (states.length < 10 || states.filter(x => x === "waiting").length < (state === "mixed" ? 8 : 0)) {
      throw Error("Unexpected sidebar fixture");
    }
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
    let paints = 0;
    cdp.on("Tracing.dataCollected", ({
      value
    }) => {
      paints += value.filter(e => e.name === "Paint").length;
    });
    for (const hidden of [false, true]) {
      if (hidden) {
        await cdp.send("Emulation.setFocusEmulationEnabled", {
          enabled: false
        });
        const other = await page.context().newPage();
        await other.bringToFront();
        await page.waitForTimeout(500);
        if (!(await page.evaluate(() => document.hidden))) {
          console.log("simulated hidden", state);
          await page.evaluate(() => {
            Object.defineProperty(document, "hidden", {
              value: true
            });
            Object.defineProperty(document, "visibilityState", {
              value: "hidden"
            });
            document.dispatchEvent(new Event("visibilitychange"));
          });
        }
      }
      await page.waitForTimeout(1000);
      if ((await page.evaluate(() => document.hidden)) !== hidden) throw Error("visibility mismatch");
      for (let n = 0; n < 3;) {
        const load = loadavg()[0];
        await cdp.send("Tracing.start", {
          categories: "devtools.timeline",
          transferMode: "ReportEvents"
        });
        paints = 0;
        const a = await metrics();
        const start = Date.now();
        await page.waitForTimeout(10000);
        const b = await metrics();
        const duration = Date.now() - start;
        const done = new Promise(resolve => cdp.once("Tracing.tracingComplete", resolve));
        await cdp.send("Tracing.end");
        await done;
        if (duration > 10500) continue;
        const delta = k => Math.round((b[k] - a[k]) * (k.endsWith("Duration") ? 1000 : 1));
        const row = [state, hidden, ++n, load, duration, ...["ScriptDuration", "RecalcStyleCount", "RecalcStyleDuration", "LayoutCount", "LayoutDuration", "TaskDuration"].map(delta), paints];
        console.log(JSON.stringify(row));
        appendFileSync(resolve(dir, label + ".jsonl"), JSON.stringify(row) + "\n");
      }
    }
    await page.context().close();
  }
}
// Rasterize main's SVG and the new surface into a common CSS coordinate
// system. The probe uses a red circle and dark ink on a transparent surface.
async function sample(el) {
  const node = el.querySelector("[data-shape-live]");
  const canvas = document.createElement("canvas");
  const scale = 4,
    size = el.offsetWidth,
    n = canvas.width = canvas.height = size * scale;
  const ctx = canvas.getContext("2d");
  let image = node;
  if (node instanceof SVGElement) {
    image = new Image();
    const clone = node.cloneNode(true);
    clone.setAttribute("width", String(n));
    clone.setAttribute("height", String(n));
    image.src = "data:image/svg+xml," + encodeURIComponent(new XMLSerializer().serializeToString(clone));
    await image.decode();
  }
  const width = node.getBoundingClientRect().width * scale;
  ctx.drawImage(image, (n - width) / 2, (n - width) / 2, width, width);
  const data = ctx.getImageData(0, 0, n, n).data;
  let area = 0,
    sum = 0,
    eyes = 0,
    eyeX = 0;
  for (let i = 0; i < data.length; i += 4) {
    const x = (i / 4 % n + 0.5) / scale;
    const alpha = data[i + 3] / 255;
    area += alpha;
    sum += alpha * x;
    const weight = alpha * Math.max(0, (255 - data[i]) / 234);
    eyes += weight;
    eyeX += x * weight;
  }
  return [sum / area, eyeX / eyes - sum / area, eyes];
}
function travel(rows) {
  const span = k => Math.max(...rows.map(r => r[k])) - Math.min(...rows.map(r => r[k]));
  const threshold = Math.max(...rows.map(r => r[2])) * 0.55;
  const blinks = rows.flatMap((r, i) => r[2] < threshold && (!i || rows[i - 1][2] >= threshold) ? [500 + i * 50] : []);
  return [span(0), span(1), blinks];
}
async function frames() {
  const p = await open("probe");
  const rows = [[], []];
  for (let i = 0; i <= 200; i++) {
    for (const k of [0, 1]) rows[k].push(await p.locator(".probe").nth(k).evaluate(sample));
    if (i < 200) await p.clock.runFor(50);
  }
  console.log("travel", JSON.stringify(rows.map(travel)));
  writeFileSync(resolve(dir, label + "-travel.json"), JSON.stringify(rows));
  await p.context().close();
  await behavior();
  await materialBlinks();
  const output = resolve("docs/screenshots/cxfix-10817");
  mkdirSync(output, {
    recursive: true
  });
  for (const layout of ["sagax", "claude", "grok", "dots"]) for (const skin of ["daylight", "pulsatrix"]) {
    const page = await open("shape=circle", layout, skin);
    const target = page.locator(".shape-mascot:visible").first();
    const box = await target.boundingBox({
      timeout: 4000
    });
    const shots = [];
    await page.clock.runFor(2600);
    for (let i = 0; i < 12; i++) {
      shots.push((await page.screenshot({
        clip: box
      })).toString("base64"));
      await page.clock.runFor(100);
    }
    const strip = await page.evaluate(async shots => {
      const canvas = document.createElement("canvas");
      for (const [i, src] of shots.entries()) {
        const image = new Image();
        image.src = "data:image/png;base64," + src;
        await image.decode();
        if (!i) {
          canvas.width = image.width * 12;
          canvas.height = image.height;
        }
        canvas.getContext("2d").drawImage(image, i * image.width, 0);
      }
      return canvas.toDataURL().split(",")[1];
    }, shots);
    const name = label + "-" + layout + "-" + skin + ".png";
    console.log(name, box.width, new Set(shots).size);
    writeFileSync(resolve(output, name), Buffer.from(strip, "base64"));
    await page.context().close();
  }
}
async function behavior() {
  for (const query of ["motion=full", "motion=system", "material=fluffy"]) {
    const fluffy = query.includes("fluffy");
    const page = await open(query, "sagax", "daylight", fluffy ? "no-preference" : "reduce");
    const target = page.locator(".shape-mascot:visible").first();
    const canvas = await target.locator("canvas").elementHandles();
    const images = new Set();
    const box = await target.boundingBox();
    for (let i = 0; i < 30; i++) {
      if (fluffy && i % 5 === 0) await page.mouse.move(200 + i * 10, 100);
      await page.clock.runFor(100);
      images.add((await page.screenshot({
        clip: box
      })).toString("base64"));
    }
    console.log(query, images.size, "distinct", canvas.length, "canvas retained", await canvas[0]?.evaluate(el => el.isConnected));
    await page.context().close();
  }
  const page = await open("probe");
  await page.mouse.move(1200, 30);
  for (const ms of [400, 600, 1000]) {
    await page.clock.runFor(ms);
    console.log("pointer", ms, await page.locator(".probe").first().evaluate(sample));
  }
  await page.context().close();
}

// Count dark eye pixels in the central crop, away from the label and badge.
async function materialBlinks() {
  const p = await open("material=fluffy");
  const box = await p.locator(".shape-mascot:visible").first().boundingBox();
  const counts = [];
  for (let i = 0; i < 200; i++) {
    const src = (await p.screenshot({
      clip: box
    })).toString("base64");
    counts.push(await p.evaluate(async src => {
      const image = new Image();
      image.src = "data:image/png;base64," + src;
      await image.decode();
      const canvas = document.createElement("canvas");
      const n = canvas.width = canvas.height = image.width;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(n * .25, n * .27, n * .5, n * .39).data;
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4) if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 80) count++;
      return count;
    }, src));
    await p.clock.runFor(50);
  }
  const mid = counts.slice().sort((a, b) => a - b)[100];
  console.log(label, Math.min(...counts), mid, Math.max(...counts), counts.flatMap((n, i) => n < mid * .55 ? [i * 50 + 500] : []));
  await p.context().close();
}
