// Whether this window draws without a GPU, so its page can drop the backdrop
// blurs a CPU redraws frame by frame (src/styles.css `.glass-surface`, which
// the pop-ups would otherwise lag on; upstream #5036). Two ways in: Linux,
// where this app always turns hardware acceleration off for reliability
// (main.mjs, the NVIDIA/libGLES crashes), and Settings > Appearance > Desktop
// > "Use hardware acceleration" off, which applies on any platform at the
// next launch (desktop-shell-preferences.mjs).
export const SOFTWARE_RENDERING_ARG = "--omb-software-rendering=1";

/** Pure so electron/software-rendering.node-test.mjs covers both ways in.
 * `hardwareAcceleration` is the saved shell choice: only an explicit `false`
 * means software, a missing key keeps the default (hardware). */
export function rendersWithoutGpu({ platform = process.platform, hardwareAcceleration = true } = {}) {
  return platform === "linux" || hardwareAcceleration === false;
}
