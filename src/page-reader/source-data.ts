// A reading link follows its self-refreshing page live (D-20261211-002): the
// bar opens the link's own stream (GET /pages/live/<token>, that page only,
// server/routes/published-page-link-live.ts) and, when the page refreshed
// itself, reads its stored last data (GET /pages/data/<token>) and hands it
// to the page's frame, whose data bridge takes it in place
// (sagax-artifact-data, the message the app's reader posts through the
// wrapper). The reader's own rights on the link, nothing more: the source
// never runs for it. Every stream open also catches up from the snapshot.
import { ARTIFACT_DATA_MESSAGE } from "../../shared/artifacts";
import { PAGE_LINK_DATA_PREFIX, PAGE_LINK_LIVE_PREFIX, type ReaderBoot } from "../../shared/page-reader";
import { readerApi } from "./api";
import { viewToken } from "./state";

/** The stored last data as the link's data route answers it, or null. Pure. */
export function parseLinkData(body: unknown): { value: unknown; at: number | null } | null {
  if (!body || typeof body !== "object" || Array.isArray(body) || !("value" in body)) return null;
  const at = (body as { at?: unknown }).at;
  return { value: (body as { value: unknown }).value, at: typeof at === "number" && Number.isFinite(at) ? at : null };
}

/** Whether a frame of the link's stream says the page has new data. Pure. */
export function linkDataChanged(raw: string): boolean {
  try {
    const frame = JSON.parse(raw) as { change?: unknown } | null;
    return Boolean(frame && frame.change === "data");
  } catch {
    return false;
  }
}

export function followSourceData(frame: HTMLIFrameElement | null, boot: ReaderBoot | null, open: (url: string) => Pick<EventSource, "addEventListener" | "close"> = (url) => new EventSource(url)): () => void {
  const token = viewToken(location.pathname);
  if (!frame || !token || boot?.refreshes !== true) return () => undefined;
  let asked = 0;
  let stopped = false;
  let ready = document.readyState === "complete";
  let snapshot: ReturnType<typeof parseLinkData> = null;
  let delivered: ReturnType<typeof parseLinkData> = null;
  const deliver = () => {
    if (!ready || !snapshot || delivered === snapshot || !frame.contentWindow) return;
    frame.contentWindow.postMessage({ type: ARTIFACT_DATA_MESSAGE, data: snapshot.value, at: snapshot.at }, "*");
    delivered = snapshot;
  };
  const frameLoaded = () => {
    ready = true;
    delivered = null;
    deliver();
  };
  const documentLoaded = () => {
    ready = true;
    deliver();
  };
  frame.addEventListener("load", frameLoaded);
  // The frame can have loaded before this module, while the wrapper is still loading.
  window.addEventListener("load", documentLoaded, { once: true });

  const read = async () => {
    const ticket = ++asked;
    try {
      const data = parseLinkData(await readerApi<unknown>(`${PAGE_LINK_DATA_PREFIX}${token}`));
      if (stopped || !data || ticket !== asked) return;
      snapshot = data;
      deliver();
    } catch { /* the page keeps what it shows */ }
  };
  const stream = open(`${PAGE_LINK_LIVE_PREFIX}${token}`);
  stream.addEventListener("open", () => { void read(); });
  stream.addEventListener("page.changed", (event) => {
    if (linkDataChanged(String((event as MessageEvent<string>).data))) void read();
  });
  return () => {
    stopped = true;
    stream.close();
    frame.removeEventListener("load", frameLoaded);
    window.removeEventListener("load", documentLoaded);
  };
}
