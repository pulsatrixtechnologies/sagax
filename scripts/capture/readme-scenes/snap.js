// In-page snapshot: walks the live DOM of the real app and returns a flat,
// paint-ordered list of primitives (boxes, text lines, icons, images) with
// their measured positions, sizes, radii, computed colours and typography.
// Runs inside the page (page.evaluate). No app code is changed.
export default async function sagaxSnap() {
  const W = innerWidth, H = innerHeight;
  const prims = [];
  const symbols = {}; // key -> {viewBox, inner}
  const images = {};  // key -> dataURL
  const cvs = document.createElement("canvas"); cvs.width = cvs.height = 1;
  const ctx = cvs.getContext("2d", { willReadFrequently: true });
  const colorCache = new Map();
  const color = (str) => {
    if (!str || str === "none" || str === "transparent") return null;
    if (colorCache.has(str)) return colorCache.get(str);
    let out = null;
    const m = str.match(/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/);
    if (m) out = [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
    else {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = "#000"; ctx.fillStyle = str; ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      const a = d[3] / 255;
      out = a === 0 ? [0, 0, 0, 0] : [d[0], d[1], d[2], Math.round(a * 1000) / 1000];
    }
    if (out[3] === 0) out = null;
    colorCache.set(str, out);
    return out;
  };
  const px = (v) => parseFloat(v) || 0;
  const r1 = (n) => Math.round(n * 10) / 10;
  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

  // ---- clip of an element: intersection of its clipping ancestors
  const clipCache = new WeakMap();
  const clipOf = (el) => {
    if (!el || el === document.documentElement) return { x: 0, y: 0, w: W, h: H, r: 0 };
    if (clipCache.has(el)) return clipCache.get(el);
    const s = getComputedStyle(el);
    let parentClip;
    if (s.position === "fixed") parentClip = { x: 0, y: 0, w: W, h: H, r: 0 };
    else parentClip = clipOf(el.parentElement);
    let out = parentClip;
    const clips = (v) => v !== "visible";
    if (clips(s.overflowX) || clips(s.overflowY)) {
      const b = el.getBoundingClientRect();
      const x0 = clips(s.overflowX) ? Math.max(parentClip.x, b.left) : parentClip.x;
      const x1 = clips(s.overflowX) ? Math.min(parentClip.x + parentClip.w, b.right) : parentClip.x + parentClip.w;
      const y0 = clips(s.overflowY) ? Math.max(parentClip.y, b.top) : parentClip.y;
      const y1 = clips(s.overflowY) ? Math.min(parentClip.y + parentClip.h, b.bottom) : parentClip.y + parentClip.h;
      const rad = px(s.borderTopLeftRadius);
      const same = Math.abs(x0 - b.left) < 0.6 && Math.abs(x1 - b.right) < 0.6 && Math.abs(y0 - b.top) < 0.6 && Math.abs(y1 - b.bottom) < 0.6;
      out = { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0), r: same ? Math.min(rad, b.width / 2, b.height / 2) : (rad ? 0 : parentClip.r && x0 === parentClip.x && y0 === parentClip.y && x1 === parentClip.x + parentClip.w && y1 === parentClip.y + parentClip.h ? parentClip.r : 0) };
    }
    clipCache.set(el, out);
    return out;
  };
  const clipFor = (box, clip, kind) => {
    // null = invisible; undefined = no clip needed; else the clip to apply
    if (clip.w <= 0 || clip.h <= 0) return null;
    const x1 = box.x + box.w, y1 = box.y + box.h, cx1 = clip.x + clip.w, cy1 = clip.y + clip.h;
    if (x1 <= clip.x || box.x >= cx1 || y1 <= clip.y || box.y >= cy1) return null;
    const inside = box.x >= clip.x - 0.5 && x1 <= cx1 + 0.5 && box.y >= clip.y - 0.5 && y1 <= cy1 + 0.5;
    if (inside) {
      if (!clip.r || kind === "text") return undefined;
      const r = clip.r;
      const near = (box.x < clip.x + r || x1 > cx1 - r) && (box.y < clip.y + r || y1 > cy1 - r);
      if (!near) return undefined;
    }
    if (clip.x <= 0 && clip.y <= 0 && cx1 >= W && cy1 >= H && !clip.r) return undefined;
    return { x: r1(clip.x), y: r1(clip.y), w: r1(clip.w), h: r1(clip.h), r: r1(clip.r) };
  };
  const push = (p, el) => {
    const c = clipFor(p, clipOf(p.selfClip ? el : el.parentElement), p.t);
    if (c === null) return;
    if (p.x + p.w <= 0 || p.y + p.h <= 0 || p.x >= W || p.y >= H) return;
    delete p.selfClip;
    if (c) p.clip = c;
    for (const k of ["x", "y", "w", "h"]) p[k] = r1(p[k]);
    prims.push(p);
  };

  // ---- gradients
  const splitTop = (s) => { const out = []; let depth = 0, cur = ""; for (const ch of s) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };
  const parseGradient = (bg, b) => {
    const m = bg.match(/^(linear|radial)-gradient\((.*)\)$/s);
    if (!m) return null;
    const parts = splitTop(m[2]);
    let angle = 180; let first = parts[0];
    let radial = m[1] === "radial"; let rspec = null;
    if (!radial) {
      if (first.endsWith('deg')) { angle = parseFloat(first); parts.shift(); }
      else if (first.startsWith('to ')) { const d = first.slice(3); angle = { top: 0, right: 90, bottom: 180, left: 270, "top right": 45, "right top": 45, "bottom right": 135, "right bottom": 135, "bottom left": 225, "left bottom": 225, "top left": 315, "left top": 315 }[d] ?? 180; parts.shift(); }
      else if (first.startsWith('in ')) parts.shift();
    } else if (!/^(rgb|rgba|oklch|oklab|color|hsl|#|[a-z]+$)/.test(first) || /at |circle|ellipse|closest|farthest/.test(first)) { rspec = first; parts.shift(); }
    const stops = [];
    for (const part of parts) {
      const mm = part.match(/^((?:rgba?|oklch|oklab|color|hsla?|lab|lch)\([^)]*\)|#[0-9a-f]+|[a-z]+)\s*(calc\([^)]*\)|-?[\d.]+%|-?[\d.]+px)?(?:\s+(calc\([^)]*\)|-?[\d.]+%|-?[\d.]+px))?$/i);
      if (!mm) continue;
      const c = color(mm[1]) || [0, 0, 0, 0];
      stops.push({ c, at: mm[2] ?? null });
      if (mm[3]) stops.push({ c, at: mm[3] });
    }
    if (stops.length < 2) return null;
    const rad = (angle * Math.PI) / 180;
    const len = Math.abs(b.w * Math.sin(rad)) + Math.abs(b.h * Math.cos(rad));
    const full = radial ? Math.max(b.w, b.h) / 2 : len;
    const offs = (at) => { if (at == null) return null; if (at.startsWith('calc')) { const pc = at.match(/(-?[\d.]+)%/); const pxs = at.match(/([+-])\s*([\d.]+)px/); return (pc ? parseFloat(pc[1]) / 100 : 0) + (pxs ? (pxs[1] === "-" ? -1 : 1) * parseFloat(pxs[2]) / full : 0); } return at.endsWith('%') ? parseFloat(at) / 100 : parseFloat(at) / full; };
    const resolved = stops.map((s) => ({ c: s.c, o: offs(s.at) }));
    // a transparent stop takes its neighbour's colour (no grey halo)
    resolved.forEach((s, i) => { if (s.c[3] === 0) { const nb = resolved[i - 1] ?? resolved[i + 1]; if (nb) s.c = [nb.c[0], nb.c[1], nb.c[2], 0]; } });
    if (resolved[0].o == null) resolved[0].o = 0;
    if (resolved[resolved.length - 1].o == null) resolved[resolved.length - 1].o = 1;
    for (let i = 1; i < resolved.length - 1; i++) if (resolved[i].o == null) { let j = i; while (resolved[j].o == null) j++; const a = resolved[i - 1].o, z = resolved[j].o; for (let k = i; k < j; k++) resolved[k].o = a + ((z - a) * (k - i + 1)) / (j - i + 1); }
    if (radial) {
      let cx = 0.5, cy = 0.5;
      const at = rspec?.match(/at ([\d.]+)(%|px) ([\d.]+)(%|px)/);
      if (at) { cx = at[2] === "%" ? at[1] / 100 : at[1] / b.w; cy = at[4] === "%" ? at[3] / 100 : at[3] / b.h; }
      return { kind: "radial", cx: r1(b.x + cx * b.w), cy: r1(b.y + cy * b.h), r: r1(Math.hypot(Math.max(cx, 1 - cx) * b.w, Math.max(cy, 1 - cy) * b.h)), stops: resolved };
    }
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = (Math.sin(rad) * len) / 2, dy = (-Math.cos(rad) * len) / 2;
    return { kind: "linear", x1: r1(cx - dx), y1: r1(cy - dy), x2: r1(cx + dx), y2: r1(cy + dy), stops: resolved };
  };

  // ---- shadows
  const parseShadows = (str) => {
    if (!str || str === "none") return [];
    return splitTop(str).map((one) => {
      const inset = /\binset\b/.test(one);
      const cm = one.match(/(rgba?\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|color\([^)]*\)|color-mix\(.*\)|#[0-9a-f]+)/i);
      const c = cm ? color(cm[1]) : null;
      const nums = one.replace(cm?.[1] ?? "", "").replace("inset", "").trim().split(/\s+/).map(px);
      return { inset, c, x: nums[0] || 0, y: nums[1] || 0, blur: nums[2] || 0, spread: nums[3] || 0 };
    }).filter((s) => s.c);
  };

  // ---- boxes
  const paintBox = (el, s, b, op, pseudo) => {
    if (b.w <= 0 || b.h <= 0) return;
    const rad = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map((k) => {
      const v = s[`border${k}Radius`]; const first = v.split(" ")[0];
      const n = first.endsWith('%') ? (parseFloat(first) / 100) * Math.min(b.w, b.h) : px(first);
      return r1(Math.min(n, b.w / 2, b.h / 2));
    });
    const bg = color(s.backgroundColor);
    const bw = ["Top", "Right", "Bottom", "Left"].map((k) => (s[`border${k}Style`] === "none" || s[`border${k}Style`] === "hidden" ? 0 : px(s[`border${k}Width`])));
    const bc = ["Top", "Right", "Bottom", "Left"].map((k) => color(s[`border${k}Color`]));
    const shadows = parseShadows(s.boxShadow);
    for (const sh of shadows.filter((x) => !x.inset).reverse()) {
      if (sh.blur > 0) push({ t: "shadow", x: b.x - sh.spread + sh.x, y: b.y - sh.spread + sh.y, w: b.w + 2 * sh.spread, h: b.h + 2 * sh.spread, rad: rad.map((r) => r + sh.spread), blur: sh.blur, fill: sh.c, op, bx: b.x, by: b.y, bw: b.w, bh: b.h, brad: rad }, el);
      else if (sh.spread > 0) push({ t: "rect", x: b.x - sh.spread / 2 + sh.x, y: b.y - sh.spread / 2 + sh.y, w: b.w + sh.spread, h: b.h + sh.spread, rad: rad.map((r) => r + sh.spread / 2), stroke: sh.c, sw: sh.spread, op }, el);
    }
    let grad = null, bgImg = null;
    if (s.backgroundImage && s.backgroundImage !== "none") {
      const layers = splitTop(s.backgroundImage);
      for (const layer of layers) {
        if (/gradient/.test(layer)) { grad = grad || parseGradient(layer, b); }
        else if (layer.startsWith('url(')) bgImg = layer.slice(5, -2);
      }
    }
    const uniform = bw.every((w) => w === bw[0]) && bw[0] > 0 && bc.every((c) => JSON.stringify(c) === JSON.stringify(bc[0])) && bc[0];
    if (bg || grad || uniform) {
      const p = { t: "rect", x: b.x, y: b.y, w: b.w, h: b.h, rad, op, selfClip: false };
      if (bg) p.fill = bg;
      if (bg && grad) { push({ ...p }, el); delete p.fill; }
      if (grad) p.grad = grad;
      if (uniform) {
        if (bg || grad) { push({ ...p }, el); }
        const i = bw[0] / 2;
        push({ t: "rect", x: b.x + i, y: b.y + i, w: b.w - 2 * i, h: b.h - 2 * i, rad: rad.map((r) => Math.max(0, r - i)), stroke: bc[0], sw: bw[0], op, dash: s.borderTopStyle === "dashed" ? 1 : 0 }, el);
      } else push(p, el);
    }
    if (!uniform) {
      const sides = [[b.x, b.y, b.w, bw[0]], [b.x + b.w - bw[1], b.y, bw[1], b.h], [b.x, b.y + b.h - bw[2], b.w, bw[2]], [b.x, b.y, bw[3], b.h]];
      sides.forEach(([x, y, w, h], i) => { if (bw[i] > 0 && bc[i]) push({ t: "rect", x, y, w, h, rad: [0, 0, 0, 0], fill: bc[i], op }, el); });
    }
    for (const sh of shadows.filter((x) => x.inset)) {
      if (sh.blur === 0 && sh.spread > 0) push({ t: "rect", x: b.x + sh.spread / 2, y: b.y + sh.spread / 2, w: b.w - sh.spread, h: b.h - sh.spread, rad: rad.map((r) => Math.max(0, r - sh.spread / 2)), stroke: sh.c, sw: sh.spread, op }, el);
      else if (sh.blur === 0 && sh.spread === 0 && (sh.x || sh.y)) {
        // an inset line (inset 0 1px 0 colour)
        if (sh.y > 0) push({ t: "rect", x: b.x, y: b.y, w: b.w, h: sh.y, rad: [0, 0, 0, 0], fill: sh.c, op }, el);
        if (sh.y < 0) push({ t: "rect", x: b.x, y: b.y + b.h + sh.y, w: b.w, h: -sh.y, rad: [0, 0, 0, 0], fill: sh.c, op }, el);
        if (sh.x > 0) push({ t: "rect", x: b.x, y: b.y, w: sh.x, h: b.h, rad: [0, 0, 0, 0], fill: sh.c, op }, el);
        if (sh.x < 0) push({ t: "rect", x: b.x + b.w + sh.x, y: b.y, w: -sh.x, h: b.h, rad: [0, 0, 0, 0], fill: sh.c, op }, el);
      }
    }
    const ow = px(s.outlineWidth);
    if (!pseudo && s.outlineStyle !== "none" && ow > 0 && color(s.outlineColor)) {
      const off = px(s.outlineOffset) + ow / 2;
      push({ t: "rect", x: b.x - off, y: b.y - off, w: b.w + 2 * off, h: b.h + 2 * off, rad: rad.map((r) => r + off), stroke: color(s.outlineColor), sw: ow, op }, el);
    }
    return bgImg;
  };

  // ---- text
  const fontInfo = new Map();
  const metrics = (s) => {
    const key = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    if (!fontInfo.has(key)) { ctx.font = key; const m = ctx.measureText("Hg"); fontInfo.set(key, { asc: m.fontBoundingBoxAscent, desc: m.fontBoundingBoxDescent, ell: ctx.measureText("…").width }); }
    return fontInfo.get(key);
  };
  const family = (s) => (/mono|courier|menlo|consolas/i.test(s.fontFamily.split(",")[0]) ? "mono" : /serif/i.test(s.fontFamily.split(",")[0]) && !/sans/i.test(s.fontFamily.split(",")[0]) ? "serif" : "sans");
  const textStyle = (s, op) => {
    const fill = color(s.webkitTextFillColor && s.webkitTextFillColor !== s.color ? s.webkitTextFillColor : s.color);
    return { fs: px(s.fontSize), fw: +s.fontWeight || 400, fam: family(s), famRaw: s.fontFamily.split(",")[0].replace(/"/g, "").trim(), fill, it: s.fontStyle === "italic" ? 1 : 0, ls: s.letterSpacing === "normal" ? 0 : px(s.letterSpacing), deco: /underline/.test(s.textDecorationLine) ? "u" : /line-through/.test(s.textDecorationLine) ? "s" : "", op };
  };
  const paintText = (node, op) => {
    const parent = node.parentElement;
    const raw = node.textContent;
    if (!raw.trim()) return;
    const s = getComputedStyle(parent);
    if (s.visibility === "hidden") return;
    const st = textStyle(s, op);
    if (!st.fill) return;
    const m = metrics(s);
    // ellipsis: the nearest ancestor that truncates
    let limit = Infinity, clampBottom = Infinity;
    for (let a = parent, i = 0; a && i < 4; a = a.parentElement, i++) {
      const as = getComputedStyle(a);
      if (as.textOverflow === "ellipsis" && as.overflowX !== "visible" && a.scrollWidth > a.clientWidth + 1) { const ab = a.getBoundingClientRect(); limit = ab.right - px(as.paddingRight) - px(as.borderRightWidth); break; }
      if (as.webkitLineClamp && as.webkitLineClamp !== "none" && a.scrollHeight > a.clientHeight + 1) { clampBottom = a.getBoundingClientRect().bottom; break; }
      if (as.display !== "inline" && as.display !== "inline-block" && as.display !== "contents" && i >= 1) break;
    }
    const upper = s.textTransform === "uppercase", cap = s.textTransform === "capitalize";
    const range = document.createRange();
    const lines = [];
    let cur = null;
    let i = 0;
    for (const ch of raw) {
      const start = i; i += ch.length;
      range.setStart(node, start); range.setEnd(node, i);
      const rects = range.getClientRects();
      if (!rects.length) continue;
      const rc = rects[0];
      if (rc.width === 0 && /\s/.test(ch)) continue;
      const isSpace = /\s/.test(ch);
      if (!cur || Math.abs(rc.top - cur.top) > 3 || rc.left < cur.right - 2 || rc.left > cur.right + 12) {
        if (isSpace) { continue; }
        cur = { top: rc.top, left: rc.left, right: rc.right, height: rc.height, str: "", lastInk: rc.right };
        lines.push(cur);
      }
      cur.str += isSpace ? " " : upper ? ch.toUpperCase() : ch;
      cur.right = rc.right;
      if (!isSpace) cur.lastInk = rc.right;
    }
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      let str = line.str.replace(/\s+$/, "");
      if (cap) str = str.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
      let right = line.lastInk;
      if (!str) continue;
      if (line.top >= clampBottom - 2) continue;
      const lastClamped = clampBottom !== Infinity && li + 1 < lines.length && lines[li + 1].top >= clampBottom - 2;
      if (right > limit + 0.5 || lastClamped) {
        // truncated: keep what fits before the ellipsis
        const lim = lastClamped ? right : limit;
        ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
        let keep = str;
        const avail = lim - line.left - m.ell;
        while (keep.length && ctx.measureText(keep).width + st.ls * keep.length > avail) keep = keep.slice(0, -1);
        str = keep.replace(/\s+$/, "") + "…";
        right = line.left + ctx.measureText(str).width + st.ls * str.length;
      }
      const base = line.top + (line.height - (m.asc + m.desc)) / 2 + m.asc;
      push({ t: "text", x: line.left, y: line.top, w: right - line.left, h: line.height, base: r1(base), str, ...st }, parent);
    }
  };
  const paintField = (el, s, b, op) => {
    const isArea = el.tagName === "TEXTAREA";
    const value = el.value;
    const str = value || el.placeholder;
    if (!str || el.type === "checkbox" || el.type === "radio" || el.type === "range" || el.type === "file" || el.type === "hidden") return;
    const ps = value ? s : getComputedStyle(el, "::placeholder");
    const st = textStyle({ fontSize: s.fontSize, fontWeight: s.fontWeight, fontFamily: s.fontFamily, fontStyle: s.fontStyle, letterSpacing: s.letterSpacing, textDecorationLine: "", color: ps.color, webkitTextFillColor: ps.webkitTextFillColor }, op * (value ? 1 : px(ps.opacity) || 1));
    if (!st.fill) return;
    const m = metrics(s);
    ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const x = b.x + px(s.borderLeftWidth) + px(s.paddingLeft);
    const lh = s.lineHeight === "normal" ? (m.asc + m.desc) : px(s.lineHeight);
    const innerW = b.w - px(s.borderLeftWidth) - px(s.borderRightWidth) - px(s.paddingLeft) - px(s.paddingRight);
    let rows = [str];
    if (isArea) {
      // wrap by words like the field does
      rows = [];
      for (const para of str.split("\n")) { let row = ""; for (const word of para.split(" ")) { const tryRow = row ? `${row} ${word}` : word; if (ctx.measureText(tryRow).width > innerW && row) { rows.push(row); row = word; } else row = tryRow; } rows.push(row); }
    }
    let top = isArea ? b.y + px(s.borderTopWidth) + px(s.paddingTop) - el.scrollTop : b.y + (b.h - lh) / 2;
    for (const row of rows) {
      let shown = row;
      if (!isArea && ctx.measureText(shown).width > innerW) { while (shown.length && ctx.measureText(shown).width + m.ell > innerW) shown = shown.slice(0, -1); shown += "…"; }
      const w = ctx.measureText(shown).width;
      const base = top + (lh - (m.asc + m.desc)) / 2 + m.asc;
      let tx = x;
      if (s.textAlign === "center") tx = x + (innerW - w) / 2;
      if (shown.trim()) push({ t: "text", x: tx, y: top, w, h: lh, base: r1(base), str: shown, ...st, selfClip: true }, el);
      top += lh;
    }
  };

  // ---- inline SVG -> symbol
  const GFX = new Set(["path", "circle", "rect", "line", "polyline", "polygon", "ellipse", "text", "use"]);
  const serializeSvg = (svg) => {
    const clone = svg.cloneNode(true);
    const walk = (orig, copy) => {
      const oKids = Array.from(orig.children), cKids = Array.from(copy.children);
      for (let k = 0; k < oKids.length; k++) {
        const o = oKids[k], c = cKids[k];
        const tag = o.localName;
        if (tag === "title" || tag === "desc" || tag === "script" || tag === "style" || tag === "animate" || tag === "animateTransform") { c.remove(); continue; }
        const inDefs = !!o.closest("defs, clipPath, mask, linearGradient, radialGradient, symbol, filter, pattern");
        const cs = inDefs && !GFX.has(tag) ? null : getComputedStyle(o);
        if (cs && cs.display === "none" && !inDefs) { c.remove(); continue; }
        for (const attr of Array.from(c.attributes)) if (/^(class|style|data-|aria-|role|tabindex|focusable|xmlns)/.test(attr.name)) c.removeAttribute(attr.name);
        if (GFX.has(tag) && cs) {
          const fill = cs.fill, stroke = cs.stroke;
          const fc = fill.startsWith('url') ? fill.replace(/url\("?#([^")]+)"?\)/, `url(#$1)`) : fill === "none" ? "none" : toHex(color(fill));
          c.setAttribute("fill", fc ?? "none");
          const sc = stroke.startsWith('url') ? stroke.replace(/url\("?#([^")]+)"?\)/, `url(#$1)`) : stroke === "none" ? null : toHex(color(stroke));
          if (sc && px(cs.strokeWidth) > 0) {
            c.setAttribute("stroke", sc); c.setAttribute("stroke-width", String(r1(px(cs.strokeWidth) * 100) / 100 || px(cs.strokeWidth)));
            if (cs.strokeLinecap !== "butt") c.setAttribute("stroke-linecap", cs.strokeLinecap); else c.removeAttribute("stroke-linecap");
            if (cs.strokeLinejoin !== "miter") c.setAttribute("stroke-linejoin", cs.strokeLinejoin); else c.removeAttribute("stroke-linejoin");
            if (cs.strokeDasharray !== "none") c.setAttribute("stroke-dasharray", cs.strokeDasharray.replace(/px/g, ""));
          } else { for (const a of ["stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray"]) c.removeAttribute(a); }
          if (cs.fillRule === "evenodd") c.setAttribute("fill-rule", "evenodd");
          const o1 = px(cs.opacity); if (cs.opacity !== "1") c.setAttribute("opacity", String(o1)); else c.removeAttribute("opacity");
          if (cs.fillOpacity !== "1") c.setAttribute("fill-opacity", cs.fillOpacity);
          if (cs.strokeOpacity !== "1") c.setAttribute("stroke-opacity", cs.strokeOpacity);
        } else if (cs) {
          if (cs.opacity !== "1") c.setAttribute("opacity", cs.opacity);
          for (const a of ["fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin"]) if (tag === "g") c.removeAttribute(a);
        }
        if (cs && cs.transform !== "none" && !o.hasAttribute("transform")) c.setAttribute("style", `transform:${cs.transform};transform-origin:${cs.transformOrigin};transform-box:${cs.transformBox}`);
        if (tag === "stop") { const scs = getComputedStyle(o); c.setAttribute("stop-color", toHex(color(scs.stopColor)) ?? "#000"); if (scs.stopOpacity !== "1") c.setAttribute("stop-opacity", scs.stopOpacity); }
        walk(o, c);
      }
    };
    walk(svg, clone);
    let inner = clone.innerHTML.replace(/\s+xmlns="[^"]*"/g, "").replace(/>\s+</g, "><").trim();
    const s = getComputedStyle(svg);
    const vb = svg.getAttribute("viewBox") || `0 0 ${px(s.width)} ${px(s.height)}`;
    const par = svg.getAttribute("preserveAspectRatio") || "";
    const key = "i" + hash(vb + par + inner);
    // ids are made unique to the symbol
    if (/\sid="/.test(inner)) {
      const ids = [...inner.matchAll(/\sid="([^"]+)"/g)].map((mm) => mm[1]);
      for (const id of ids) { const esc = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); inner = inner.replace(new RegExp(`id="${esc}"`, "g"), `id="${key}${id}"`).replace(new RegExp(`url\\(#${esc}\\)`, "g"), `url(#${key}${id})`).replace(new RegExp(`href="#${esc}"`, "g"), `href="#${key}${id}"`); }
    }
    if (!inner) return null;
    symbols[key] = { vb, inner, par };
    return key;
  };
  const toHex = (c) => { if (!c) return null; const h = (n) => Math.round(n).toString(16).padStart(2, "0"); const base = `#${h(c[0])}${h(c[1])}${h(c[2])}`; return c[3] < 1 ? base + h(c[3] * 255) : base; };

  // ---- images
  const imageKey = async (el, b, s) => {
    let data;
    try {
      const src = el.tagName === "CANVAS" ? null : (el.currentSrc || el.src);
      if (src && /\.svg(\?|$)|^data:image\/svg/.test(src)) {
        const text = src.startsWith("data:") ? decodeURIComponent(src.split(",")[1]) : await (await fetch(src)).text();
        data = { svgText: text };
      } else {
        const scale = 2;
        const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(b.w * scale)); c.height = Math.max(1, Math.round(b.h * scale));
        const g = c.getContext("2d");
        const iw = el.naturalWidth || el.width, ih = el.naturalHeight || el.height;
        const fit = s.objectFit;
        if (fit === "cover" && iw && ih) { const k = Math.max(c.width / iw, c.height / ih); const dw = iw * k, dh = ih * k; g.drawImage(el, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh); }
        else if (fit === "contain" && iw && ih) { const k = Math.min(c.width / iw, c.height / ih); const dw = iw * k, dh = ih * k; g.drawImage(el, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh); }
        else g.drawImage(el, 0, 0, c.width, c.height);
        data = { url: c.toDataURL("image/webp", 0.86) };
        if (!data.url.startsWith("data:image/webp")) data = { url: c.toDataURL("image/png") };
      }
    } catch { return null; }
    const key = "m" + hash(JSON.stringify(data));
    images[key] = data;
    return key;
  };

  // ---- the walk
  const pending = [];
  const isPositioned = (s) => s.position !== "static";
  const paintElement = (el, op) => {
    const s = getComputedStyle(el);
    if (s.display === "none") return;
    const o = px(s.opacity);
    if (s.opacity !== "" && o === 0) return;
    op = op * (s.opacity === "" ? 1 : o);
    const b0 = el.getBoundingClientRect();
    const b = { x: b0.left, y: b0.top, w: b0.width, h: b0.height };
    const tag = el.tagName;
    const hidden = s.visibility === "hidden" || s.visibility === "collapse";
    if (s.position === "absolute" && b.w <= 1.5 && b.h <= 1.5 && s.overflowX === "hidden") return; // screen-reader only
    if (tag === "svg" || tag === "SVG") {
      if (hidden) return;
      const big = el.dataset.rdBig && window.__rdBig?.[el.dataset.rdBig];
      if (big) { images[big.key] = { url: big.url }; push({ t: "img", x: big.x, y: big.y, w: big.w, h: big.h, key: big.key, op, rad: 0 }, el); return; }
      const key = serializeSvg(el, op);
      if (key) {
        const mtx = s.transform !== "none" ? new DOMMatrix(s.transform) : null;
        let rot = mtx ? Math.round((Math.atan2(mtx.b, mtx.a) * 180) / Math.PI) : 0;
        if (s.rotate && s.rotate !== "none") rot += Math.round(parseFloat(s.rotate) * (/rad/.test(s.rotate) ? 180 / Math.PI : /turn/.test(s.rotate) ? 360 : 1));
        let bx = b;
        if (rot) { const w = el.clientWidth || px(s.width), h = el.clientHeight || px(s.height); bx = { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h }; }
        push({ t: "icon", ...bx, key, op, rot }, el);
      }
      return;
    }
    if (!hidden && el.classList.contains("rolling-digit-window")) {
      const strip = el.firstElementChild; const ss = strip && getComputedStyle(strip);
      const ty = ss && ss.transform !== "none" ? new DOMMatrix(ss.transform).f : 0;
      const digit = ((Math.round(-ty / (b.h || 1)) % 10) + 10) % 10;
      const st = textStyle(s, op); const m = metrics(s);
      if (st.fill) { ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; const w = ctx.measureText(String(digit)).width; push({ t: "text", x: b.x + (b.w - w) / 2, y: b.y, w, h: b.h, base: r1(b.y + (b.h - (m.asc + m.desc)) / 2 + m.asc), str: String(digit), ...st }, el.parentElement); }
      return;
    }
    if (!hidden && el.classList.contains("rolling-static")) {
      const ch = el.dataset.ch ?? ""; const st = textStyle(s, op); const m = metrics(s);
      if (ch.trim() && st.fill) { ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; const w = ctx.measureText(ch).width; push({ t: "text", x: b.x, y: b.y, w, h: b.h, base: r1(b.y + (b.h - (m.asc + m.desc)) / 2 + m.asc), str: ch, ...st }, el.parentElement); }
      return;
    }
    if (!hidden && tag === "LI" && s.display === "list-item" && s.listStyleType !== "none") {
      const fsz = px(s.fontSize); const lh = s.lineHeight === "normal" ? fsz * 1.3 : px(s.lineHeight);
      const mk = getComputedStyle(el, "::marker"); const mc = color(mk.color) || color(s.color);
      const top = b.y + px(s.paddingTop) + px(s.borderTopWidth);
      if (s.listStyleType === "disc" || s.listStyleType === "circle") { const dd = fsz * 0.36; push({ t: "rect", x: b.x - fsz * 0.95, y: top + lh / 2 - dd / 2, w: dd, h: dd, rad: [dd / 2, dd / 2, dd / 2, dd / 2], fill: mc, op }, el); }
      else if (s.listStyleType === "decimal") { const idx = [...el.parentElement.children].filter((c) => c.tagName === "LI").indexOf(el) + (el.parentElement.start || 1); const str = idx + "."; const st = textStyle(s, op); st.fill = mc; const m = metrics(s); ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; const w = ctx.measureText(str).width; push({ t: "text", x: b.x - fsz * 0.28 - w, y: top, w, h: lh, base: r1(top + (lh - (m.asc + m.desc)) / 2 + m.asc), str, ...st }, el); }
    }
    if (!hidden) {
      if (s.display !== "contents" && s.display !== "inline") {
        const bgImg = paintBox(el, s, b, op);
        if (bgImg) pending.push((async () => { const im = new Image(); im.src = bgImg; await im.decode().catch(() => {}); const key = await imageKey(im, b, { objectFit: s.backgroundSize === "cover" ? "cover" : s.backgroundSize === "contain" ? "contain" : "fill" }); return key ? { late: { t: "img", ...b, key, op, rad: px(s.borderTopLeftRadius) }, el } : null; })());
      } else if (s.display === "inline") {
        // inline boxes with a background (chips, code, mentions)
        if (color(s.backgroundColor) || px(s.borderTopWidth) > 0) for (const rc of el.getClientRects()) paintBox(el, s, { x: rc.left, y: rc.top, w: rc.width, h: rc.height }, op);
      }
      for (const which of ["::before"]) paintPseudo(el, which, b, s, op);
      if (tag === "IMG" || tag === "CANVAS" || tag === "VIDEO") {
        const slot = { t: "img", ...b, key: null, op, rad: Math.min(px(s.borderTopLeftRadius), b.w / 2, b.h / 2), selfClip: false };
        const before = prims.length;
        push(slot, el);
        if (prims.length > before) pending.push(imageKey(el, b, s).then((key) => { slot.key = key; return null; }));
        return;
      }
      if (tag === "INPUT" || tag === "TEXTAREA") { paintField(el, s, b, op); return; }
    }
    // children in paint order: normal flow, then positioned (z auto/0), then positive z
    const later = [];
    const early = new Set();
    for (const node of el.children) { const cs = getComputedStyle(node); if (cs.position !== "static" && cs.zIndex !== "auto" && parseInt(cs.zIndex, 10) < 0) { early.add(node); paintElement(node, op); } }
    const flow = (parent) => {
      for (const node of parent.childNodes) {
        if (early.has(node)) continue;
        if (node.nodeType === 3) { paintText(node, op); continue; }
        if (node.nodeType !== 1) continue;
        const cs = getComputedStyle(node);
        if (cs.display === "none") continue;
        const z = cs.zIndex === "auto" ? 0 : parseInt(cs.zIndex, 10) || 0;
        if (isPositioned(cs)) later.push({ node, z });
        else paintElement(node, op);
      }
    };
    flow(el);
    later.sort((a, c) => a.z - c.z);
    for (const item of later) paintElement(item.node, op);
    if (!hidden) paintPseudo(el, "::after", b, s, op);
  };
  const paintPseudo = (el, which, b, s, op) => {
    const ps = getComputedStyle(el, which);
    if (!ps.content || ps.content === "none" || ps.content === "normal" || ps.display === "none") return;
    if (ps.position !== "absolute" && ps.position !== "fixed") {
      // an in-flow pseudo that carries a short text, on a host with nothing else (a time, a label)
      const quoted = ps.content.match(/^"(.*)"$/);
      if (!quoted || el.childNodes.length || /rolling/.test(el.className?.toString() ?? "") || !quoted[1].trim() || /\\a/.test(quoted[1])) return;
      const st = textStyle(ps, op); if (!st.fill || s.visibility === "hidden") return;
      const m = metrics(ps);
      ctx.font = `${ps.fontStyle} ${ps.fontWeight} ${ps.fontSize} ${ps.fontFamily}`;
      const w = ctx.measureText(quoted[1]).width;
      const x = b.x + px(s.paddingLeft) + px(s.borderLeftWidth);
      push({ t: "text", x, y: b.y, w, h: b.h, base: r1(b.y + (b.h - (m.asc + m.desc)) / 2 + m.asc), str: quoted[1], ...st }, el);
      return;
    }
    const w = px(ps.width), h = px(ps.height);
    if (!w || !h) return;
    const o = ps.opacity === "" ? 1 : px(ps.opacity);
    if (o === 0) return;
    const left = ps.left !== "auto" ? px(ps.left) : ps.right !== "auto" ? b.w - px(ps.right) - w : 0;
    const top = ps.top !== "auto" ? px(ps.top) : ps.bottom !== "auto" ? b.h - px(ps.bottom) - h : 0;
    const bl = px(s.borderLeftWidth), bt = px(s.borderTopWidth);
    if (ps.transform !== "none") { const mt = new DOMMatrix(ps.transform); paintBox(el, ps, { x: b.x + bl + left + mt.e, y: b.y + bt + top + mt.f, w: w * Math.hypot(mt.a, mt.b), h: h * Math.hypot(mt.c, mt.d) }, op * o, true); return; }
    paintBox(el, ps, { x: b.x + bl + left, y: b.y + bt + top, w, h }, op * o, true);
  };

  const rootBg = color(getComputedStyle(document.documentElement).backgroundColor) || color(getComputedStyle(document.body).backgroundColor);
  paintElement(document.body, 1);
  const late = (await Promise.all(pending)).filter(Boolean);
  for (const item of late) push(item.late, item.el);
  return { W, H, bg: rootBg, prims: prims.filter((p) => p.t !== "img" || p.key), symbols, images };
}
