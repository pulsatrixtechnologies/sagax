// The desktop app says when it draws without a GPU (electron/software-rendering.mjs).
// styles.css then makes the glass pop-ups solid: a backdrop-filter over live
// content is recomputed on the CPU there, which made Apps and Settings stutter.
// Only the flag matters, because main has already weighed Linux and the
// "Use hardware acceleration" choice before passing it.

/** Marks the page so its glass surfaces go solid. Absent bridge (a browser, a
 * phone) means the normal GPU path: nothing is marked. */
export function applySoftwareRendering(
  bridge: { softwareRendering?: boolean } | undefined = globalThis.window?.ogb,
): void {
  if (bridge?.softwareRendering !== true) return;
  document.documentElement.dataset.softwareRendering = "";
}
