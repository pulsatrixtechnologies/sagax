// Connect apps > Mac > Messages: setup for iMessage/SMS on this Mac.
// Structure matches Grok Bot's Mac Messages surface; Sagax words and mascot.
import { useCallback, useEffect, useState } from "react";
import { Loader2, RotateCw } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import {
  askMessagesAutomation,
  automationAction,
  loadMessagesSetup,
  openMessagesPermissionPane,
  permissionTone,
  setMessagesEnabled,
  testMessagesSetup,
  type MessagesSetupStatus,
  type MessagesSetupTestResult,
} from "@/lib/mac-messages-setup";
import { attachMessagesActions, openMacAppPermissionPane } from "@/lib/mac-apps-setup";
import { messagesStepState } from "../../../shared/mac-messages-setup.ts";
import { macAppDetailActions, type MacAppPermissionNeed } from "../../../shared/mac-apps-setup.ts";
import { PluginPageHeader } from "./PluginParts";
import { MacAppActionList, MacAppGrantAdds, macAppActionText, macAppPermissionCopy } from "./MacAppSetupView";
import { MacAccessRow, MacAppHead, MacCard, MacRow, macPill } from "./MacAppPageParts";
import type { Crumb } from "../Breadcrumb";

type Props = {
  onBack: () => void;
  trail: Crumb[];
};

function permissionLabel(state: string): string {
  if (state === "granted") return t("connectApps.mac.messages.perm.granted");
  if (state === "denied") return t("connectApps.mac.messages.perm.denied");
  if (state === "notAsked") return t("connectApps.mac.messages.perm.notAsked");
  if (state === "unsupported") return t("connectApps.mac.messages.perm.unsupported");
  return t("connectApps.mac.messages.perm.unknown");
}

