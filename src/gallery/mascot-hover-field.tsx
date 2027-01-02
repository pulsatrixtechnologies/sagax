/** Isolated gallery for Playwright (not shipped in the app): the floating
 * mascot's real window page (#11704) with a stand-in for the app's brain that
 * answers what is pressed, driven by scripts/capture/mascot-hover-field.mjs
 * through window.__mascot. What crosses Electron main goes through its real
 * sanitizer. Invented names and requests only.
 * ?skin=<id> the app skin, &reduced=1 the reduced motion the app would send,
 * &edge=left|right|top|bottom a screen's edge, &quiet=1 a wait the bot's pose does not tell,
 * &pointer=ask a desktop app that does not tell where the pointer is (it is asked). */
import { createRoot } from "react-dom/client";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { activeLocale, t } from "../lib/i18n";
import { FloatingBotWindow } from "../components/floating-bots/FloatingBotWindow";
import { buildTray, type TrayApproval } from "../components/floating-bots/tray";
import { waitingOf } from "../components/floating-bots/waiting";
import type { FloatingCall, FloatingEvent, FloatingGeometry, FloatingSnapshot, FloatingWindowBridge } from "../components/floating-bots/protocol";
// @ts-expect-error plain JS module of Electron main, no types
import { sanitizeFloatingEvent, sanitizeFloatingSnapshot } from "../../electron/floating-bot-window.mjs";
// @ts-expect-error plain JS module of Electron main, no types
import { createPointerWatch } from "../../electron/floating-bot-pointer.mjs";
import "../styles.css";
import "../components/floating-bots/floating-bots.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId;
const skin: SkinId = (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : "pulsatrix";
const fr = activeLocale().startsWith("fr");
const NAME = "Nimbus";
const ASKS = fr
  ? [["Envoyer un courriel", "À ada@nimbus.example : « Le rapport est prêt. »"], ["Modifier un fichier", "budget.xlsx, feuille « Janvier »"]]
  : [["Send an email", "To ada@nimbus.example: \"The report is ready.\""], ["Edit a file", "budget.xlsx, sheet \"January\""]];

interface Driver { arrive(): void; reset(): void; play(clip: string): void; pointer: { x: number; y: number } | null; asked: number; told: number; read: number; resizes: number; interactive: boolean[]; moves: number }
declare global {
  interface Window { __mascot?: Driver }
}

function bridge(): FloatingWindowBridge {
  let asks: TrayApproval[] = [];
  let arrivals = 0;
  let open = false;
  let trayOpen = false;
  let running = true;
  let call: FloatingCall | null = null;
  const field = { label: t("floatingBots.input.label", { name: NAME }), placeholder: t("floatingBots.input.placeholder", { name: NAME }), send: t("floatingBots.send") };
  const listeners = new Set<(value: FloatingSnapshot) => void>();
  const moves = new Set<(clip: string) => void>();
  const snapshot = (): FloatingSnapshot => {
    const { tray } = buildTray({ botId: "companion", list: null, approvals: [...asks].reverse(), loading: false, now: Date.now(), title: (tool) => t("floatingBots.tray.needsYou", { tool }) });
    if (running) tray.items.push({ id: "r0", kind: "running", title: fr ? "Rapport de la semaine" : "Weekly report", detail: fr ? "En cours · 2 min" : "Running · 2 min", canStop: true, canOpen: true });
    return sanitizeFloatingSnapshot({
      v: 1, id: "companion", name: NAME, label: NAME, color: "green", skin: "none", avatar: null, pose: asks.length && params.get("quiet") !== "1" ? "alert" : "idle",
      reduced: params.get("reduced") === "1", retro: false, sparkle: 0, locale: activeLocale(), menu: [], task: asks.length ? "waiting" : "idle", mood: 0.6, flyAway: false,
      hints: { mood: "", working: "", call: t("floatingBots.call", { name: NAME }) }, liveliness: "calm", mascot: { character: params.get("character") ?? "owl" }, theme: { skin },
      balloon: open ? { kind: "chat", text: t("floatingBots.hello"), streaming: false, truncated: false, open: t("floatingBots.open", { app: "Sagax" }), close: t("floatingBots.menu.hide"), input: field } : null,
      tray: trayOpen ? tray : null, call, waiting: waitingOf(asks), field,
    }) as FloatingSnapshot;
  };
  const push = () => { const next = snapshot(); for (const listener of listeners) listener(next); };
  const handle = (sent: FloatingEvent) => {
    const event = sanitizeFloatingEvent(sent) as FloatingEvent | null;
    if (!event) return;
    if (event.type === "click") { open = !open; if (open) trayOpen = false; }
    else if (event.type === "dismiss") open = false;
    else if (event.type === "send") open = true;
    else if (event.type === "tray") { trayOpen = event.open; if (event.open) open = false; }
    else if (event.type === "work" && event.action !== "open") { if (event.id === "r0") running = false; else asks.pop(); }
    else if (event.type === "call" && event.action === "start") {
      open = false;
      call = { phase: "listening", startedAt: Date.now(), captions: false } as FloatingCall;
    } else if (event.type === "call" && event.action === "end") call = null;
    else return;
    push();
  };
  const driver: Driver = {
    resizes: 0, interactive: [], moves: 0, asked: 0, told: 0, read: 0, pointer: null,
    play(clip) { for (const listener of moves) listener(clip); },
    arrive() {
      const [title, detail] = ASKS[arrivals % ASKS.length]!;
      arrivals += 1;
      asks = [...asks, { threadId: "t", requestId: `r${arrivals}`, tool: title!, detail: detail!, message: { at: arrivals, card: { title } } }];
      push();
    },
    reset() { asks = []; open = false; trayOpen = false; running = true; call = null; push(); },
  };
  window.__mascot = driver;
  // the display the window stands on: mid-screen, or the character right against one of its sides
  const edge = params.get("edge");
  const size = { width: innerWidth, height: innerHeight };
  const workArea = { x: 0, y: 0, width: 1920, height: 1200 };
  const body = { x: edge === "left" ? 0 : edge === "right" ? workArea.width - 120 : 900, y: edge === "top" ? 0 : edge === "bottom" ? workArea.height - 120 : 735, width: 120, height: 120 };
  const bounds = { x: body.x - 177, y: 200, ...size };
  // Electron main's own reading of the pointer, with the driver's pointer
  const followers = new Set<(value: FloatingGeometry | null) => void>();
  const watch = createPointerWatch({
    pointer: () => { driver.read += 1; return driver.pointer; },
    bounds: () => bounds,
    tell: () => { driver.told += 1; for (const listener of followers) listener({ bounds, workArea, cursor: driver.pointer, body }); },
  });
  const tells = params.get("pointer") === "ask" ? {} : {
    watchPointer: (on: boolean) => watch.watch(driver, on),
    onPointer: (listener: (value: FloatingGeometry | null) => void) => { followers.add(listener); return () => followers.delete(listener); },
  };
  return {
    ...tells,
    onState: (listener: (value: FloatingSnapshot) => void) => { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); },
    ready: () => undefined, send: handle, setInteractive: (on: boolean) => { driver.interactive.push(on); }, setFocusable: () => undefined, setBody: () => undefined,
    moveBy: async () => { driver.moves += 1; return null; }, moved: () => undefined, moveTo: async () => null, autopilot: () => undefined,
    resize: async () => { driver.resizes += 1; return size; }, frame: async () => null,
    onMove: (listener: (clip: string) => void) => { moves.add(listener); return () => moves.delete(listener); },
    geometry: async () => { driver.asked += 1; return { bounds, workArea, cursor: driver.pointer, body }; },
  } as unknown as FloatingWindowBridge;
}

applySkin(skin);
createRoot(document.getElementById("root")!).render(
  <div style={{ position: "fixed", inset: 0, background: "linear-gradient(160deg, color-mix(in srgb, var(--color-accent) 16%, var(--color-app)), var(--color-app) 70%)" }}>
    <FloatingBotWindow bridge={bridge()} />
  </div>,
);
