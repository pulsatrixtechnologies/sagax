import { PERSPICAX_PRODUCT_ICONS_PATH } from "../../shared/product-icons.ts";
import { reportBackgroundError } from "../background-error.ts";
import { AVATAR_MAX_BYTES, AVATAR_TIMEOUT_MS, readLimitedBytes } from "./perspicax-link.ts";

/** A product's mark (shared/product-icons.ts): a public file of this
 * organization's Perspicax, read without the link's token. Null without a
 * linked server, when it is not there or is not an SVG. Never throws. */
export async function readProductIcon(serverBase: string | null | undefined, key: string): Promise<Buffer | null> {
  if (!serverBase) return null;
  try {
    const response = await fetch(`${serverBase.replace(/\/+$/, "")}${PERSPICAX_PRODUCT_ICONS_PATH}${encodeURIComponent(key)}`, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS),
      headers: { accept: "image/svg+xml" },
    });
    if (response.status === 200 && response.headers.get("content-type")?.startsWith("image/svg+xml")) return await readLimitedBytes(response, AVATAR_MAX_BYTES);
    void response.body?.cancel().catch(reportBackgroundError);
  } catch {
    // out of reach: the app draws its neutral tile
  }
  return null;
}
