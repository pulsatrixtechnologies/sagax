import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { MeetingSession, type MeetingBrowser } from "./meeting-session.ts";

let chrome: Browser;
beforeAll(async () => {
  // Chrome refuses remote debugging when it cannot name its default profile
  // folder, and Windows names none under a home with no AppData\Local, as the
  // suite's throwaway one (server/testing/setup.ts).
  if (process.platform === "win32") mkdirSync(join(homedir(), "AppData", "Local"), { recursive: true });
  chrome = await chromium.launch({ channel: "chrome", headless: true });
});
afterAll(async () => { await chrome?.close(); });

const url = "https://us02web.zoom.us/j/12345678901?pwd=Demo.1";
const guest = '<input id="input-for-name"><button class="preview-join-button">Join</button>';
const room = `<button aria-label="Leave" onclick="document.querySelector('dialog').showModal()">Leave</button>
<dialog role="dialog"><button>Leave Meeting</button></dialog>
<button onclick="this.remove()">Join Audio by Computer</button>
<button aria-label="Chat" onclick="document.querySelector('section').hidden=false">Chat</button>
<section hidden><div class="chat-message-list"></div>
<textarea class="chat-box__chat-textarea"></textarea>
<button aria-label="Send" onclick="const msg=document.createElement('div');msg.className='chat-message__text-content';msg.textContent=document.querySelector('textarea').value;document.querySelector('.chat-message-list').append(msg)">Send</button></section>
<audio></audio>`;

async function attend(end: string, link = url) {
  const page = await chrome.newPage();
  await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: end === "expired" ? "This meeting link has expired" : guest }));
  const show = (html: string) => page.evaluate(`document.body.innerHTML = ${JSON.stringify(html)}`);
  const events: string[] = [];
  let time = 0;
  let waiting = false;
  let recording = false;
  let departed = false;
  let missed = false;
  const browser: MeetingBrowser = {
    open: async target => { events.push(target); await page.goto(target); },
    eval: async script => JSON.parse(await page.evaluate(script) as string),
    click: async selector => {
      events.push(selector);
      await page.locator(selector).click({ timeout: 1000 });
      if (selector.includes("send") && end === "echo") {
        await page.evaluate(`document.querySelector(".chat-message-list").innerHTML = '<div class="chat-message__text-content">Taking notes.</div>'`);
      }
      if (selector.includes("join")) {
        if (end === "lobby") {
          await show('<div class="waiting-room-container">Please wait, the meeting host will let you in soon.</div><button>Leave</button>');
          return true;
        }
        events.push(await page.locator("input").inputValue());
        await show("Please wait, the meeting host will let you in soon.");
      }
      return true;
    },
    close: async () => { events.push("closed"); await page.close(); },
  };
  const session = new MeetingSession({
    browser, url: link, displayName: "Ada (transcription)", announcement: "Taking notes.",
    transcribe: async () => "Notes", now: () => time, admissionMs: 9000, maxMs: 60000,
    announceEveryMs: 0,
    onLine: () => { if (departed) events.push("late line"); },
    update(patch) {
      if (departed) events.push("late update");
      if (patch.status) events.push(patch.status);
      if (patch.status === "waiting") waiting = true;
      if (patch.status === "recording") recording = true;
    },
    sleep: async ms => {
      time += ms;
      if (end === "cancel" && events.includes("[data-sagax-send]")) session.requestLeave();
      if (waiting && end === "lobby") {
        session.requestLeave();
        return;
      }
      if (waiting) {
        waiting = false;
        await show(end === "denied" ? "The host has denied your request to join" : room);
        if (end !== "denied" && end !== "silent") await page.evaluate(`(() => {
          const context = new AudioContext();
          const stream = context.createMediaStreamDestination();
          const tone = context.createOscillator();
          tone.connect(stream);
          tone.start();
          document.querySelector("audio").srcObject = stream.stream;
        })()`);
        if (end === "blocked" || end === "echo") await page.evaluate('document.querySelector("[aria-label=Send]").removeAttribute("onclick")');
      } else if (recording) {
        if (end === "repaint" && !missed) {
          missed = true;
          await page.evaluate('document.querySelector("[aria-label=Leave]").hidden = true');
          return;
        }
        if (missed) await page.evaluate('document.querySelector("[aria-label=Leave]").hidden = false');
        recording = false;
        await page.waitForTimeout(300);
        if (end === "objection" || missed) await page.evaluate(`
          document.querySelector(".chat-message-list").insertAdjacentHTML("beforeend", '<div class="chat-message__text-content">stop</div>');
        `);
        else if (end === "leave") {
          departed = true;
          session.requestLeave();
        }
        else await show(end);
      } else if (ms === 1500) await page.waitForTimeout(100);
    },
  });
  const result = await session.run();
  return { result, events };
}

it("rejects a lookalike before opening a browser page", async () => {
  expect((await attend("", "https://zoom.us.example.org/j/12345678901")).events).toEqual(["closed"]);
});

it.each(["expired", "denied", "blocked", "silent"])("never records when %s", async end => {
  const { result, events } = await attend(end);
  expect(events[1]).toBe("https://us02web.zoom.us/wc/12345678901/join?pwd=Demo.1");
  expect(result).toMatchObject({ recorded: false, status: end === "denied" ? "declined" : "failed" });
  if (end === "silent") expect(result.detail).toMatch(/live audio track.*no notes/i);
  if (end === "expired") expect(events).not.toContain("[data-sagax-join]");
  else expect(events).toContain("waiting");
  if (end === "blocked" || end === "silent") expect(events).toContain("[data-sagax-leave]");
});

it.each(["The host has ended this meeting", "You have been removed by the host", "leave"])("attends once through %s", async end => {
  const { result, events } = await attend(end);
  expect(events).toEqual([
    "joining", "https://us02web.zoom.us/wc/12345678901/join?pwd=Demo.1",
    "[data-sagax-join]", "Ada (transcription)", "waiting", "[data-sagax-audio]", "announcing",
    "[data-sagax-send]", "recording", ...(end === "leave" ? ["[data-sagax-leave]", "[data-sagax-confirm]"] : []), "closed",
  ]);
  expect(result).toMatchObject({ status: "ended", recorded: true });
  expect(result.detail).toContain(end === "leave" ? "request" : end.includes("removed") ? "removed" : "ended");
  expect(result.lines[0]?.text).toBe("Notes");
});

it("leaves without keeping notes when someone objects", async () => {
  const { result } = await attend("objection");
  expect(result).toMatchObject({ endReason: "participant", lines: [] });
});

it("stops during announcement verification without starting capture", async () => {
  const { result, events } = await attend("cancel");
  expect(result).toMatchObject({ status: "ended", recorded: false });
  expect(events).not.toContain("recording");
});

it("stays in the waiting room even when Zoom offers Leave there", async () => {
  const { events, result } = await attend("lobby");
  expect(events).toContain("waiting");
  expect(events).not.toContain("announcing");
  expect(result).toMatchObject({ recorded: false, status: "ended" });
});

it("hears a later objection after a single poll without controls", async () => {
  const { result } = await attend("repaint");
  expect(result).toMatchObject({ recorded: true, endReason: "participant", lines: [] });
});

it("stops after repeated loss of the meeting controls", async () => {
  const { result } = await attend("Loading");
  expect(result.detail).toBe("The meeting page stopped answering.");
});

it("cannot confirm a failed send from someone else's matching announcement", async () => {
  const { result } = await attend("echo");
  expect(result).toMatchObject({ recorded: false, status: "failed" });
});
