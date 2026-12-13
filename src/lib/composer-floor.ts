/** Walk only as far as this pane. A neighbouring chat may have its own dock. */
export function composerDock(anchor: HTMLElement) {
  for (let node = anchor.parentElement; node; node = node.parentElement) {
    const dock = node.querySelector<HTMLElement>(":scope > [data-composer-dock]");
    if (dock) return dock.contains(anchor) ? null : dock;
    if (node.hasAttribute("data-split-leaf")) break;
  }
  return null;
}

export function composerFloor(anchor: HTMLElement): number | null {
  const box = composerDock(anchor)?.getBoundingClientRect();
  return box && box.height > 0 ? box.top : null;
}
