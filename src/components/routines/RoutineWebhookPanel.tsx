// A webhook routine's own webhook, where the routine is (2026-10-29): its
// address, its key and the Authorization header, each masked with Show and
// Copy, a curl example in one click, and Regenerate. The key is never kept:
// it shows in memory after a reveal or a regeneration (the same routes the
// Automations panel uses), and the masked last four characters otherwise.
// A routine saved without its webhook (made before 0.8.17) gets one here.
import { useEffect, useRef, useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { Check, Copy, Eye, EyeOff, Loader2, RotateCw, Terminal, Webhook } from "lucide-react";
import { cn } from "@/lib/cn";
import { copyText, useCopyFeedback } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import type { Routine } from "@/lib/routines";
import type { WebhookCredential, WebhookTrigger } from "@/lib/webhooks";
import { api, type Bot } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { canManageBotWebhooks } from "@/components/bot-settings/BotWebhooks";
import { maskedToken, statusFor } from "@/components/WebhooksPanel";
import { whenLabel } from "@/lib/schedule-label";
import { readableError } from "@/lib/plain-error";

// 2026-11-03 (JC, Grok Bot's routine panel): one row per value, a muted
// label at the left ("POST to", "key", "header") and the value in a quiet
// field with its reveal and copy buttons inside, then one hint line.
const ROW = "flex min-w-0 items-center gap-3";
const LABEL = "w-[72px] shrink-0 whitespace-nowrap text-[13px] leading-5 text-ink-secondary";
const FIELD = "flex h-8 min-w-0 flex-1 items-center gap-0.5 rounded-lg bg-inset pl-2.5 pr-1";
const VALUE = "min-w-0 flex-1 truncate font-mono text-[12px] text-ink";
const ICON = "flex size-6 shrink-0 items-center justify-center rounded-md text-ink-tertiary hover:bg-hover hover:text-ink disabled:opacity-40";
const TEXT_ACTION = "inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12.5px] font-medium text-ink-secondary hover:bg-hover hover:text-ink disabled:opacity-50";

/** The address a delivery posts to (server/triggers/webhook-ingress.ts). */
export function routineWebhookUrl(baseUrl: string | undefined, webhook: Pick<WebhookTrigger, "endpointId">): string {
  return `${(baseUrl ?? "").replace(/\/$/, "")}/hooks/${webhook.endpointId}`;
}

/** The curl example: with the key when it is on screen, else a stand-in. */
export function routineWebhookCurl(url: string, token: string | undefined): string {
  return `curl -X POST ${url} -H "Authorization: Bearer ${token ?? "<key>"}" -H "Content-Type: application/json" -d '{"text":"hello"}'`;
}

export function routineWebhookFor(webhooks: WebhookTrigger[], routineId: string | undefined): WebhookTrigger | undefined {
  return routineId ? webhooks.find((webhook) => webhook.routineId === routineId) : undefined;
}

/** The address's Copy on the routine page's webhook line (#4357): the same
 * address the panel's "POST to" copies, without opening the panel. */
export function RoutineWebhookCopyButton({ routine, className }: { routine: Routine; className?: string }) {
  const state = useStoreFields("webhooks", "webhookIngress");
  const webhook = routineWebhookFor(state.webhooks, routine.id);
  const url = webhook ? routineWebhookUrl(state.webhookIngress?.baseUrl, webhook) : "";
  const { state: result, copy } = useCopyFeedback(url);
  if (!webhook) return null;
  return <button type="button" data-routine-webhook-copy="" onClick={copy} aria-label={t("routineWebhook.copyUrl")} title={result === "failed" ? t("common.copyFailed") : url} className={cn(TEXT_ACTION, "shrink-0", className, result === "failed" && "text-danger")}>
    {result === "copied" ? <Check size={13} className="text-accent" aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}{t("chat.copy")}
  </button>;
}

export function RoutineWebhookPanel({ routine, bot }: { routine?: Routine; bot?: Bot }) {
  const confirm = useConfirm();
  const state = useStoreFields("webhooks", "config", "webhookIngress");
  const dispatch = useStoreDispatch();
  const webhook = routineWebhookFor(state.webhooks, routine?.id);
  const [credential, setCredential] = useState<WebhookCredential | null>(null);
  const [shown, setShown] = useState(false);
  const [working, setWorking] = useState<"" | "reveal" | "rotate" | "create">("");
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");
  // The Copy mark clears itself after a moment; the timer goes with the panel,
  // so it never sets state after an unmount (a closed panel, a test's teardown).
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(copiedTimer.current);
    };
  }, []);
  const manage = bot ? canManageBotWebhooks(state.config, bot) : false;

  if (!routine) {
    return <p data-routine-webhook="new" className="rounded-xl border border-dashed border-hairline/60 px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-secondary">{t("routineWebhook.afterSave")}</p>;
  }

  const copy = async (kind: string, text: string) => {
    setError("");
    if (await copyText(text) !== "copied") { setError(t("common.copyFailed")); return; }
    if (!mounted.current) return;
    setCopied(kind);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied((current) => (current === kind ? "" : current)), 1_600);
  };

  const fetchKey = async (rotate: boolean): Promise<string | undefined> => {
    if (!webhook) return undefined;
    if (rotate && !(await confirm({ title: t("webhooks.confirmRotate"), confirmLabel: t("common.confirm"), tone: "danger" }))) return undefined;
    setWorking(rotate ? "rotate" : "reveal");
    setError("");
    try {
      const response = await api(`/api/webhooks/${webhook.id}/${rotate ? "rotate" : "reveal"}`, { method: "POST" }) as { webhook: WebhookTrigger; credential: WebhookCredential };
      dispatch({ type: "webhookPatched", webhook: response.webhook });
      setCredential(response.credential);
      setShown(true);
      return response.credential.token;
    } catch (cause) {
      setError(readableError(cause));
      return undefined;
    } finally {
      setWorking("");
    }
  };

  const create = async () => {
    setWorking("create");
    setError("");
    try {
      // Saving the routine as a webhook routine attaches its webhook.
      const response = await api(`/api/routines/${routine.id}`, { method: "PATCH", body: JSON.stringify({ schedule: { type: "webhook" } }) });
      dispatch({ type: "routinePatched", routine: response.routine });
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setWorking("");
    }
  };

  if (!webhook) {
    return <div data-routine-webhook="missing" className="space-y-2 rounded-xl border border-hairline/40 bg-inset/30 px-3 py-2.5">
      <p className="text-[11.5px] leading-relaxed text-ink-secondary">{t("routineWebhook.missing")}</p>
      {manage && <button type="button" onClick={() => void create()} disabled={working !== ""} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-[12.5px] font-medium text-ink hover:bg-raised disabled:opacity-50">{working === "create" ? <Loader2 size={13} className="animate-spin" /> : <Webhook size={13} />}{t("routineWebhook.create")}</button>}
      {error && <p role="alert" className="text-[11.5px] text-danger">{error}</p>}
    </div>;
  }

  const url = routineWebhookUrl(state.webhookIngress?.baseUrl, webhook);
  const token = credential?.token;
  const keyText = shown && token ? token : maskedToken(webhook);
  const header = `Authorization: Bearer ${keyText}`;
  const status = statusFor(webhook);
  // Show: the key waiting from creation is handed over once; any other
  // way to see a key is a new key (the old one stops at once).
  const show = () => {
    if (token) { setShown((open) => !open); return; }
    void fetchKey(!webhook.tokenPending);
  };
  // Copy with the key not on screen shows it first (the same rule as Show).
  const copySecret = async (kind: "key" | "header") => {
    const secret = token ?? await fetchKey(!webhook.tokenPending);
    if (secret) await copy(kind, kind === "key" ? secret : `Authorization: Bearer ${secret}`);
  };
  const copyIcon = (kind: string) => copied === kind ? <Check size={13} className="text-accent" /> : <Copy size={13} />;
  const eye = (row: string) => manage && (
    <button type="button" data-show-key={row} onClick={show} disabled={working !== ""} aria-pressed={shown && Boolean(token)} aria-label={shown && token ? t("routineWebhook.hide") : t("routineWebhook.show")} title={shown && token ? t("routineWebhook.hide") : webhook.tokenPending ? t("routineWebhook.show") : t("routineWebhook.showRotates")} className={ICON}>
      {working === "reveal" ? <Loader2 size={13} className="animate-spin" /> : shown && token ? <EyeOff size={13} /> : <Eye size={13} />}
    </button>
  );

  return <div data-routine-webhook={webhook.id} className="space-y-2">
    <div className={ROW}>
      <span className={LABEL}>{t("routineWebhook.postTo")}</span>
      <span className={FIELD}>
        <span data-webhook-url className={VALUE} title={url}>{url}</span>
        <button type="button" data-copy="url" onClick={() => void copy("url", url)} aria-label={t("routineWebhook.copyUrl")} title={t("routineWebhook.copyUrl")} className={ICON}>{copyIcon("url")}</button>
      </span>
    </div>
    <div className={ROW}>
      <span className={LABEL}>{t("routineWebhook.key")}</span>
      <span className={FIELD}>
        <span data-webhook-key className={VALUE}>{keyText}</span>
        {eye("key")}
        {manage && <button type="button" data-copy="key" onClick={() => void copySecret("key")} disabled={working !== ""} aria-label={t("routineWebhook.copyKey")} title={t("routineWebhook.copyKey")} className={ICON}>{copyIcon("key")}</button>}
      </span>
    </div>
    <div className={ROW}>
      <span className={LABEL}>{t("routineWebhook.header")}</span>
      <span className={FIELD}>
        <span data-webhook-header className={VALUE}>{header}</span>
        {eye("header")}
        {manage && <button type="button" data-copy="header" onClick={() => void copySecret("header")} disabled={working !== ""} aria-label={t("routineWebhook.copyHeader")} title={t("routineWebhook.copyHeader")} className={ICON}>{copyIcon("header")}</button>}
      </span>
    </div>
    <p data-webhook-hint className="pt-0.5 text-[12px] leading-[17px] text-ink-tertiary">{t("routineWebhook.hint")}</p>
    <div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-[12px] text-ink-tertiary">
      <span className={cn("inline-flex items-center gap-1.5 pr-1 font-medium", status.tone)}><span aria-hidden="true" className={cn("size-1.5 rounded-full", status.dot)} />{status.label}</span>
      <span>· {t("routineWebhook.deliveries", { count: webhook.deliveryCount })}</span>
      {webhook.lastReceivedAt && <span>· {t("routineWebhook.last", { when: whenLabel(webhook.lastReceivedAt) })}</span>}
    </div>
    <div className="-ml-1.5 flex flex-wrap items-center gap-1">
      <button type="button" data-copy-curl onClick={() => void copy("curl", routineWebhookCurl(url, token))} title={token ? undefined : t("routineWebhook.curlNote")} className={TEXT_ACTION}>
        {copied === "curl" ? <Check size={13} className="text-accent" /> : <Terminal size={13} />}{t("routineWebhook.copyCurl")}
      </button>
      {manage && <button type="button" data-rotate-key onClick={() => void fetchKey(true)} disabled={working !== ""} className={TEXT_ACTION}>
        {working === "rotate" ? <Loader2 size={13} className="animate-spin" /> : <RotateCw size={13} />}{t("routineWebhook.rotate")}
      </button>}
    </div>
    {state.webhookIngress && !state.webhookIngress.available && <p role="alert" className="text-[11.5px] text-danger">{t("botWebhooks.receiverDown")}</p>}
    {error && <p role="alert" className="text-[11.5px] text-danger">{error}</p>}
  </div>;
}
