// Scene builder: a scenario drives the real app (dark and light pages side by
// side on the same demo fixture), each real state is measured (snap.js) and
// screenshotted, and the states become one animated SVG: what never changes
// is written once, what changes is grouped by the states it belongs to and
// shown by CSS keyframes. A pointer (the arrow of the repo's own clips) shows
// where each click lands.
import { writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { appContext, openApp, snapState, Writer, hex, OUT, VIEW, sleep, stillSvg, shootSvg, compare, WT } from "./lib.mjs";

const PY = "pyftsubset";
const FONT = { sans: join(WT, "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"), mono: join(WT, "node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2") };
const n = (v) => String(Math.round(v * 10) / 10);
const pct = (t, T) => `${Math.round((t / T) * 100000) / 1000}%`;

/** Geist cut down to the glyphs a scene writes (OFL font, third_party/geist), as an inline @font-face. */
function fontCss(writer, tmp) {
  let css = "";
  for (const [fam, name] of [["sans", "G"], ["mono", "GM"]]) {
    const chars = [...writer.chars[fam]].filter((c) => c.codePointAt(0) < 0x250 || "…·’‘“”–—•⌘→←↑↓✓".includes(c));
    if (!chars.length) continue;
    const out = join(tmp, `${name}.woff2`);
    const weights = [...new Set([...writer.textClasses.values()].filter((c) => c.p.fam === fam).map((c) => c.p.fw))];
    const lo = Math.min(...weights), hi = Math.max(...weights);
    const res = spawnSync(PY, [FONT[fam], `--text=${chars.join("")} `, "--flavor=woff2", `--output-file=${out}`, "--layout-features=kern,liga,calt", "--no-hinting", "--desubroutinize"], { encoding: "utf8" });
    if (res.status !== 0) { console.error("pyftsubset", res.stderr); continue; }
    let file = out;
    // keep only the weights used (a narrower variable range is lighter)
    const lim = join(tmp, `${name}-lim.woff2`);
    const r2 = spawnSync(PY.replace("pyftsubset", "fonttools"), ["varLib.instancer", out, lo === hi ? `wght=${lo}` : `wght=${lo}:${hi}`, "-o", lim], { encoding: "utf8" });
    if (r2.status === 0 && existsSync(lim)) { const r3 = spawnSync(PY, [lim, "--glyphs=*", "--flavor=woff2", `--output-file=${lim}`, "--layout-features=kern,liga,calt", "--no-hinting"], { encoding: "utf8" }); if (r3.status === 0) file = lim; }
    const b64 = readFileSync(file).toString("base64");
    css += `@font-face{font-family:${name};font-weight:${lo === hi ? lo : `${lo} ${hi}`};src:url(data:font/woff2;base64,${b64})format("woff2")}`;
  }
  return css;
}

/** States -> one animated SVG. */
export function animate(states, { still = states.length - 1, loopPad = 0, embedFont = true, tmp } = {}) {
  const W = states[0].data.W, H = states[0].data.H;
  const writer = new Writer();
  for (const s of states) writer.addData(s.data);
  // every state as an ordered list of element strings
  const lists = states.map((s) => { const seen = new Set(); const out = []; for (const p of s.data.prims) { const el = writer.el(p); if (!el || seen.has(el)) continue; seen.add(el); out.push(el); } return out; });
  // one merged order that keeps each state's own paint order
  let merged = lists[0].map((el) => ({ el, in: new Set([0]) }));
  for (let i = 1; i < lists.length; i++) {
    let at = 0;
    for (const el of lists[i]) {
      let found = -1;
      for (let k = at; k < merged.length; k++) if (merged[k].el === el) { found = k; break; }
      if (found >= 0) { merged[found].in.add(i); at = found + 1; }
      else { merged.splice(at, 0, { el, in: new Set([i]) }); at++; }
    }
  }
  // timeline
  const starts = []; let T = 0;
  for (const s of states) { starts.push(T); T += s.dur; }
  T += loopPad;
  const maskOf = (set) => states.map((_, i) => (set.has(i) ? "1" : "0")).join("");
  const masks = new Map();
  const all = "1".repeat(states.length);
  let body = "", open = null;
  for (const item of merged) {
    const m = maskOf(item.in);
    if (m !== open) { if (open && open !== all) body += "</g>"; if (m !== all) { if (!masks.has(m)) masks.set(m, "m" + masks.size.toString(36)); body += `<g class="${masks.get(m)}">`; } open = m; }
    body += item.el;
  }
  if (open && open !== all) body += "</g>";
  let css = "";
  for (const [m, name] of masks) {
    const v = [...m].map((c) => c === "1");
    const pts = [];
    const N = v.length;
    for (let i = 0; i < N; i++) {
      const prev = v[(i - 1 + N) % N];
      if (prev === v[i]) continue;
      const t = starts[i], f = Math.max(T * 0.0004, Math.min(states[i].fade ?? 160, states[i].dur * 0.5));
      if (v[i]) { pts.push([t, 0], [t + f, 1]); }
      else { pts.push([t, 1], [t + f, 1], [t + f + T * 0.0004, 0]); }
    }
    pts.sort((a, b) => a[0] - b[0]);
    const t0 = v[N - 1] !== v[0];
    const frames = [`0%{opacity:${t0 ? (v[0] ? 0 : 1) : v[0] ? 1 : 0}}`];
    for (const [t, o] of pts) if (t > 0) frames.push(`${pct(t, T)}{opacity:${o}}`);
    frames.push(`100%{opacity:${v[N - 1] ? 1 : 0}}`);
    css += `@keyframes ${name}{${frames.join("")}}.${name}{opacity:${v[still] ? 1 : 0};animation:${name} ${T}ms linear infinite}`;
  }
  // the pointer
  let pointer = "";
  const withPtr = states.some((s) => s.ptr);
  if (withPtr) {
    let last = [...states].reverse().find((s) => s.ptr)?.ptr;
    const frames = [], clicks = [];
    let pos = last;
    frames.push([0, pos]);
    states.forEach((s, i) => {
      if (!s.ptr) return;
      const end = starts[i] + s.dur;
      const arrive = end - (s.click === false ? 0 : 220);
      const leave = Math.max(starts[i] + 60, arrive - (s.glide ?? 620));
      frames.push([leave, pos], [arrive, s.ptr]);
      if (s.click !== false) clicks.push(end - 110);
      pos = s.ptr;
    });
    frames.push([T, pos]);
    css += `@keyframes ptr{${frames.map(([t, p]) => `${pct(t, T)}{transform:translate(${n(p[0])}px,${n(p[1])}px)}`).join("")}}#ptr{transform:translate(${n(states[still].ptrStill?.[0] ?? -99)}px,${n(states[still].ptrStill?.[1] ?? -99)}px);animation:ptr ${T}ms cubic-bezier(.45,0,.3,1) infinite}`;
    if (clicks.length) {
      const cf = ["0%{transform:scale(1)}"];
      for (const t of clicks) cf.push(`${pct(t - 90, T)}{transform:scale(1)}`, `${pct(t, T)}{transform:scale(.8)}`, `${pct(t + 130, T)}{transform:scale(1)}`);
      cf.push("100%{transform:scale(1)}");
      css += `@keyframes clk{${cf.join("")}}#ptr path{animation:clk ${T}ms linear infinite}`;
    }
    pointer = `<g id="ptr"><path d="M0 0V15.5L4.3 11.6L7.2 18L10 16.8L7.2 10.5H13Z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></g>`;
  }
  css += `@media (prefers-reduced-motion:reduce){*{animation:none!important}#ptr{display:none}}`;
  const font = embedFont ? fontCss(writer, tmp) : "";
  const bg = hex(states[0].data.bg);
  const frame = `<clipPath id="win"><rect width="${W}" height="${H}" rx="12"/></clipPath>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><style>${writer.css(font)}${css}</style><defs>${frame}${writer.defs()}</defs><g clip-path="url(#win)"><rect width="${W}" height="${H}" fill="${bg}"/>${body}${pointer}</g><rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="11.5" fill="none" stroke="#8884"/></svg>`;
  return { svg, T, masks: masks.size, fontBytes: font.length };
}

/**
 * Run a scenario on the real app in both themes at once and write the scene.
 * `S.each(fn)`: an action local to a window (hover, open a menu, type) done in both.
 * `S.first(fn)`: an action that changes the server (send, answer a card) done once; both windows follow.
 * `S.snap(label, {dur, fade, ptr, click, hover})`: the real state now, in both.
 */
export async function runScene(browser, name, scenario, { view = VIEW, themes = ["dark", "light"], extra = {}, setup = true, still, sequential = true, embedFont = true, open = openApp } = {}) {
  mkdirSync(join(OUT, "scenes"), { recursive: true }); mkdirSync(join(OUT, "proof"), { recursive: true }); mkdirSync(join(OUT, "real", name), { recursive: true });
  const runs = sequential ? themes.map((t) => [t]) : [themes];
  const report = { name, themes: {} };
  const allStates = {};
  for (const group of runs) {
    const wins = [];
    for (const theme of group) { const context = await appContext(browser, theme, { view, extra, setup }); const { page, ui } = await open(context, theme); wins.push({ theme, context, page, ui, states: [] }); }
    const S = {
      wins, page: wins[0].page, ui: wins[0].ui, view,
      each: async (fn) => { for (const w of wins) await fn(w.page, w.ui, w); },
      first: async (fn) => fn(wins[0].page, wins[0].ui, wins[0]),
      at: async (locatorFn, where = {}) => { const box = await locatorFn(wins[0].page).first().boundingBox(); return [box.x + box.width * (where.x ?? 0.5), box.y + box.height * (where.y ?? 0.5)]; },
      snap: async (label, opts = {}) => {
        for (const w of wins) {
          if (opts.hover) await w.page.mouse.move(opts.hover[0], opts.hover[1]);
          if (opts.hover) await sleep(350);
          const data = await snapState(w.page, { shot: join(OUT, "real", name, `${label}-${w.theme}.png`), keepMouse: opts.hover ?? (opts.still ? "none" : opts.keep ? [0, 0] : undefined) });
          w.states.push({ label, data, dur: opts.dur ?? 1500, fade: opts.fade, ptr: opts.ptr ?? null, click: opts.click, glide: opts.glide, ptrStill: opts.ptrStill });
        }
      },
    };
    await scenario(S);
    for (const w of wins) { allStates[w.theme] = w.states; await w.context.close(); }
  }
  const tmp = join(OUT, "real", name);
  for (const theme of themes) {
    const states = allStates[theme];
    const stillIndex = still === undefined ? states.length - 1 : typeof still === "string" ? states.findIndex((s) => s.label === still) : still;
    const { svg, T, masks, fontBytes } = animate(states, { still: stillIndex, embedFont, tmp });
    const file = join(OUT, "scenes", `${name}${theme === "light" ? "-light" : ""}.svg`);
    writeFileSync(file, svg);
    report.themes[theme] = { bytes: svg.length, gz: spawnSync("gzip", ["-9", "-c", file]).stdout.length, loopMs: T, states: states.length, masks, fontBytes, pairs: {} };
    // proof: each real state against the same state rendered from the SVG writer, through <img>
    const css = svg.match(/@font-face[^}]*}/g)?.join("") ?? "";
    for (const s of states) {
      const one = join(tmp, `${s.label}-${theme}.svg`);
      writeFileSync(one, stillSvg(s.data, { fontCss: css }));
      await shootSvg(browser, one, one + ".png", { width: s.data.W, height: s.data.H, scheme: theme });
      report.themes[theme].pairs[s.label] = await compare(browser, join(tmp, `${s.label}-${theme}.png`), one + ".png", join(OUT, "proof", `${name}-${s.label}-${theme}.png`), { label: `${name} · ${s.label} · ${theme === "dark" ? "sombre" : "clair"}` });
    }
  }
  writeFileSync(join(OUT, "real", name, `report-${themes.join("-")}.json`), JSON.stringify(report, null, 1));
  console.log(JSON.stringify(report));
  return report;
}
