// The browser storage the fluidity bench sets before the app starts, written here because Node runs the bench as it
// is and cannot load the app's modules (they import each other without file extensions). frame-meter.test.ts holds
// these equal to the app's own.
export const BENCH_KEYS = {
  showThreads: "omb-show-threads",
  language: "omb-language",
  interfaceMode: "sagax.interfaceMode.v1",
  interfaceLayout: "sagax.interfaceLayout.v1",
  skin: "omb-skin",
} as const;

/** The skin each layout's own preset wears, dark then light. */
export const LAYOUT_SKINS = {
  sagax: ["sagax-dark", "sagax-light"],
  claude: ["claude-dark", "claude-light"],
  grok: ["reference-dark", "reference-light"],
  dots: ["dots-dark", "dots-light"],
} as const;
