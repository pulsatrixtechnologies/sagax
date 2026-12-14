import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, LoaderCircle, X } from "lucide-react";
import { activeLocale, t } from "@/lib/i18n";
import { api } from "@/state/store";
import { cn } from "@/lib/cn";
import { PILL } from "../SettingsPrimitives";
import { toolTestKey, type ToolTests, type ToolTestState } from "../../../shared/model-tool-test";

const path = "/api/me/models/tool-tests";

export function useToolTests() {
  const [tests, setTests] = useState<ToolTests>({});
  const pending = useRef(new Map<string, ToolTestState>());
  const revision = useRef(0);
  const loaded = useRef(false);
  const running = Object.values(tests).some(test => test.outcome === "running");
  useEffect(() => {
    if (!running && loaded.current) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const before = revision.current;
      try {
        const next = await api<ToolTests>(path) ?? {};
        if (live && before === revision.current) {
          for (const [key, state] of pending.current) {
            if (next[key]?.outcome !== "running") next[key] = state;
          }
          loaded.current = true;
          setTests(next);
        }
      } catch { /* A test in flight still receives its own answer. */ }
      if (live && running) timer = setTimeout(refresh, 500);
    }
    void refresh();
    return () => { live = false; clearTimeout(timer); };
  }, [running]);
  async function start(provider: string, model: string, instances: string[]) {
    const key = toolTestKey(provider, model);
    if (pending.current.has(key)) return;
    const state: ToolTestState = { outcome: "running", at: Date.now() };
    pending.current.set(key, state);
    revision.current++;
    setTests(previous => ({ ...previous, [key]: state }));
    let result: ToolTestState;
    try {
      const next = await api<ToolTests>(path, { method: "POST", body: JSON.stringify({ provider, model, instances }) });
      result = next[key] ?? { at: Date.now(), outcome: "unavailable" };
    } catch {
      result = { at: Date.now(), outcome: "unavailable" };
    }
    pending.current.delete(key);
    revision.current++;
    setTests(previous => ({ ...previous, [key]: result }));
  }
  return { tests, start };
}

export function toolSummary(tests: ToolTests, provider: string) {
  const prefix = JSON.stringify([provider]).slice(0, -1) + ",";
  const results = Object.entries(tests).filter(([key]) => key.startsWith(prefix)).map(([, value]) => value);
  if (!results.length) return "";
  if (results.some(r => r.outcome === "running")) return t("toolTest.running");
  const count = results.filter(r => r.outcome !== "passed").length;
  return count ? t(count === 1 ? "toolTest.failed" : "toolTest.failures", { count }) : t("toolTest.verified");
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span aria-hidden="true" className="ml-2 font-normal tabular-nums text-ink-secondary">
    {new Intl.NumberFormat(activeLocale(), { style: "unit", unit: "second", unitDisplay: "narrow" }).format(Math.max(0, Math.floor((now - since) / 1000)))}
  </span>;
}

function Step({ number, status, children, since }: {
  since: number; number: number; status: "running" | "passed" | "failed" | "waiting"; children: ReactNode;
}) {
  return <div className="flex items-start gap-2.5 py-1">
    <span aria-hidden="true" className={cn("grid size-[22px] shrink-0 place-items-center rounded-lg text-xs",
      status === "passed" ? "bg-success/10 text-success" : status === "failed" ? "bg-danger/10 text-danger" : "bg-ink/[0.06] text-ink-secondary")}>
      {status === "running" ? <LoaderCircle size={13} className="animate-spin" /> :
        status === "passed" ? <Check size={13} /> : status === "failed" ? <X size={13} /> : number}
    </span>
    <div className="min-w-0 text-[13px] leading-[18px] text-ink-secondary [overflow-wrap:anywhere]">
      <div className={cn("leading-5", status !== "waiting" && "font-medium text-ink")}>{t(number === 1 ? "toolTest.call" : "toolTest.use")}{status === "running" && <Elapsed since={since} />}</div>
      {children}
    </div>
  </div>;
}

export function ModelToolTest({ result, start, names, children, label }: {
  result?: ToolTestState; start: () => void; names: string[]; children: ReactNode; label: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const running = result?.outcome === "running";
  const passed = result?.outcome === "passed";
  const failed = result && !running && !passed;
  const open = running || expanded;
  const word = result?.word ?? "";
  const date = result && new Date(result.at).toLocaleDateString(activeLocale(), { month: "short", day: "numeric", year: "numeric" });
  const failure = result?.outcome === "timeout" ? t("toolTest.timeout") : result?.outcome === "noCall" ? t("toolTest.noCall")
    : result?.outcome === "unused" ? t("toolTest.unused", { word }) : t("toolTest.unavailable");
  const action = running ? t("toolTest.running") : failed ? t("chat.retry") : t("keys.test");
  const pill = <button type="button" className={cn(PILL, failed && open && "ui-button-primary")} disabled={running} onClick={() => { setExpanded(true); start(); }}
    aria-label={`${action} · ${label}`} data-tool-test="">{action}</button>;
  return <>
    <div className="flex min-h-10 flex-wrap items-center gap-2">
      <span className="min-w-0 truncate text-[14px] text-ink" title={label}>{label}</span>
      {result && !running && <button type="button" aria-expanded={open} onClick={() => setExpanded(!expanded)}
        className={cn("flex items-center gap-1 rounded-lg px-1 py-0.5 text-[13px] hover:bg-ink/[0.06]", failed ? "text-danger" : "text-ink-secondary")}>
        {passed && <Check size={13} className="text-success" />}
        {failed ? t("toolTest.failed") : `${t("toolTest.verified")} · ${date}`}
        <ChevronDown size={12} className={open ? "rotate-180" : ""} />
      </button>}
      <span className="ml-auto flex shrink-0 items-center gap-2.5">{!(failed && open) && pill}{children}</span>
    </div>
    {open && result && <div role="status" data-tool-steps="" className="mb-2 mt-0.5 rounded-[14px] bg-app px-3.5 py-2.5">
      <Step since={result.at} number={1} status={word ? "passed" : running ? "running" : "failed"}>
        {word ? t("toolTest.called", { name: label }) : running ? t("toolTest.asking", { name: label }) : failure}
      </Step>
      <Step since={result.at} number={2} status={!word ? "waiting" : running ? "running" : passed ? "passed" : "failed"}>
        {!word ? t(running ? "toolTest.wait" : "toolTest.skipped") : running ? t("toolTest.reply", { word }) : passed ? t("toolTest.used", { word }) : failure}
      </Step>
      {failed && <div className="ml-8 mt-1.5 rounded-xl bg-ink/[0.05] px-3 py-2 text-[13px] leading-[19px] text-ink">
        <div className="text-xs font-medium text-ink-secondary">{t("toolTest.next")}</div>
        {t(result.outcome === "noCall" ? "toolTest.enable" : result.outcome === "unused" ? "toolTest.context" : "toolTest.reconnect")}
      </div>}
      {!running && <div className="ml-8 mt-2 flex flex-wrap items-center justify-end gap-2 text-[13px] text-ink-secondary">
        {failed && names.length > 0 && <span className="min-w-0 flex-1 break-words">{t("toolTest.assigned", { names: names.join(", ") })}</span>}
        {failed ? pill : <button type="button" className={PILL} onClick={() => setExpanded(false)}>{t("common.close")}</button>}
      </div>}
    </div>}
  </>;
}
