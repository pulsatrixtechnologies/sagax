// The macOS menu bar draws a template image: only its coverage counts, and
// the system colours it for a light bar, a dark bar and the open menu. A
// mascot becomes one solid shape there, its own outline, with the features
// of its face (eyes, mouth) cut out of it (#10044).

/** Rec. 709 luminance, 0 to 255. */
const luminance = (rgba: ArrayLike<number>, at: number) =>
  rgba[at]! * 0.2126 + rgba[at + 1]! * 0.7152 + rgba[at + 2]! * 0.0722;

const SOLID = 128;

/**
 * The coverage (0 to 255 per pixel) of a drawn mascot: opaque wherever it is
 * drawn, open on its features. A feature is a patch clearly darker than the
 * body (lighter, on a dark body) that lies inside it: an outline, an ear or a
 * foot reaches the edge, so it belongs to the shape.
 */
export function silhouetteCoverage(rgba: ArrayLike<number>, width: number, height: number): Uint8ClampedArray {
  const count = width * height;
  const coverage = new Uint8ClampedArray(count);
  const histogram = new Uint32Array(256);
  let body = 0;
  for (let i = 0; i < count; i += 1) {
    coverage[i] = rgba[i * 4 + 3]!;
    if (coverage[i]! < SOLID) continue;
    histogram[Math.round(luminance(rgba, i * 4))]! += 1;
    body += 1;
  }
  if (!body) return coverage;
  const lightnessAt = (share: number) => {
    let level = 0;
    for (let seen = histogram[0]!; seen < body * share && level < 255; seen += histogram[level]!) level += 1;
    return level;
  };
  // A heavy dark outline can cover half of a small portrait: the body is dark
  // only when most of the drawing is.
  const darkBody = lightnessAt(0.7) < 64;
  const main = darkBody ? lightnessAt(0.5) : Math.max(lightnessAt(0.5), 88);
  const differs = (i: number) => {
    const light = luminance(rgba, i * 4);
    return darkBody ? light > main + 70 : light < main * 0.55;
  };
  const visited = new Uint8Array(count);
  const features: number[][] = [];
  for (let start = 0; start < count; start += 1) {
    if (visited[start] || coverage[start]! < SOLID || !differs(start)) continue;
    const patch = [start];
    visited[start] = 1;
    let inside = true;
    for (let next = 0; next < patch.length; next += 1) {
      const at = patch[next]!;
      const x = at % width;
      const y = (at - x) / width;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        inside = false;
        continue;
      }
      for (const beside of [at - 1, at + 1, at - width, at + width]) {
        if (coverage[beside]! < SOLID) inside = false;
        else if (!visited[beside] && differs(beside)) {
          visited[beside] = 1;
          patch.push(beside);
        }
      }
    }
    // a speck (a feather mark, a freckle) would only be noise at 18 points
    if (inside && patch.length >= body * 0.004) features.push(patch);
  }
  for (const patch of features) for (const at of withEnclosed(patch, width)) coverage[at] = 0;
  return coverage;
}

/** A patch and what it goes around (the iris and the pupil inside an eye's ring). */
function withEnclosed(patch: readonly number[], width: number): number[] {
  const xs = patch.map((at) => at % width);
  const ys = patch.map((at) => Math.floor(at / width));
  const min = (values: number[]) => values.reduce((a, b) => Math.min(a, b));
  const max = (values: number[]) => values.reduce((a, b) => Math.max(a, b));
  // one pixel of margin, so everything outside the patch is one region; a
  // feature never touches the picture's edge, so the margin always exists
  const left = min(xs) - 1;
  const top = min(ys) - 1;
  const w = max(xs) + 2 - left;
  const h = max(ys) + 2 - top;
  const seen = new Uint8Array(w * h);
  for (let i = 0; i < patch.length; i += 1) seen[(ys[i]! - top) * w + xs[i]! - left] = 1;
  const outside = [0];
  seen[0] = 1;
  for (let next = 0; next < outside.length; next += 1) {
    const at = outside[next]!;
    const x = at % w;
    for (const beside of [x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1, at - w, at + w]) {
      if (beside < 0 || beside >= w * h || seen[beside]) continue;
      seen[beside] = 1;
      outside.push(beside);
    }
  }
  const all = [...patch];
  seen.forEach((reached, at) => {
    if (!reached) all.push((Math.floor(at / w) + top) * width + (at % w) + left);
  });
  return all;
}

/** The smallest box around what is drawn, null for an empty picture. */
export function coverageBounds(coverage: ArrayLike<number>, width: number, height: number) {
  let left = width;
  let top = height;
  let right = 0;
  let bottom = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (coverage[y * width + x]! < SOLID) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
  }
  return right > left ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}
