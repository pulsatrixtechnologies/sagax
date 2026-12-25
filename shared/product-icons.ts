// The mark of a Perspicax product, a public file of the organization's
// Perspicax (`/api/v1/product-icons/<key>.svg?v=<hash>`). The app page draws
// pictures from a fixed list of hosts (shared/page-policy.ts), and that host is
// each organization's own: the Sagax server hands the file over at its own
// address, as it does a person's picture.

export const PRODUCT_ICONS_PATH = "/api/product-icons/";
export const PERSPICAX_PRODUCT_ICONS_PATH = "/api/v1/product-icons/";
const KEY = /^[A-Za-z0-9_-]{1,120}(?:\.svg)?$/;

export const productIconKey = (key: string): string | null => (KEY.test(key) ? key : null);

/** Where the page reads a mark from: this server for a Perspicax product's, the address itself for any other. */
export function productIconSrc(address: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return address;
  }
  if (!url.pathname.startsWith(PERSPICAX_PRODUCT_ICONS_PATH)) return address;
  const key = productIconKey(url.pathname.slice(PERSPICAX_PRODUCT_ICONS_PATH.length));
  return key ? `${PRODUCT_ICONS_PATH}${key}${url.search}` : address;
}
