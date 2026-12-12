/** The desktop bridge of a page's own window, as its preload leaves it
 * (electron/artifact-window-preload.cjs with the page window argument), for
 * the page-window gallery. Imported first: the window's capabilities are read
 * from it when the app's modules load. ?platform=darwin|win32|linux */
const params = new URLSearchParams(location.search);
const platform = params.get("platform");
const bridge = window as unknown as { ogb?: unknown; __windowCalls: string[] };
bridge.__windowCalls = [];
const call = (name: string) => async () => {
  bridge.__windowCalls.push(name);
  return true;
};
if (platform === "darwin" || platform === "win32" || platform === "linux") {
  bridge.ogb = {
    platform,
    windowControls: {
      minimize: call("minimize"),
      toggleMaximize: call("toggleMaximize"),
      close: call("close"),
      state: async () => ({ maximized: false }),
      onMaximizedChanged: () => () => {},
    },
    windowFullscreen: { set: async () => true, state: async () => ({ fullscreen: false }), onChanged: () => () => {} },
  };
}
window.artifactWindowSelf = {
  fitContent: async () => null,
  isAlwaysOnTop: async () => false,
  setAlwaysOnTop: async () => true,
};
