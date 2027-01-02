// One activity tray at a time for FloatingBots: running work, and the
// approvals the mascot's count already holds (waiting.ts).
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { api, type Bot } from "@/state/store";
import { loadBotActivity, type BotActivityList } from "@/lib/bot-activity";
import { buildTray, type TrayApproval, type TrayTarget } from "./tray";
import { t } from "@/lib/i18n";
import type { FloatingSnapshot } from "./protocol";

export interface FloatingTrayState {
  trayFor: string | null;
  setTrayFor: React.Dispatch<React.SetStateAction<string | null>>;
  trayTargets: MutableRefObject<Map<string, TrayTarget>>;
  applyTray: (botId: string, snapshot: FloatingSnapshot) => FloatingSnapshot;
}

export function useFloatingTray(bots: readonly Bot[], approvals: Record<string, TrayApproval[]>): FloatingTrayState {
  const [trayFor, setTrayFor] = useState<string | null>(null);
  const [work, setWork] = useState<{ botId: string; list: BotActivityList | null; loading: boolean } | null>(null);
  const trayTargets = useRef(new Map<string, TrayTarget>());
  const trayBot = trayFor ? bots.find((candidate) => candidate.id === trayFor) : undefined;
  const traySignature = trayBot ? `${trayBot.threadId}:${(trayBot.tasks ?? []).map((task) => `${task.threadId}:${task.busy ? 1 : 0}:${task.activity ?? ""}:${task.updatedAt ?? 0}`).join("|")}:${trayBot.messages.length}` : "";

  useEffect(() => {
    if (!trayFor) {
      setWork(null);
      return;
    }
    let alive = true;
    setWork((current) => (current?.botId === trayFor ? current : { botId: trayFor, list: null, loading: true }));
    const load = async () => {
      const list = await loadBotActivity(api, trayFor, { limit: 50 }).catch(() => null);
      if (alive) setWork({ botId: trayFor, list, loading: false });
    };
    void load();
    const timer = setInterval(() => void load(), 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [trayFor, traySignature]);

  const applyTray = (botId: string, snapshot: FloatingSnapshot): FloatingSnapshot => {
    if (trayFor !== botId) return snapshot;
    const known = work?.botId === botId ? work : null;
    const built = buildTray({ botId, list: known?.list ?? null, approvals: approvals[botId] ?? [], loading: known?.loading ?? true, now: Date.now(), title: (tool) => t("floatingBots.tray.needsYou", { tool }) });
    trayTargets.current = built.targets;
    return { ...snapshot, tray: built.tray };
  };

  return { trayFor, setTrayFor, trayTargets, applyTray };
}
