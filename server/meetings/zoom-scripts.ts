// The guest web client runs in the top-level page at /wc/<id>/join.
// Restrict all page actions to Zoom, including after a navigation.
import { CAPTURE_HOOK_SCRIPT, MEETING_START_SCRIPT, type MeetPageState } from "./meet-scripts.ts";

function script(body: string): string {
  return `(() => {
    if (location.protocol !== "https:" || location.port ||
        !(location.hostname === "zoom.us" || location.hostname.endsWith(".zoom.us"))) return null;
    const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
    const all = selector => Array.from(document.querySelectorAll(selector)).filter(visible);
    const button = pattern => all('button,[role="button"]').find(el =>
      !el.disabled && el.getAttribute("aria-disabled") !== "true" &&
      [el.getAttribute("aria-label"), el.title, el.innerText].some(label => label && pattern.test(label.trim())));
    const mark = (el, action) => {
      const attr = "data-sagax-" + action;
      document.querySelectorAll("[" + attr + "]").forEach(node => node.removeAttribute(attr));
      if (el) el.setAttribute(attr, "");
      return Boolean(el);
    };
    const fill = (el, value) => {
      if (el.isContentEditable) el.textContent = value;
      else Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return (el.isContentEditable ? el.textContent : el.value) === value;
    };
    const leave = () => button(/^(leave( meeting)?|quitter( la réunion)?)$/i);
    const box = () => all('.chat-box__chat-textarea,.chat-box textarea,.chat-box [contenteditable="true"],#chat-textarea')[0];
    const history = () => all('.chat-message-list,.chat-container__chat-list,[role="log"]')[0];
    const lines = () => Array.from(history().querySelectorAll('.chat-message__text-content,.chat-message-text'))
      .filter(visible).map(el => el.innerText.trim());
    ${body}
  })()`;
}

export const zoomScripts = {
  hook: script(`
    // A guest can receive audio but must never publish microphone or camera tracks.
    if (navigator.mediaDevices) {
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        value: () => Promise.reject(new DOMException("Listen only", "NotAllowedError"))
      });
    }
    return ${CAPTURE_HOOK_SCRIPT};`),
  prepare: (name: string) => script(`
    const input = all('#input-for-name,#inputname,input[name="displayName"]')[0];
    const nameFilled = Boolean(input && fill(input, ${JSON.stringify(name)}));
    const join = button(/^(join( meeting)?|rejoindre( la réunion)?)$/i);
    return JSON.stringify({ nameFilled, joinReady: mark(join, "join") });`),
  state: script(`
    const audio = button(/^(join audio by computer|join with computer audio|join audio|rejoindre (par |avec )?l.audio( par ordinateur)?)$/i);
    const waiting = all('.waiting-room-container,.waiting-room')[0];
    const dialog = all('[role="dialog"],.zm-modal-body,.meeting-ended,.error-message')[0] || waiting;
    const lobby = !box() && !button(/^(chat|discussion|clavarder|converser)$/i);
    return JSON.stringify({ leave: Boolean(leave()), audio: mark(audio, "audio"),
      text: (dialog || (lobby ? document.body : null))?.innerText || "" });`),
  classify({ text, leave }: Record<string, unknown>): MeetPageState | "expired" {
    const message = String(text);
    if (/expired|invalid meeting|meeting does not exist|expiré|réunion invalide/i.test(message)) return "expired";
    if (/denied|declined|removed|not allowed|refusé|exclu|retiré/i.test(message)) return "refused";
    if (/meeting (has )?ended|ended (this|the) meeting|réunion (est )?terminée|mis fin à la réunion/i.test(message)) return "ended";
    if (/please wait|waiting|will let you in|attendre|attente|patienter/i.test(message)) return "waiting";
    return leave ? "in-meeting" : "lobby";
  },
  open: script(`
    if (!box()) button(/^(chat|discussion|clavarder|converser)( in meeting)?$/i)?.click();
    return JSON.stringify({ box: Boolean(box() && history()) });`),
  read: script(`
    const ok = Boolean(history() && box());
    return JSON.stringify({ ok, lines: ok ? lines() : [] });`),
  type: (text: string) => script(`
    const recipient = all('.chat-box__receiver,.chat-receiver-list__receiver,.chat-box__receiver-name')[0];
    if (recipient && !/everyone|tout le monde|tous/i.test(recipient.innerText)) return JSON.stringify({ typed: false });
    const typed = Boolean(box() && fill(box(), ${JSON.stringify(text)}));
    const send = button(/^(send( message)?|envoyer( le message)?)$/i);
    return JSON.stringify({ typed, send: mark(send, "send") });`),
  posted: (text: string) => script(`
    if (!history()) return null;
    const count = lines().filter(line => line === ${JSON.stringify(text)}).length;
    return JSON.stringify({ posted: count > 0, count });`),
  start: script(`
    if (!leave()) return JSON.stringify({ started: false });
    if (!window.__sagaxMeet?.hasAudio()) return JSON.stringify({ started: false, missingAudio: true });
    return ${MEETING_START_SCRIPT};`),
  leave: script('return JSON.stringify({ leave: mark(leave(), "leave") });'),
  confirm: script(`
    const confirm = all('.leave-meeting-options__btn,.leave-meeting-options button,[role="dialog"] button')
      .find(el => /^(leave meeting|quitter la réunion)$/i.test(el.innerText.trim()));
    return JSON.stringify({ confirm: mark(confirm, "confirm") });`),
};
