import { chromium } from "playwright";

/** Windows CI installs the matching headless shell. System Chrome there can
 * refuse the debugging pipe even when Playwright supplies a fresh profile. */
export async function launchHeadlessBrowser(args: string[] = [], allowFallback = false) {
  const options = { headless: true, args };
  if (process.platform === "win32" && process.env.GITHUB_ACTIONS === "true") return chromium.launch(options);
  try {
    return await chromium.launch({ ...options, channel: "chrome" });
  } catch (error) {
    if (!allowFallback || process.env.SAGAX_UI_E2E) throw error;
    return chromium.launch(options);
  }
}
