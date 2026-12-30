/** An absolute http(s) or mailto URL a sandboxed frame may ask to open.
 * Userinfo is refused. Relative and javascript: links stay in the frame. */
export function parseOpenableExternalUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === "https:" || url.protocol === "http:") return url.hostname ? url.href : null;
  if (url.protocol === "mailto:") return url.href;
  return null;
}

/** Only explicit web addresses belong in chat messages. */
export function webLinkHref(value: string): string | null {
  if (!/^https?:\/\//i.test(value) || /[\s<>]/.test(value)) return null;
  return parseOpenableExternalUrl(value);
}

/** The address as a link's destination: angle brackets keep its parentheses inside. */
export const linkDestination = (url: string): string => (/[()]/.test(url) ? `<${url}>` : url);

export const escapeLinkLabel = (title: string): string =>
  title.replace(/[[\]\\]/g, "\\$&");
