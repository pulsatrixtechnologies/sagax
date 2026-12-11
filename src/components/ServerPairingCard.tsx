// The one-time pairing code of a server (POST /api/auth/pairing): the "Pairing
// code" way to add a device on the Devices page (Settings > Permissions > My devices,
// #6086), with a QR for the phone app or a link and a code for another client
// (an MCP client, a command-line client, a second desktop app). It is the form
// alone: the devices that hold a session are rows of the page's one device list
// (src/components/remote-session/useMyDeviceRows.ts), never a list of its own.
import { useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";

import { t } from "@/lib/i18n";
import { copyText, type CopyFeedback } from "@/lib/copy-text";
import { api } from "@/state/store";
import { revealPhonePairing } from "../lib/phone-pairing";
import { phoneAppAcceptsLink } from "../../shared/pairing-link";
import { readableError } from "@/lib/plain-error";
import { brand } from "@/lib/brand";
import { pairingCodeShown, type PairingCodeAccess } from "./usePairingCodeAccess";

/** What the server hands out for a new device (POST /api/auth/pairing). */
export interface PairingOffer {
  id: string;
  code: string;
  expiresAt: number;
  url: string | null;
  hint: string | null;
  /** False when this server has no phone key, so a paired phone cannot enter secrets here. Absent on older servers. */
  phoneSecrets?: boolean;
}

/** The line a pairing code shows when the phone will not be able to enter secrets on this server. */
export function phoneSecretNote(offer: Pick<PairingOffer, "phoneSecrets">): string | null {
  return offer.phoneSecrets === false ? t("remote.serverPairing.noPhoneSecrets") : null;
}

export function minutesLeft(expiresAt: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((expiresAt - now) / 60_000));
}

/** The address in a phone pairing link the phone app refuses (plain http to a Tailscale IP, a bare machine name or a
 * `.home.arpa` name), so no phone QR is shown for it; null when the app takes the link or there is none. */
export function phoneRefusedHost(url: string | null): string | null {
  if (!url || phoneAppAcceptsLink(url)) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

const button = "ui-button ui-button-primary";
const quiet = "ui-button";

/** Drawn only where a code can be made: for a session that may pair, on a
 * server that hands codes out (`access`, usePairingCodeAccess); anywhere else
 * it is nothing, and the page does not offer the choice. On a personal home
 * (`cloudHome`) every device paired is one of the owner's own, with full
 * access: no chat-only choice, and one line saying why. `focusRequest` counts
 * up when a pairing request opened the page: the form scrolls into view with
 * focus on Create pairing code. */
export function ServerPairingCard({ access, cloudHome = false, focusRequest = 0 }: { access: PairingCodeAccess; cloudHome?: boolean; focusRequest?: number }) {
  const [scope, setScope] = useState<"admin" | "client">("admin");
  const [offer, setOffer] = useState<PairingOffer | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<CopyFeedback>("idle");
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const root = useRef<HTMLDivElement>(null);
  const revealed = useRef(0);
  const shown = pairingCodeShown(access);

  // The form is drawn once the server said who is asking; reveal it then,
  // once per request. Any other Settings navigation ends the request (0).
  useEffect(() => {
    if (!focusRequest) revealed.current = 0;
    else if (revealed.current !== focusRequest && revealPhonePairing(root.current)) revealed.current = focusRequest;
  }, [focusRequest, shown]);

  useEffect(() => {
    if (!offer) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [offer]);

  if (!shown) return null;
  const expired = offer ? offer.expiresAt <= now : false;
  const secretNote = offer ? phoneSecretNote(offer) : null;

  async function create() {
    setBusy(true);
    setError(null);
    setCopied("idle");
    try {
      const body: PairingOffer = await api("/api/auth/pairing", { method: "POST", body: JSON.stringify({ scopes: scope === "admin" || cloudHome ? ["admin", "client"] : ["client"] }) });
      setOffer(body);
      setNow(Date.now());
    } catch (e) {
      setError(t("remote.serverPairing.error", { error: readableError(e) }));
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!offer?.url) return;
    const result = await copyText(offer.url);
    if (result !== "empty") setCopied(result);
  }

  return (
    <div ref={root} tabIndex={-1} data-phone-pairing="server" className="scroll-mt-4 rounded-xl focus:outline-none">
      {cloudHome ? <p data-server-pairing-personal className="text-[13px] text-ink-secondary">{t("remote.serverPairing.cloudPersonal")}</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {cloudHome ? null : <>
          <label className="flex items-center gap-1.5 text-[13px] text-ink">
            <input type="radio" name="server-pairing-scope" checked={scope === "admin"} onChange={() => setScope("admin")} />
            {t("remote.serverPairing.scope.admin")}
          </label>
          <label className="flex items-center gap-1.5 text-[13px] text-ink">
            <input type="radio" name="server-pairing-scope" checked={scope === "client"} onChange={() => setScope("client")} />
            {t("remote.serverPairing.scope.client")}
          </label>
        </>}
        <button type="button" data-phone-pairing-action onClick={() => void create()} disabled={busy} className={button}>
          {busy ? t("remote.serverPairing.creating") : t("remote.serverPairing.create")}
        </button>
      </div>
      {offer ? (
        <div className="mt-4 rounded-lg border border-hairline/40 bg-inset p-4">
          {expired ? (
            <p className="text-[13px] text-ink-secondary">{t("remote.serverPairing.expired")}</p>
          ) : <PairingOfferView offer={offer} now={now} secretNote={secretNote} copied={copied} onCopy={() => void copyLink()} />}
        </div>
      ) : null}
      {error ? <p className="mt-3 text-[13px] text-danger">{error}</p> : null}
    </div>
  );
}

/** A live code: the QR the phone app scans (none for an address it refuses,
 * which is named instead), the code, how long it lasts, and the link. */
function PairingOfferView({ offer, now, secretNote, copied, onCopy }: { offer: PairingOffer; now: number; secretNote: string | null; copied: CopyFeedback; onCopy: () => void }) {
  const refusedHost = phoneRefusedHost(offer.url);
  const phoneUrl = refusedHost ? null : offer.url;
  return (
    <div className="flex flex-wrap items-start gap-5">
      {phoneUrl ? (
        <div className="rounded-md bg-white p-2">
          <QRCodeSVG value={phoneUrl} size={160} level="M" bgColor="#ffffff" fgColor="#111111" />
        </div>
      ) : null}
      <div className="min-w-[200px] flex-1">
        <div className="font-mono text-[18px] tracking-[0.14em] text-ink">{offer.code}</div>
        <div className="mt-1 text-[12.5px] text-ink-secondary">{t("remote.serverPairing.expires", { minutes: minutesLeft(offer.expiresAt, now) })}</div>
        {refusedHost ? (
          <p data-pair-app-refuses="" className="mt-3 text-[12.5px] text-ink-secondary">{t("phone.code.appRefusesAddress", { app: brand().name, host: refusedHost })}</p>
        ) : phoneUrl ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code className="break-all text-[12px] text-ink-secondary">{phoneUrl}</code>
            <button type="button" onClick={onCopy} className={quiet}>
              {t(copied === "copied" ? "remote.serverPairing.copied" : copied === "failed" ? "common.copyFailed" : "remote.serverPairing.copyLink")}
            </button>
          </div>
        ) : (
          <p className="mt-3 text-[12.5px] text-ink-secondary">{offer.hint ?? t("remote.serverPairing.noLink")}</p>
        )}
        {secretNote ? (
          <p data-pair-no-phone-secrets="" className="mt-3 text-[12.5px] text-ink-secondary">{secretNote}</p>
        ) : null}
      </div>
    </div>
  );
}
