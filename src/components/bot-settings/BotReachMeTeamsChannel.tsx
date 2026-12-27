// The Teams channel part of Reach me: the webhook address of a channel the
// person chose. A wrong address is said as soon as it is pasted or left, and
// Connect sends the channel a confirmation, so a dead one is said right away.
// The address is write only: once saved it is never shown again.
import { useEffect, useRef, useState } from "react";

import { checkTeamsWebhookUrl } from "../../../shared/teams-webhook";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";

const inputCls = "min-h-8 min-w-0 rounded-lg border border-hairline/40 bg-inset px-2.5 py-1.5 text-[13px] text-ink focus:border-focus";
const buttonCls = "shrink-0 rounded-lg border border-hairline/50 px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-raised disabled:opacity-40";

export type ReachTeamsChannelResult = { ok: true } | { ok: false; error: string; code?: string };

/** The catalog's sentence for a refusal the server or this page named. */
export function teamsChannelRefusal(code: string | undefined, fallback: string): string {
  return code ? t(`botPanel.reachMe.teamschannel.refused.${code}` as LocaleKey) : fallback;
}

export function ReachTeamsChannelSetup({ connected, busy, onConnect, onDisconnect, initialAddress = "" }: {
  connected: boolean;
  busy: boolean;
  onConnect: (address: string) => Promise<ReachTeamsChannelResult>;
  onDisconnect: () => Promise<unknown>;
  initialAddress?: string;
}) {
  const [address, setAddress] = useState(initialAddress);
  const [checked, setChecked] = useState(Boolean(initialAddress));
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | undefined>();
  // The pressed button is disabled or replaced: move the focus to what took
  // its place, so it never falls out of the window.
  const field = useRef<HTMLInputElement>(null);
  const disconnectButton = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<"field" | "disconnect" | null>(null);
  useEffect(() => {
    if (!focusNext.current || sending) return;
    const target = focusNext.current === "field" ? field.current : disconnectButton.current;
    if (!target) return;
    target.focus();
    focusNext.current = null;
  }, [connected, sending]);
  if (connected) {
    return (
      <div className="flex items-center justify-between gap-2 text-[12px] text-ink-secondary">
        <span data-reach-teams-channel-connected="">{t("botPanel.reachMe.teamschannel.connected")}</span>
        <button ref={disconnectButton} type="button" data-reach-teams-channel-disconnect="" className={buttonCls} disabled={busy} onClick={() => { focusNext.current = "field"; void onDisconnect(); }}>{t("botPanel.reachMe.teamschannel.disconnect")}</button>
      </div>
    );
  }
  const check = address.trim() ? checkTeamsWebhookUrl(address) : null;
  const error = refused ?? (checked && check && !check.ok ? teamsChannelRefusal(check.reason, "") : undefined);
  const connect = async () => {
    setChecked(true);
    if (!check?.ok || sending || busy) return;
    setSending(true);
    const result = await onConnect(address);
    focusNext.current = result.ok ? "disconnect" : "field";
    setSending(false);
    if (result.ok) setAddress("");
    else setRefused(teamsChannelRefusal(result.code, result.error));
  };
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[12px] leading-4 text-ink-secondary">{t("botPanel.reachMe.teamschannel.steps")}</p>
      <div className="flex gap-2">
        <input
          ref={field}
          className={cn(inputCls, "flex-1")}
          value={address}
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          placeholder={t("botPanel.reachMe.teamschannel.placeholder")}
          aria-label={t("botPanel.reachMe.teamschannel.address")}
          onChange={(event) => { setAddress(event.target.value); setRefused(undefined); }}
          onPaste={() => setChecked(true)}
          onBlur={() => setChecked(true)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void connect();
          }}
        />
        <button type="button" data-reach-teams-channel-connect="" className={buttonCls} disabled={busy || sending || !address.trim()} onClick={() => void connect()}>{t("botPanel.reachMe.teamschannel.connect")}</button>
      </div>
      {error && <p role="alert" className="text-[12px] leading-4 text-danger">{error}</p>}
    </div>
  );
}
