/** A page the person attaches from the open browser. A longer field is refused whole. */
export const BROWSER_PAGE_LIMITS = { text: 40_000, selection: 10_000, description: 1_000, title: 500, url: 4_096 } as const;

export interface AttachedBrowserPage {
  url: string;
  title: string;
  description?: string;
  selection?: string;
  text?: string;
  link?: string;
  image?: string;
}