export function MessagesSetupView({ onBack, trail }: Props) {
  const [status, setStatus] = useState<MessagesSetupStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"load" | "enable" | "test" | "open" | "ask" | null>("load");
  const [testError, setTestError] = useState<string | null>(null);
  const [test, setTest] = useState<MessagesSetupTestResult | null>(null);
  const [tested, setTested] = useState(false);
  const [testOk, setTestOk] = useState(false);
  // the small centred title once the head scrolled away
  const [scrolled, setScrolled] = useState(false);

  // Refresh after an action or on focus: a failure keeps the page and only
  // replaces a blank one by the readable error (never an unhandled reject).
  const withActions = useCallback(async (next: MessagesSetupStatus) => attachMessagesActions(next), []);

  const refresh = useCallback(async () => {
    try {
      const next = await withActions(await loadMessagesSetup());
      setStatus(next);
      return next;
    } catch (cause) {
      setStatus((current) => {
        if (!current) setError(readableError(cause));
        return current;
      });
      return null;
    }
  }, [withActions]);

  const load = useCallback(async () => {
    setBusy("load");
    setError(null);
    try {
      setStatus(await withActions(await loadMessagesSetup()));
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(null);
    }
  }, [withActions]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refresh]);

  const openPane = async (pane: "fullDiskAccess" | "automation") => {
    setBusy("open");
    setError(null);
    try {
      await openMessagesPermissionPane(pane);
      await refresh();
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(null);
    }
  };

  const openMacPane = async (pane: MacAppPermissionNeed) => {
    setBusy("open");
    setError(null);
    try {
      await openMacAppPermissionPane(pane);
      await refresh();
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(null);
    }
  };

  // "Ask for access": macOS shows its prompt naming Sagax; the status that
  // comes back holds the answer (granted, or denied for System Settings).
  const askAccess = async () => {
    setBusy("ask");
    setError(null);
    try {
      setStatus(await withActions(await askMessagesAutomation()));
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(null);
    }
  };

  const runTest = async () => {
    setBusy("test");
    setError(null);
    setTestError(null);
    try {
      const result = await testMessagesSetup();
      setTest(result);
      setTested(true);
      setTestOk(true);
      await refresh();
    } catch (cause) {
      setTested(true);
      setTestOk(false);
      // Shown under the test itself: a read error is not a permission refusal.
      setTestError(readableError(cause));
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (next: boolean) => {
    if (!status) return;
    setBusy("enable");
    setError(null);
    const previous = status.useMessages;
    setStatus({ ...status, useMessages: next });
    try {
      const saved = await setMessagesEnabled(next);
      setStatus(await withActions(saved.actions?.length ? saved : { ...saved, actions: status.actions }));
    } catch (cause) {
      setStatus({ ...status, useMessages: previous });
      setError(readableError(cause));
    } finally {
      setBusy(null);
    }
  };

  const permissions = status?.permissions ?? { fullDiskAccess: "unknown", automation: "unknown" };
  const useMessages = status?.useMessages === true;
  const detail = macAppDetailActions(status?.actions);
  const permissionNeeds: readonly MacAppPermissionNeed[] = detail ? detail.byNeed : ["fullDiskAccess", "automation"];
  const testState = messagesStepState({ step: "test", permissions, useMessages, tested, testOk });
  const enableState = messagesStepState({ step: "enable", permissions, useMessages, tested, testOk });

  const pill = macPill();
  const openButton = (attrs: Record<`data-${string}`, string>, onClick: () => void) => (
    // "Open settings", the reference's words; where it leads in its tooltip
    <button type="button" {...attrs} title={t("connectApps.mac.messages.openSettings")} disabled={busy !== null} onClick={onClick} className={pill}>
      {busy === "open" && <Loader2 size={13} className="animate-spin" />}
      {t("connectApps.mac.openSettings")}
    </button>
  );

  return (
    <>
      <PluginPageHeader title={t("connectApps.mac.messages.title")} trail={trail} onBack={onBack} stuckTitle={scrolled ? t("connectApps.mac.messages.rowTitle") : null} />
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-8 pt-1 sm:px-[34px]" data-messages-setup="" onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 64)}>
        {busy === "load" && !status && (
          <div className="flex items-center gap-2 text-[13px] text-ink-secondary">
            <Loader2 size={14} className="animate-spin" /> {t("connectApps.mac.messages.loading")}
          </div>
        )}

        {status && !status.available && (
          <div className="rounded-xl border-[0.5px] border-ink/10 bg-ink/[0.02] px-4 py-4" data-messages-setup-unavailable="">
            <p className="text-[14px] text-ink">{t("connectApps.mac.messages.unavailableTitle")}</p>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-secondary">
              {status.reason === "organization_server"
                ? t("connectApps.mac.messages.unavailableOrg")
                : status.reason === "not_darwin"
                  ? t("connectApps.mac.messages.unavailablePlatform")
                  : t("connectApps.mac.messages.unavailableGeneric")}
            </p>
            <p className="mt-3 text-[13px] leading-relaxed text-ink-secondary">{t("connectApps.mac.messages.useOnMac")}</p>
          </div>
        )}

        {status?.available && (
          <>
            <MacAppHead app="messages" intro={t("connectApps.mac.messages.intro")} label={t("connectApps.mac.messages.headline")} />

            <MacCard title={t("connectApps.mac.access")} note={t("connectApps.mac.messages.enableNote")}>
              <MacAccessRow enabled={useMessages} busy={busy === "enable"} onChange={(next) => void toggle(next)}
                help={t("connectApps.mac.messages.enableHelp")}
                actionLabel={t("connectApps.mac.messages.enable")}
                attrs={{ "data-messages-step": "enable", "data-messages-step-state": enableState }} />
            </MacCard>

            {(!detail || detail.offered.some((action) => macAppActionText(action.tool))) && (
              <MacCard title={t("connectApps.detail.tools")} attrs={{ "data-messages-setup-intro": "" }}>
                {detail ? <MacAppActionList actions={detail.offered} /> : (
                  <>
                    <MacRow label={t("connectApps.mac.messages.readTitle")} sub={t("connectApps.mac.messages.readBody")} />
                    <MacRow label={t("connectApps.mac.messages.sendTitle")} sub={t("connectApps.mac.messages.sendBody")} />
                  </>
                )}
              </MacCard>
            )}

            <MacCard title={t("connectApps.mac.messages.stepsTitle")} note={t("connectApps.mac.messages.stepsHelp")} attrs={{ "data-messages-setup-steps": "" }}>
              {permissionNeeds.map((need) => {
                const state = need === "fullDiskAccess" ? permissions.fullDiskAccess : need === "automation" ? permissions.automation : "unknown";
                const stepState = need === "fullDiskAccess" || need === "automation"
                  ? messagesStepState({ step: need, permissions, useMessages, tested, testOk })
                  : state === "granted" ? "done" as const : state === "denied" ? "blocked" as const : "todo" as const;
                const words = macAppPermissionCopy(need, "Messages", "messages");
                return (
                  <div key={need} data-messages-step={need} data-messages-step-state={stepState} className="py-1">
                    <MacRow label={words.title} title={words.body} sub={(
                      <span className={cn(permissionTone(state) === "ok" ? "text-success" : permissionTone(state) === "warn" ? "text-danger" : "text-ink-secondary")}>{permissionLabel(state)}</span>
                    )}>
                      {need === "fullDiskAccess" && state !== "granted" && openButton({ "data-messages-open-fda": "" }, () => void openPane("fullDiskAccess"))}
                      {need === "automation" && automationAction(state) === "ask" && (
                        <button type="button" data-messages-ask-automation disabled={busy !== null} onClick={() => void askAccess()} className={pill}>
                          {busy === "ask" && <Loader2 size={13} className="animate-spin" />}
                          {t("connectApps.mac.askAccess")}
                        </button>
                      )}
                      {need === "automation" && automationAction(state) === "openSettings" && openButton({ "data-messages-open-automation": "" }, () => void openPane("automation"))}
                      {need !== "fullDiskAccess" && need !== "automation" && state !== "granted" && state !== "unsupported" && openButton({ "data-mac-app-open-permission": need }, () => void openMacPane(need))}
                    </MacRow>
                    <p className="-mt-1 pb-1 text-[13px] leading-[18px] text-ink-secondary">{words.body}</p>
                    {need === "automation" && automationAction(state) === "ask" && <p className="pb-1 text-[13px] leading-[18px] text-ink-secondary">{t("connectApps.mac.askAccessHelp")}</p>}
                    {need === "automation" && automationAction(state) === "openSettings" && <p className="pb-1 text-[13px] leading-[18px] text-danger" data-messages-automation-denied="">{t("connectApps.mac.deniedHelp")}</p>}
                    {detail && <MacAppGrantAdds actions={detail.waiting[need] ?? []} />}
                  </div>
                );
              })}

              <div data-messages-step="test" data-messages-step-state={testState} className="border-t-[0.5px] border-ink/10 py-1">
                <MacRow label={t("connectApps.mac.messages.testTitle")} sub={t("connectApps.mac.messages.testBody")}>
                  <button type="button" data-messages-test disabled={busy !== null || permissions.fullDiskAccess !== "granted"} onClick={() => void runTest()} className={pill}>
                    {busy === "test" && <Loader2 size={13} className="animate-spin" />}
                    {t("connectApps.mac.messages.testRun")}
                  </button>
                </MacRow>
                {testError && (
                  <p role="alert" className="pb-2 text-[13px] leading-[18px] text-danger" data-messages-test-error="">
                    {t("connectApps.mac.readFailed", { error: testError })}
                  </p>
                )}
                {test && (
                  <p className="pb-2 text-[13px] text-ink" data-messages-test-result="" data-messages-conversation-count={test.conversationCount}>
                    {test.conversationCount === 1
                      ? t("connectApps.mac.messages.testResultOne")
                      : t("connectApps.mac.messages.testResultMany", { count: test.conversationCount })}
                  </p>
                )}
              </div>
            </MacCard>
          </>
        )}

        {!status && busy !== "load" && (
          <div className="rounded-xl border-[0.5px] border-ink/10 bg-ink/[0.02] px-4 py-4" data-messages-load-error="">
            <p className="text-[14px] text-ink">{t("connectApps.mac.loadFailed")}</p>
            <p role="alert" className="mt-1 text-[13px] leading-relaxed text-ink-secondary">{error ?? t("connectApps.mac.notOnThisMac")}</p>
            <button type="button" onClick={() => void load()} className={cn(pill, "mt-3")}>
              <RotateCw size={13} aria-hidden="true" /> {t("connectApps.mac.retry")}
            </button>
          </div>
        )}

        {status && error && <p role="alert" className="mt-3 text-[12px] text-danger">{error}</p>}
      </div>
    </>
  );
}
