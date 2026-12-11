import { useEffect, useState } from "react";
import { activeLocale, documentLanguage, t } from "@/lib/i18n";
import { MOTION_MS } from "@/lib/motion";

export function useToolClock(active: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const interval = setInterval(() => setNow(Date.now()), MOTION_MS.fast);
    return () => clearInterval(interval);
  }, [active]);
  return now;
}

const SECONDS_FORMAT = { minimumFractionDigits: 1, maximumFractionDigits: 1 };

export function toolClockDuration(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return undefined;
  const locale = documentLanguage(activeLocale());
  const seconds = (ms / 1_000).toLocaleString(locale === "fr" ? "fr-CA" : locale, SECONDS_FORMAT);
  return t("step.duration.seconds", { seconds });
}
