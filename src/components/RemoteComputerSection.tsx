import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { pairingInputProblemText, pairingLockedText } from "@/lib/pairing-input-text";
import { readPairingInput, type PairingInputProblem } from "../../shared/pairing-code";
import { settingsSectionLabel } from "@/lib/settings-link";
import { Laptop, Loader2, Unplug } from "lucide-react";
import { Card, FIELD, PILL, PillSelect, PRIMARY_PILL } from "./SettingsPrimitives";

const inputClass = FIELD;

function errorText(error: unknown): string {
  const stripped = String((error as { message?: string })?.message ?? error).replace(
    /^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/,
    "",
  );
  // The other computer locked this one out for a moment (upstream 4760):
  // electron/desktop-companion-client.mjs hands over when it ends.
  const locked = /^pairing_locked:(\d+)$/.exec(stripped);
  if (locked) return pairingLockedText(Number(locked[1]));
  return readableError(stripped);
}

/** What the companion code box can send: the other computer's 12-character
 * code, or the six digits an older computer shows; otherwise why not. */
export function companionCodeProblem(code: string): PairingInputProblem | null {
  const read = readPairingInput(code);
  return read.kind === "code" || read.kind === "six_digits" ? null : read.kind === "credential" ? "incomplete" : read.kind;
}

