// Which page opened a JavaScript dialog (#9885). The engine's stream says
// nothing of dialogs and its `dialog status` names no page, so the live view
// listens to the browser's own DevTools events.
import { connectCdp, isLocalDevtoolsUrl, type Cdp } from "../browser-sites.ts";

export interface PageDialogWatch {
  /** The engine's stream server, on this machine. */
  port: number;
  signal: AbortSignal;
  /** The address of the frame that opened a dialog, as the browser has it. */
  onDialog: (url: string) => void;
  /** That dialog has ended. Closing the DevTools socket before this dismisses it. */
  onDialogClosed?: () => void;
  /** The connection ended: that browser is gone, or was relaunched. */
  onClosed?: () => void;
  connect?: typeof connectCdp;
}

/** Attaches to every page of the browser and reports each dialog. Returns the
 * connection for the caller to close, or nothing when there is none to make. */
export async function watchPageDialogs({ port, signal, onDialog, onDialogClosed, onClosed, connect = connectCdp }: PageDialogWatch): Promise<Cdp | undefined> {
  // The stream's own relay, as input uses: no second engine process.
  const origin = `http://127.0.0.1:${port}`;
  const response = await fetch(`${origin}/api/command`, { method: "POST", redirect: "error",
    headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ action: "cdp_url" }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]) });
  const answer = await response.json() as { data?: { cdpUrl?: unknown } } | null;
  const url = answer?.data?.cdpUrl;
  if (!isLocalDevtoolsUrl(url) || signal.aborted) return undefined;
  let cdp: Cdp | undefined;
  cdp = await connect(url, 10_000, (method, params) => {
    if (method === "Page.javascriptDialogOpening") {
      if (typeof params.url === "string") onDialog(params.url);
      return;
    }
    if (method === "Page.javascriptDialogClosed") { onDialogClosed?.(); return; }
    if (method !== "Target.targetCreated") return;
    const target = params.targetInfo as { type?: unknown; targetId?: unknown } | undefined;
    if (target?.type !== "page" || typeof target.targetId !== "string") return;
    // Best effort: a tab that closes meanwhile has nothing left to say.
    void cdp?.send("Target.attachToTarget", { targetId: target.targetId, flatten: true })
      .then((attached) => typeof attached.sessionId === "string" ? cdp?.send("Page.enable", {}, attached.sessionId) : undefined)
      .catch(() => undefined);
  }, onClosed);
  // Discovery also reports the tabs already open.
  try { await cdp.send("Target.setDiscoverTargets", { discover: true }); }
  catch (error) { cdp.close(); throw error; }
  return cdp;
}
