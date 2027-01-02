import { createPickSession } from "./quick-bar-pick.mjs";
import { barPlace } from "./quick-bar.mjs";

// Picking from the quick bar on a Mac: the bar hides, a see-through window
// covers the screen under the pointer and takes it, the element under the
// pointer is outlined, a click takes it and Escape gives up. Either way the
// bar comes back. What was picked goes to the page that owns the bar: only
// that page holds the conversation and can send.
// Returns the starter the permission card calls for a press on the bar's own
// entry, or nothing where picking cannot work.
// Point and chat (#11705): when the bot pointed with stands on the desktop
// (mascots), its mascot leaves its place while the layer is up and follows the
// pointer instead. Escape, a press on nothing or a send then ends the whole
// mode, and the mascot is back where it stood.
export function createPointing({ platform = process.platform, BrowserWindow, screen, ipcMain, page, url, preload, mascots,
  session, sessions = createPickSession, every = 50, ...reader }) {
  if (platform !== "darwin") return;
  // What the owning page last said: its private conversation and how the bar looks.
  let live;
  let bar;
  let active;
  // Each layer counts its own picks, so a plain click replaces only the ones taken in the same layer.
  let passes = 0;
  const from = (event, contents) => Boolean(contents) && event.sender === contents && event.senderFrame === contents.mainFrame;
  const tell = (source, action) => { if (!source.isDestroyed()) source.send("quick:action", action); };
  const picker = sessions({
    platform, screen, ...reader,
    currentTarget: () => live && live.source === page() ? live.target : null,
    onPick(target, pick) {
      const run = active;
      if (!run) return;
      // A capture can raise the target above the still-open pointing layer.
      if (!run.overlay.isDestroyed()) run.overlay.moveTop();
      const press = run.press;
      run.press = null;
      run.missed = false;
      // The same element taken again with the add key adds nothing: no second chip for it.
      const twice = press?.more && press.frame && run.picked.some(done => ["x", "y", "width", "height"].every(key => done[key] === press.frame[key]));
      if (twice) return draw(run);
      // A plain click takes this element in place of the ones picked earlier in this layer; the add key adds it.
      tell(run.source, { kind: "picked", target, pick, pass: run.pass, ...(press?.more ? {} : { replace: true }) });
      // Either way the layer stays: the outline fills and the person goes on (speak, pick more, Escape).
      const frame = press?.frame;
      run.picked = press?.more ? [...run.picked, ...frame ? [frame] : []] : frame ? [frame] : [];
      draw(run);
    },
    onClose(reason) {
      // A session ended to turn to another bot is not the layer's end: renew() gives it the next session.
      if (active && !active.renewing) end(active, reason);
    },
  });
  if (!picker) return;

  // A press that found nothing to read: the words in the layer's field stay, and so do the picks already taken when
  // it was on something (an outline was there); the layer says it could not read this one. A press on nothing with
  // no word typed is a press elsewhere, and ends the mode.
  function keepsLayer(run) {
    if (active !== run || !(run.typing || (run.press?.frame && run.picked.length))) return false;
    run.press = null;
    run.missed = true;
    draw(run);
    return true;
  }

  // Without a mascot the bar always comes back, as before. With one the mode is over with its layer, so the bar
  // comes back only for what it alone can show: the answer to a send, a live call, the words just dictated, the
  // picks of a layer that closed by itself, or why pointing stopped working.
  function keepsBar(run, reason) {
    if (!run.mascot || reason === "sent") return true;
    const voice = live?.view?.voice;
    if (voice?.call || voice?.dictation?.text?.trim()) return true;
    if (reason === "idle") return run.picked.length > 0;
    // The press that found nothing to take is a press elsewhere.
    return reason !== "cancelled" && !(reason === "unavailable" && run.press);
  }

  function end(run, reason) {
    if (active !== run) return;
    active = null;
    clearInterval(run.timer);
    if (!run.overlay.isDestroyed()) run.overlay.destroy();
    const ended = run.sent ? "sent" : run.broken ? "layer" : reason;
    const bar = keepsBar(run, ended);
    tell(run.source, { kind: "pickEnd", reason: ended });
    if (run.mascot) mascots.show(run.mascot);
    if (!bar && !run.panel.isDestroyed()) return run.panel.destroy();
    if (!run.panel.isDestroyed()) {
      run.panel.show();
      run.panel.focus();
    }
  }
  // Tab turned the page to another of the person's bots: the layer stays and picks for that bot's own
  // conversation, read from the page as a new pick is. The page leaves the other bot's picks behind, so
  // their outlines go too.
  function renew(run) {
    run.switching = null;
    run.renewing = true;
    const next = picker.userAction({ isTrusted: true }, "chat");
    run.renewing = false;
    if (!next) return end(run, "cancelled");
    Object.assign(run, { session: next, picked: [], press: null, pass: ++passes });
  }

  // The bar shows where the Quick bar is (D-20261217-017): the hidden window's own place, moved or not, when it is
  // on the layer's screen; else the place the bar opens at on that screen. Inside the layer, as every frame.
  function barSpot(run, layer) {
    const panel = run.panel.isDestroyed() ? null : run.panel.getBounds();
    const middle = panel && { x: panel.x + panel.width / 2, y: panel.y };
    const here = middle && Number.isFinite(middle.x) && Number.isFinite(middle.y) && middle.x >= layer.x && middle.y >= layer.y
      && middle.x < layer.x + layer.width && middle.y < layer.y + layer.height;
    const spot = here ? panel : barPlace(run.area);
    return { x: spot.x - layer.x, y: spot.y - layer.y, width: spot.width };
  }

  function draw(run) {
    if (active !== run || !live?.view || run.overlay.isDestroyed()) return;
    const layer = run.overlay.getBounds();
    const { x, y } = layer;
    const { bots, selected, locale, app, theme, voice, answer, pointParts } = live.view;
    const inside = box => ({ ...box, x: box.x - x, y: box.y - y });
    const frame = run.frame && inside(run.frame);
    // Where the system's pointer is, so the layer draws its arrow and the bot's name from the first frame.
    const at = screen.getCursorScreenPoint();
    const pointer = Number.isFinite(at?.x) && Number.isFinite(at?.y) ? { x: at.x - x, y: at.y - y } : undefined;
    const tag = run.about ? { app: run.about.app, title: run.about.title, icon: run.about.icon, ...(run.about.window ? { window: run.about.window } : {}) } : {};
    const bar = barSpot(run, layer);
    const picking = run.frame ? { frame, role: run.role, ...tag, picked: run.picked.map(inside), pointer, bar }
      : { frame, picked: run.picked.map(inside), pointer, bar };
    if (run.mascot) picking.mascot = true;
    if (run.missed) picking.missed = true;
    run.overlay.webContents.send("quick:view", { bots, selected, locale, app, theme, voice, answer, ...(pointParts ? { pointParts } : {}), picking });
  }
  // The pointer's place comes from the system, never from a page. A pointer
  // that rests asks nothing, so a pick left alone still ends by itself.
  async function track(run) {
    if (active !== run || run.reading) return;
    // Words being written keep the layer open while the pointer rests: closing it would lose them.
    if (run.typing) run.session.activity();
    const point = screen.getCursorScreenPoint();
    if (run.at && point.x === run.at.x && point.y === run.at.y) return;
    const display = screen.getDisplayNearestPoint(point);
    if (display.id !== run.display) {
      run.display = display.id;
      run.area = display.workArea ?? display.bounds;
      run.overlay.setBounds(display.bounds);
      // The bar and the outlines are placed inside the layer: draw them again for this screen at once.
      draw(run);
    }
    run.reading = true;
    const found = await run.session.hover(point);
    run.reading = false;
    if (active !== run) return;
    run.at = point;
    const box = found?.frame;
    const next = box && ["x", "y", "width", "height"].every(key => Number.isFinite(box[key]))
      ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
    if (JSON.stringify(next) === JSON.stringify(run.frame ?? null)) return;
    run.frame = next;
    // The pointer is on something else: what could not be read before is no longer said.
    run.missed = false;
    run.role = typeof found?.role === "string" ? found.role : undefined;
    run.about = null;
    draw(run);
    if (!next) return;
    // The tag above the outline names the app (its icon) and the element: one read per new outline, never per move.
    run.reading = true;
    const about = await run.session.source(point);
    run.reading = false;
    if (active !== run || run.frame !== next || !about) return;
    run.about = about;
    draw(run);
  }

  ipcMain.on("quick:snapshot", (event, data) => {
    const source = page();
    if (!from(event, source)) return;
    live = data ? { source, target: data.target ?? null, view: data } : null;
    if (!active) return;
    if (active.switching && data?.selected === active.switching) renew(active);
    if (!active) return;
    // A send (or the last chip taken off) empties the page's picks: their outlines leave the layer too.
    const chips = Array.isArray(data?.picks) ? data.picks.length : 0;
    if (active.chips > 0 && chips === 0) active.picked = [];
    active.chips = chips;
    // A live call keeps the pick open: the person is talking about what is on screen.
    if (data?.voice?.call) active.session.activity();
    draw(active);
  });
  ipcMain.on("quick:input", (event, action) => {
    if (active && from(event, active.overlay.webContents)) {
      if (action?.kind === "pickAt") {
        // What a click takes is outlined now and stays once the pick is in. A second click while the
        // first is read is not taken (the session reads one pick at a time), so it leaves that outline alone.
        active.press ??= { frame: active.frame, more: action.more === true };
        // The layer stays after every pick, as it does in the reference design: never closed by the click.
        const run = active;
        void run.session.element(screen.getCursorScreenPoint(), true, () => keepsLayer(run));
      }
      if (action?.kind === "close") active.session.cancel();
      if (action?.kind === "typing" && active) active.typing = action.on === true;
      // The bar's voice controls, Tab's turn to another bot and what the person types in the layer's field
      // go to the page that owns the bar, as they do from the bar itself (M-20261216-001).
      const microphoneHelp = action?.kind === "voiceHelp" && action.action === "microphone";
      if ((microphoneHelp || ["call", "dictate", "choose", "send"].includes(action?.kind)) && typeof action.botId === "string") {
        if (action.kind === "choose") active.switching = action.botId;
        tell(active.source, action);
        // Sent: the answer shows in the bar, and the mascot goes home.
        if (action.kind === "send" && active.mascot && typeof action.text === "string" && action.text.trim()) {
          active.sent = true;
          active.session.cancel();
        }
      }
      return;
    }
    if (bar && from(event, bar.contents) && bar.source === page() && action?.kind === "unpick" && typeof action.id === "string") {
      tell(bar.source, { kind: "unpick", id: action.id });
    }
  });

  // contents is the bar's own page: the card calls this only for a press that
  // came from that page's main frame, which is the person's gesture.
  function start(contents) {
    const panel = BrowserWindow.fromWebContents(contents);
    const source = page();
    if (!panel || !source || active) return;
    if (bar?.contents !== contents) {
      bar = { contents, source };
      contents.once("destroyed", () => {
        if (active?.panel === panel) active.session.cancel();
        if (bar?.contents === contents) bar = null;
      });
    }
    const picking = picker.userAction({ isTrusted: true }, "chat");
    if (!picking) return tell(source, { kind: "pickEnd", reason: "unavailable" });
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const overlay = new BrowserWindow({
      ...display.bounds, show: false, frame: false, transparent: true, hasShadow: false, resizable: false,
      movable: false, focusable: true, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      acceptFirstMouse: true, roundedCorners: false,
      webPreferences: { preload, session: session() ?? undefined, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    const run = { session: picking, overlay, panel, source, display: display.id, area: display.workArea ?? display.bounds,
      picked: [], pass: ++passes };
    const botId = live?.target?.botId;
    if (botId && mascots?.stands(botId)) run.mascot = botId;
    active = run;
    // The native reader looks under this app's windows at this level only.
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    overlay.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    overlay.webContents.on("will-navigate", event => event.preventDefault());
    // The layer's page did not load, or died: the bar comes back and says so, never a mode that closes without a word.
    const broken = () => {
      if (active !== run) return;
      run.broken = true;
      run.session.cancel();
    };
    overlay.webContents.on("render-process-gone", broken);
    overlay.once("closed", () => picking.cancel());
    overlay.once("ready-to-show", () => {
      if (active !== run) return;
      overlay.show();
      overlay.focus();
      // Only once its place at the pointer is on screen: it never leaves the desktop for nothing.
      if (run.mascot) mascots.hide(run.mascot);
    });
    overlay.webContents.on("did-finish-load", () => draw(run));
    panel.hide();
    run.timer = setInterval(() => void track(run), every);
    void overlay.loadURL(url()).catch(broken);
  }
  // Whether the selector is on screen now.
  start.active = () => Boolean(active);
  return start;
}
