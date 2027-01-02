import type { LocaleKey } from "@/locales";

// Why the last pick gave nothing. Its own module so the protocol, the picks
// and the target read it without importing one another (src cycle ceiling 0).
export const pickMessages = {
  secure: "quickBar.pick.secure",
  timeout: "quickBar.pick.timeout",
  unavailable: "quickBar.pick.unavailable",
  layer: "quickBar.pick.layer",
} as const satisfies Record<string, LocaleKey>;
