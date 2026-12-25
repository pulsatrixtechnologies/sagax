// The app page's own Content Security Policy: what the page may load, whoever
// asks. The chat's guards ("Load image", Play) are the first lock; this is the
// second, for a path one of them would miss: an outside address a message
// names has nowhere to go from the page itself.
//
// It is written in index.html as a <meta>, not sent as a header, because the
// page has three servers: the Sagax server (server/static-ui.ts), the desktop
// app's first load (electron/boot-ui.mjs) and the desktop app's own bundle on
// an organization server's origin (electron/bundled-ui.cjs).
// shared/page-policy.test.ts holds the two texts together.
//
// Every exception below has its reason. An outside picture the person asked
// for, or one a registry names (a plugin's logo, the icon of its site), is not
// an exception: it is drawn in a frame of its own
// (src/components/OutsideImage.tsx), so the page never needs to allow it. A
// Perspicax product's mark comes from the Sagax server (shared/product-icons.ts).

/** Outside hosts whose pictures the page itself draws. All are fixed hosts of
 * one vendor, never one a message chose, nor a service that goes to an address
 * it is given (Google's site icons were here: the site they are asked for is
 * a word a diagram could send, perspicax#3012). */
const PICTURE_HOSTS = [
  // the GIF picker's previews (server/memes/providers.ts) and a GIF host's own file in a message (isGifHostFile)
  "https://*.giphy.com", "https://*.tenor.com", "https://i.imgflip.com",
  // a post's pictures, from X's own CDN (isXMediaHost)
  "https://*.twimg.com", "https://ton.twitter.com",
  // a YouTube player's still, named by an 11-character video id
  "https://i.ytimg.com",
];

const DIRECTIVES: Record<string, readonly string[]> = {
  // blob: and data: are bytes the page already holds (an attachment's preview, a chart, an avatar)
  "img-src": ["'self'", "data:", "blob:", ...PICTURE_HOSTS],
  // any http(s) source: a player asks for its source only once the person
  // pressed Play (VideoPlayerWidget `resolveSource`), and a stream whose host
  // the media proxy may not reach plays straight from it (#2505)
  "media-src": ["'self'", "data:", "blob:", "https:", "http:"],
  // same reason: hls.js reads such a stream's playlist and segments with
  // requests. Only the app's own code can make one: a message brings none, and
  // a widget's script runs in a frame whose policy refuses them all
  "connect-src": ["'self'", "data:", "blob:", "https:", "http:"],
  // the published pages' wrapper, the picture and diagram frames ('self'), a
  // PDF of the workspace (blob:) and the YouTube player. A frame inherits no
  // right to go elsewhere, so a widget cannot navigate its own frame away
  "frame-src": ["'self'", "blob:", "https://www.youtube-nocookie.com"],
  "style-src": ["'self'", "'unsafe-inline'"],
  "font-src": ["'self'", "data:"],
  "object-src": ["'self'", "blob:"],
  "base-uri": ["'none'"],
};

export const PAGE_POLICY = Object.entries(DIRECTIVES).map(([name, sources]) => `${name} ${sources.join(" ")}`).join("; ");

/** The pages of the app that the app itself frames; no other page of it may be framed. */
export const FRAMED_PAGES = { picture: "/outside-picture.html", diagram: "/src/frames/diagram-frame.html", widget: "/widget-frame.html" } as const;

/** Sent with the widget's page, by the Sagax server and by the desktop app's
 * own bundle (electron/bundled-ui.cjs): no connection to anywhere, for the page
 * and the widget in it. It is the one thing that covers what no content policy
 * sees: Chrome opens the connection of a navigation before `frame-src` refuses
 * it, and the host name is out. Chromium only (156 and 159 checked); the other
 * browsers ignore it. It has no <meta> form. */
export const WIDGET_PAGE_HEADERS = { "connection-allowlist": "()" } as const;

/** Whether the page itself may draw this picture; any other one needs OutsideImage's frame. */
export function pageDrawsPicture(src: string, page = (globalThis as { location?: { href?: string } }).location?.href ?? "http://localhost/"): boolean {
  let url: URL;
  let origin: string;
  try {
    url = new URL(src, page);
    origin = new URL(page).origin;
  } catch {
    return true; // no address: nothing is requested
  }
  if (url.origin === origin || url.protocol === "data:" || url.protocol === "blob:") return true;
  return PICTURE_HOSTS.some((source) => {
    const allowed = new URL(source.replace("*.", "any."));
    if (url.protocol !== allowed.protocol || url.port) return false;
    if (source.includes("*.") ? !url.hostname.endsWith(allowed.hostname.slice(3)) : url.hostname !== allowed.hostname) return false;
    return allowed.pathname === "/" || url.pathname === allowed.pathname;
  });
}
