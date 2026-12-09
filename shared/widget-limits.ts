/** Past any of these, model input is refused with the path of the problem. */
export const WIDGET_LIMITS = {
  bytes: 32_000,
  nodes: 250,
  depth: 10,
  listItems: 40,
  options: 40,
  fields: 20,
  tableRows: 60,
  tableCols: 8,
  chartRows: 100,
  chartSeries: 4,
  images: 8,
  /** Products side by side in one Carousel. */
  carouselItems: 8,
  /** Badges on one Product ("Best seller", "Free shipping"). */
  productBadges: 3,
  /** A product page's address: short enough that Buy now's payload fits. */
  productUrl: 1_000,
  text: 2_000,
  markdown: 6_000,
  title: 120,
  caption: 240,
  label: 80,
  actionPayloadBytes: 2_000,
  fieldValue: 2_000,
  fallback: 1_500,
} as const;

/** ChatKit's icon names, plus a few this app needs. Each platform maps them
 * to its own set; a name outside this list never reaches a renderer. */
export const WIDGET_ICON_NAMES: readonly string[] = [
  "info", "agent", "analytics", "atom", "batch", "bolt", "book-open", "book-closed", "book-clock", "bug", "calendar",
  "chart", "check", "check-circle", "check-circle-filled", "chevron-left", "chevron-right", "circle-question", "compass",
  "confetti", "cube", "desktop", "document", "dot", "dots-horizontal", "dots-vertical", "empty-circle", "external-link",
  "globe", "keys", "lab", "images", "lifesaver", "lightbulb", "mail", "map-pin", "maps", "mobile", "name", "notebook",
  "notebook-pencil", "page-blank", "phone", "play", "plus", "profile", "profile-card", "reload", "star", "star-filled",
  "search", "sparkle", "sparkle-double", "square-code", "square-image", "square-text", "suitcase", "settings-slider",
  "user", "wreath", "write", "write-alt", "write-alt2",
  "pull-request", "upload", "download", "clock", "lock", "link", "file", "folder", "bell", "warning", "close", "arrow-right",
];