export function isServerPairingLink(input: string): boolean {
  const link = input.trim();
  if (!/^https:\/\//i.test(link) || /[\s\\]/.test(link)) return false;
  try {
    const url = new URL(link);
    const code = /(?:^|[#&])code=([^&]+)/.exec(url.hash)?.[1];
    return url.protocol === "https:" && !url.username && !url.password && !url.search
      && (url.pathname === "/pair" || url.pathname === "/pair/")
      && Boolean(code && decodeURIComponent(code).trim());
  } catch {
    return false;
  }
}

/** `embedded`: the "Another computer" method of Settings > Organization's
 * one "Connect to a server" card (2026-10-14): the pairing form only, with
 * no card and no server choice (a server link is that card's own method).
 * Standalone, it is the card that shows the active connection and its
 * Disconnect. */
export function RemoteComputerSection({ embedded = false }: { embedded?: boolean } = {}) {
  const bridge = window.ogb?.remoteClient;
  const environments = embedded ? undefined : window.ogb?.environments;
  const [state, setState] = useState<DesktopRemoteClientState>({ active: bridge?.active === true });
  const [connection, setConnection] = useState<"server" | "companion">(environments ? "server" : "companion");
  const [serverLink, setServerLink] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const serverMode = Boolean(environments) && connection === "server";

  const aliveRef = useRef(true);
  const refreshState = useCallback(() => {
    // Pairing and disconnecting change connection state off the render path;
    // the bridge's own snapshot is the source of truth, so re-read it after
    // every transition instead of trusting the action's return value.
    void bridge?.state().then((next) => {
      if (aliveRef.current) setState(next);
    }).catch(() => {});
  }, [bridge]);

  useEffect(() => {
    aliveRef.current = true;
    refreshState();
    return () => {
      aliveRef.current = false;
    };
  }, [refreshState]);

  const pair = async () => {
    if (pending.current || (!bridge && !environments)) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      if (serverMode && environments) {
        if (!isServerPairingLink(serverLink)) throw new Error(t("remote.client.server.invalidLink"));
        await environments.addFromLink(serverLink.trim());
        refreshState();
      } else if (bridge) {
        const problem = companionCodeProblem(code);
        if (problem) throw new Error(pairingInputProblemText(problem));
        await bridge.pair(endpoint, code);
        refreshState();
      }
    } catch (nextError) {
      setError(errorText(nextError));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (!bridge || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await bridge.disconnect();
      refreshState();
    } catch (nextError) {
      setError(errorText(nextError));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  function form() {
    return (
        <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void pair(); }}>
          {environments && bridge ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] leading-[18px] text-ink">{t("remote.client.connectionType")}</span>
              <PillSelect<"server" | "companion">
                ariaLabel={t("remote.client.connectionType")}
                value={connection}
                disabled={busy}
                onChange={(next) => {
                  setConnection(next);
                  setError("");
                }}
                options={[
                  { value: "server", label: t("remote.client.server.option") },
                  { value: "companion", label: t("remote.client.companion.option") },
                ]}
              />
            </div>
          ) : null}
          {serverMode ? (
            <>
              <p className="text-[12.5px] leading-relaxed text-ink-secondary">
                {t("remote.client.server.hint")}
              </p>
              <code className="select-all rounded-lg bg-inset px-3 py-2 text-[12px] text-ink">
                pnpm omb pair --client
              </code>
              <label className="flex flex-col gap-1.5 text-[12px] text-ink-secondary">
                {t("remote.client.server.pairingLink")}
                <input
                  value={serverLink}
                  onChange={(event) => setServerLink(event.target.value)}
                  placeholder="https://bots.example.com/pair#code=XXXX-XXXX-XXXX"
                  disabled={busy}
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  className={inputClass}
                />
              </label>
              <p className="text-[11.5px] leading-relaxed text-ink-secondary">
                {t("remote.client.server.domainHint")}
              </p>
            </>
          ) : (
            <>
              <p className="text-[12.5px] leading-relaxed text-ink-secondary">
                {t("remote.client.companion.hint", { settings: settingsSectionLabel("companion") })}
              </p>
              <label className="flex flex-col gap-1.5 text-[12px] text-ink-secondary">
                {t("remote.client.companion.address")}
                <input
                  value={endpoint}
                  onChange={(event) => setEndpoint(event.target.value)}
                  placeholder="computer.tailnet.ts.net"
                  disabled={busy}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-[12px] text-ink-secondary">
                {t("remote.client.companion.code")}
                <input
                  value={code}
                  onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 14))}
                  placeholder="XXXX-XXXX-XXXX"
                  disabled={busy}
                  autoCapitalize="characters"
                  autoComplete="one-time-code"
                  className={`${inputClass} max-w-56 font-mono tracking-[0.2em]`}
                />
              </label>
            </>
          )}
          {error ? <p role="alert" className="text-[12.5px] text-danger">{error}</p> : null}
          <button
            type="submit"
            disabled={busy || (serverMode ? !serverLink.trim() : endpoint.trim() === "" || code.trim() === "")}
            className={`${PRIMARY_PILL} inline-flex w-fit items-center gap-1.5`}
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Laptop size={13} />}
            {serverMode ? t("remote.client.server.connect") : t("remote.client.pair")}
          </button>
          <p className="text-[11.5px] leading-relaxed text-ink-secondary">
            {serverMode ? t("remote.client.server.switchNote") : t("remote.client.restartNote")}
          </p>
        </form>
    );
  }

  if (embedded && !state.active) return form();
  return (
    <Card
      collapsible
      cardId="organization.remote"
      defaultOpen={Boolean(bridge || environments)}
      title={state.active ? t("remote.client.active") : t("remote.client.idle")}
      subtitle={t("remote.client.subtitle")}
      summary={!bridge && !environments
        ? t("settings.card.desktopOnly")
        : state.active
          ? state.serverName || state.endpoint || t("remote.client.fallbackName")
          : t("settings.card.notConnected")}
    >
      {!bridge && !environments ? (
        <p className="text-[13px] text-ink-secondary">{t("remote.client.desktopOnly")}</p>
      ) : state.active ? (
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-2">
            <Laptop size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-secondary" />
            <div className="min-w-0">
              <div className="text-[13px] leading-[18px] text-ink">
                {t("remote.client.connected", { name: state.serverName || t("remote.client.fallbackName") })}
              </div>
              <div className="mt-1 break-all text-[12px] text-ink-secondary">{state.endpoint}</div>
            </div>
          </div>
          <p className="text-[12.5px] leading-relaxed text-ink-secondary">
            {t("remote.client.mode")}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void disconnect()}
            className={`${PILL} inline-flex w-fit items-center gap-1.5 text-danger`}
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Unplug size={13} />}
            {t("remote.client.disconnect")}
          </button>
        </div>
      ) : form()}
      {state.active && error ? <p role="alert" className="mt-3 text-[12.5px] text-danger">{error}</p> : null}
    </Card>
  );
}
