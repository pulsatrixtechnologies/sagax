// @vitest-environment happy-dom
// File names in bot messages (#file-links): a name the conversation wrote is a
// link, a click opens it, right click offers Open / Show in Finder / Copy
// path, an unknown name stays plain code. The shell is mocked: nothing on
// this computer is opened.
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { publishLiveFrame, publishMissedFrames } from "@/lib/live-events";
import { matchThreadFile, looksLikeAbsoluteLocalPath, looksLikeFileName, resetAbsoluteLocalPaths, resetThreadFileLinks } from "@/lib/thread-file-links";
import type { ThreadFile } from "@/lib/chat-files";
import { ChatMarkdown } from "./ChatMarkdown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const THREAD = "t-files";
const written = (over: Partial<ThreadFile> = {}): ThreadFile => ({
  id: "f1", messageId: "m-tool", source: "written", path: "~/Desktop/pelican-a-velo.html", name: "pelican-a-velo.html",
  at: 10, size: null, available: false, ...over,
});

let files: ThreadFile[];
let citationAccess: { default: boolean; bots: string[] };
let root: Root | null = null;
let openLocalFile: ReturnType<typeof vi.fn>;
let revealInFolder: ReturnType<typeof vi.fn>;

beforeEach(() => {
  setLocale("fr");
  resetThreadFileLinks();
  resetAbsoluteLocalPaths();
  files = [written()];
  citationAccess = { default: true, bots: [] };
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    if (String(input).startsWith(`/api/threads/${THREAD}/files`)) {
      return new Response(JSON.stringify({ files, citationAccess }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
  }));
  openLocalFile = vi.fn(async () => "opened");
  revealInFolder = vi.fn(async () => "shown");
  (window as unknown as { ogb: unknown }).ogb = {
    platform: "darwin",
    openLocalFile,
    revealInFolder,
    localFilesExist: vi.fn(async (paths: string[]) => paths.map((path) => {
      if (path.startsWith("~/Desktop/pelican")) return "/Users/jc/Desktop/pelican-a-velo.html";
      if (path.includes("Acme Corp")) return path;
      if (path === "/Users/jc/missing-file.drawio") return null;
      return null;
    })),
  };
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  delete (window as unknown as { ogb?: unknown }).ogb;
  vi.unstubAllGlobals();
});

async function flush() {
  for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
}

async function render(text: string, botId?: string) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(ChatMarkdown, { text, botId, message: { threadId: THREAD, messageId: "m-text" } })));
  await flush();
  return host;
}

describe("file names in bot messages", () => {
  it("links a file the bot wrote", async () => {
    const host = await render("J'ai créé le fichier `pelican-a-velo.html` sur ton bureau.");
    const link = host.querySelector<HTMLButtonElement>("[data-file-link]");
    expect(link?.textContent).toContain("pelican-a-velo.html");
    expect(link?.getAttribute("aria-label")).toBe("Ouvrir pelican-a-velo.html");
    expect(host.querySelector("code")).toBeNull();
  });

  it("opens it with the default app on click", async () => {
    const host = await render("Voici `pelican-a-velo.html`.");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-file-link]")!.click());
    expect(openLocalFile).toHaveBeenCalledWith("/Users/jc/Desktop/pelican-a-velo.html");
  });

  it("offers Open, Show in Finder and Copy path on right click", async () => {
    const host = await render("Voici `pelican-a-velo.html`.");
    const link = host.querySelector<HTMLButtonElement>("[data-file-link]")!;
    await act(async () => { link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 20, clientY: 20 })); });
    const items = [...document.querySelectorAll('[data-file-link-menu] [role="menuitem"]')].map((item) => item.textContent);
    expect(items).toEqual(["Ouvrir", "Afficher dans le Finder", "Copier le chemin"]);
    await act(async () => (document.querySelectorAll<HTMLButtonElement>('[data-file-link-menu] [role="menuitem"]')[1]!).click());
    expect(revealInFolder).toHaveBeenCalledWith("/Users/jc/Desktop/pelican-a-velo.html");
    expect(openLocalFile).not.toHaveBeenCalled();
  });

  it("offers Download instead of Show in folder for a file on another computer", async () => {
    (window as unknown as { ogb: unknown }).ogb = { platform: "darwin", remoteClient: { active: true } };
    files = [written({ path: "/home/bot/Desktop/pelican-a-velo.html", available: true })];
    const host = await render("Voici `pelican-a-velo.html`.");
    const link = host.querySelector<HTMLButtonElement>("[data-file-link]")!;
    await act(async () => { link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 20, clientY: 20 })); });
    const items = [...document.querySelectorAll('[data-file-link-menu] [role="menuitem"]')].map((item) => item.textContent);
    expect(items).toEqual(["Ouvrir", "Télécharger", "Copier le chemin"]);
  });

  it("keeps an unknown or missing name as plain code", async () => {
    const host = await render("Pas créé : `autre.html`, ni `useState`.");
    expect(host.querySelector("[data-file-link]")).toBeNull();
    expect([...host.querySelectorAll("code")].map((code) => code.textContent)).toEqual(["autre.html", "useState"]);
  });

  it("keeps a written file that is gone everywhere as plain code", async () => {
    files = [written({ path: "~/Desktop/ailleurs.html", name: "ailleurs.html" })];
    const host = await render("`ailleurs.html`");
    expect(host.querySelector("[data-file-link]")).toBeNull();
    expect(host.querySelector("code")?.textContent).toBe("ailleurs.html");
  });
});

describe("matching a name to the thread's files", () => {
  it("matches by path, path tail or bare name, latest first, never uploads", () => {
    const list = [
      written({ id: "old", at: 1, path: "/w/out/report.html", name: "report.html" }),
      written({ id: "new", at: 5, path: "/w/report.html", name: "report.html" }),
      written({ id: "up", at: 9, source: "upload", path: "/w/uploads/report.html", name: "report.html" }),
    ];
    expect(matchThreadFile("report.html", list)?.id).toBe("new");
    expect(matchThreadFile("out/report.html", list)?.id).toBe("old");
    expect(matchThreadFile("/w/out/report.html", list)?.id).toBe("old");
    expect(matchThreadFile("~/Desktop/pelican-a-velo.html", [written()])?.id).toBe("f1");
    expect(matchThreadFile("Desktop/pelican-a-velo.html", [written()])?.id).toBe("f1");
    expect(matchThreadFile("missing.html", list)).toBeNull();
  });

  it("only treats file-like words as candidates", () => {
    expect(looksLikeFileName("pelican-a-velo.html")).toBe(true);
    expect(looksLikeFileName("~/Desktop/x")).toBe(true);
    expect(looksLikeFileName("useState")).toBe(false);
    expect(looksLikeFileName("npm run build")).toBe(false);
    expect(looksLikeFileName("https://example.com/a.html")).toBe(false);
  });

  it("treats an absolute local path with spaces as a file path (#5393)", () => {
    const spaced = "/Users/ada/Documents/acme/Onboarding/Acme Corp inc/pages/AcmeCorp_Backups.drawio";
    expect(looksLikeAbsoluteLocalPath(spaced)).toBe(true);
    expect(looksLikeFileName(spaced)).toBe(true);
    expect(looksLikeFileName("Acme Corp inc")).toBe(false);
  });

  it("rejects API-style absolute paths without a home or drive prefix", () => {
    expect(looksLikeAbsoluteLocalPath("/api/bots")).toBe(false);
    expect(looksLikeAbsoluteLocalPath("/tmp/report.pdf")).toBe(true);
    expect(looksLikeAbsoluteLocalPath("~/Desktop/note.md")).toBe(true);
  });
});

describe("cited files in a shared conversation", () => {
  const path = "/work/reports/quarterly.pdf";
  const text = "Saved " + path + ", also `" + path + "` and [report](" + path + ").";

  it("keeps prose, inline code and a Markdown link plain for a reader without the author's grant", async () => {
    citationAccess = { default: false, bots: ["another-bot"] };
    const host = await render(text, "author");
    expect(host.textContent).toContain(path);
    expect(host.textContent).toContain("report");
    expect(host.querySelector("a, button")).toBeNull();
    expect(openLocalFile).not.toHaveBeenCalled();
  });

  it("keeps a private local image as text and displays an explicitly attached image", async () => {
    const local = "/work/reports/chart.png";
    const attached = "/attachments/saved.png";
    citationAccess = { default: false, bots: [] };
    files = [written({ source: "attachment", messageId: "m-text", path: attached, available: true })];
    vi.stubGlobal("IntersectionObserver", undefined);
    const host = await render("![private chart](" + local + ") and ![shared image](" + attached + ")", "author");
    expect(host.textContent).toContain("private chart");
    expect(host.querySelectorAll("img")).toHaveLength(1);
    const image = host.querySelector("img")!;
    expect(image.getAttribute("src")).toContain("/messages/m-text/file?preview=1&ref=");
    expect(image.alt).toBe("shared image");
  });

  it("still offers a copy explicitly attached to this message when workspace sharing is closed", async () => {
    delete window.ogb;
    citationAccess = { default: false, bots: [] };
    files = [written({ source: "attachment", messageId: "m-text", path, available: true })];
    const host = await render("[report](" + path + ")", "author");
    expect(host.querySelector('button[title="Enregistrer une copie"]')).toBeTruthy();
  });

  it("discards a late file list from before a grant change", async () => {
    let finishOld!: (result: Response) => void;
    const old = new Promise<Response>((done) => { finishOld = done; });
    const denied = { files: [], citationAccess: { default: false, bots: [] } };
    vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(old).mockImplementation(async () => Response.json(denied)));
    const host = await render(text, "author");
    await act(async () => publishMissedFrames());
    await flush();
    finishOld(Response.json({ files: [], citationAccess: { default: true, bots: ["author"] } }));
    await flush();
    expect(host.querySelector("a, button")).toBeNull();
  });

  it("updates an open conversation when the author shares and revokes access", async () => {
    delete window.ogb;
    setLocale("en");
    citationAccess = { default: false, bots: [] };
    const host = await render(text, "author");
    expect(host.querySelectorAll("button")).toHaveLength(0);
    citationAccess = { default: false, bots: ["author"] };
    await act(async () => publishLiveFrame({ kind: "config" } as Parameters<typeof publishLiveFrame>[0]));
    await flush();
    expect(host.querySelectorAll('button[title="Save a copy"]')).toHaveLength(3);
    expect(host.querySelector("button button")).toBeNull();
    citationAccess = { default: false, bots: [] };
    await act(async () => publishMissedFrames());
    await flush();
    expect(host.querySelector("a, button")).toBeNull();
  });

  // Only a refusal the server sent hides a link: the server rechecks every download.
  it("keeps cited files linked on a server that sends no access answer", async () => {
    delete window.ogb;
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ files: [] })));
    const host = await render(text, "author");
    expect(host.querySelectorAll('button[title="Save a copy"]')).toHaveLength(3);
  });

  it("keeps the links it had when a later read of the list fails", async () => {
    delete window.ogb;
    setLocale("en");
    citationAccess = { default: false, bots: ["author"] };
    const host = await render(text, "author");
    expect(host.querySelectorAll('button[title="Save a copy"]')).toHaveLength(3);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "unavailable" }, { status: 503 })));
    await act(async () => publishLiveFrame({ kind: "config" } as Parameters<typeof publishLiveFrame>[0]));
    await flush();
    expect(host.querySelectorAll('button[title="Save a copy"]')).toHaveLength(3);
    await act(async () => publishMissedFrames());
    await flush();
    expect(host.querySelectorAll('button[title="Save a copy"]')).toHaveLength(3);
  });
});

describe("absolute local paths in inline code (#5393)", () => {
  const spaced = "/Users/ada/Documents/acme/Onboarding/Acme Corp inc/pages/AcmeCorp_Backups.drawio";

  it("links an absolute path with spaces even when the thread never listed it", async () => {
    const host = await render(`Le fichier \`${spaced}\` est prêt.`);
    const link = host.querySelector<HTMLButtonElement>("[data-file-link]");
    expect(link?.textContent).toContain("AcmeCorp_Backups.drawio");
    expect(host.querySelector("code")).toBeNull();
    await act(async () => link!.click());
    expect(openLocalFile).toHaveBeenCalledWith(spaced);
  });

  it("offers Show in Finder on right click for that path", async () => {
    const host = await render(`\`${spaced}\``);
    const link = host.querySelector<HTMLButtonElement>("[data-file-link]")!;
    await act(async () => { link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 20, clientY: 20 })); });
    const items = [...document.querySelectorAll('[data-file-link-menu] [role="menuitem"]')].map((item) => item.textContent);
    expect(items).toEqual(["Ouvrir", "Afficher dans le Finder", "Copier le chemin"]);
    await act(async () => (document.querySelectorAll<HTMLButtonElement>('[data-file-link-menu] [role="menuitem"]')[1]!).click());
    expect(revealInFolder).toHaveBeenCalledWith(spaced);
  });

  it("reports a missing absolute path on click", async () => {
    revealInFolder = vi.fn(async () => "missing");
    openLocalFile = vi.fn(async () => "missing");
    (window as unknown as { ogb: { openLocalFile: typeof openLocalFile; revealInFolder: typeof revealInFolder; localFilesExist: unknown; platform: string } }).ogb.openLocalFile = openLocalFile;
    (window as unknown as { ogb: { revealInFolder: typeof revealInFolder } }).ogb.revealInFolder = revealInFolder;
    const host = await render("`/Users/jc/missing-file.drawio`");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-file-link]")!.click());
    expect(openLocalFile).toHaveBeenCalledWith("/Users/jc/missing-file.drawio");
    expect(host.querySelector("[role='status']")?.textContent).toBe("Ce fichier n'est plus là.");
  });

  it("says why a program was shown in its folder instead of opened", async () => {
    openLocalFile = vi.fn(async () => "program");
    (window as unknown as { ogb: { openLocalFile: typeof openLocalFile } }).ogb.openLocalFile = openLocalFile;
    const host = await render("`/Users/ada/tools/run.command`");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-file-link]")!.click());
    expect(host.querySelector("[role='status']")?.textContent).toBe("Ce fichier démarre un programme : je te le montre dans son dossier au lieu de l'ouvrir. Tu peux changer ça dans Réglages > Autorisations.");
  });

  it("opens a Markdown link whose target encodes spaces (#5393)", async () => {
    const host = await render("[Sauvegardes](/Users/ada/Documents/acme/Onboarding/Acme%20Corp%20inc/pages/AcmeCorp_Backups.drawio)");
    // Absolute Markdown destinations use the #5018 reveal control.
    expect(host.textContent).toMatch(/Finder|folder|Sauvegardes/i);
  });
});

// M-20261210-026: a bot on the person's own computer wrote a file to the
// Desktop and said where in backticks. The link went to the server, which
// answered in English, drawn in red in the middle of the French sentence.
describe("a home folder path a bot wrote in inline code", () => {
  const said = "Voilà : `~/Desktop/croquis.svg` … Double-clique pour l'ouvrir.";
  const askedServer = () => vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/messages/"));
  const serverAnswers = (status: number) => vi.mocked(fetch).mockImplementation(async (input) => String(input).includes("/messages/")
    ? new Response(JSON.stringify({ error: "the linked file is unavailable" }), { status, headers: { "content-type": "application/json" } })
    : new Response(JSON.stringify({ files: [], citationAccess }), { status: 200, headers: { "content-type": "application/json" } }));
  const ogb = () => (window as unknown as { ogb: Record<string, unknown> }).ogb;

  it("opens with the default app in the desktop app on its own computer", async () => {
    files = [];
    ogb().localFilesExist = vi.fn(async (paths: string[]) => paths.map((path) => (path === "~/Desktop/croquis.svg" ? "/home/ada/Desktop/croquis.svg" : null)));
    const host = await render(said);
    const link = host.querySelector<HTMLButtonElement>("[data-file-link]");
    expect(link?.textContent).toContain("~/Desktop/croquis.svg");
    await act(async () => link!.click());
    expect(openLocalFile).toHaveBeenCalledWith("/home/ada/Desktop/croquis.svg");
    expect(askedServer()).toBe(false);
  });

  it("shows it in the Finder from the organization's page, which cannot open files itself", async () => {
    files = [];
    (window as unknown as { ogb: unknown }).ogb = { platform: "darwin", revealInFolder };
    const host = await render(said);
    const show = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Afficher dans le Finder"));
    await act(async () => show!.click());
    expect(revealInFolder).toHaveBeenCalledWith("~/Desktop/croquis.svg");
    expect(askedServer()).toBe(false);
  });

  it("says a missing file in the person's words, muted, never the server's English", async () => {
    delete (window as unknown as { ogb?: unknown }).ogb;
    serverAnswers(404);
    const host = await render(said);
    await act(async () => host.querySelector<HTMLButtonElement>('button[title="Enregistrer une copie"]')!.click());
    await flush();
    expect(host.textContent).toContain("Ce fichier n'est plus là.");
    expect(host.textContent).not.toContain("the linked file is unavailable");
    expect(host.querySelector("[data-file-link-failed]")?.getAttribute("title")).toBe("Ce fichier n'est plus là.");
    expect(host.querySelector(".text-danger, [role='alert']")).toBeNull();
  });

  it("says the person's computer is offline when the server cannot reach it", async () => {
    delete (window as unknown as { ogb?: unknown }).ogb;
    serverAnswers(503);
    const host = await render(said);
    await act(async () => host.querySelector<HTMLButtonElement>('button[title="Enregistrer une copie"]')!.click());
    await flush();
    expect(host.textContent).toContain("Ton ordinateur est hors ligne pour l'instant.");
    expect(host.textContent).not.toContain("the linked file is unavailable");
  });
});

describe("native copies of cited files", () => {
  const items = () => [...document.querySelectorAll<HTMLButtonElement>('[data-file-link-menu] [role="menuitem"]')];
  async function show(link: HTMLButtonElement, key?: string) {
    link.focus();
    await act(async () => {
      link.dispatchEvent(key ? new KeyboardEvent("keydown", { key, shiftKey: key === "F10", bubbles: true })
        : new MouseEvent("contextmenu", { bubbles: true, clientX: 20, clientY: 20 }));
    });
  }

  it.each(["en", "fr"] as const)("adds save to the existing file menu in %s", async (locale) => {
    setLocale(locale);
    files = [];
    const citedFileCopy = vi.fn(async (_path: string, save: boolean): Promise<string> => save ? "cancelled" : "available");
    Object.assign(window, { ogb: { platform: "linux", revealInFolder, citedFileCopy } });
    const host = await render("See `~/Desktop/report.pdf`.");
    const link = host.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
    const save = locale === "fr" ? "Enregistrer une copie" : "Save a copy";
    const reveal = locale === "fr" ? "Afficher dans le dossier" : "Show in folder";
    expect(host.textContent).not.toContain(save);
    expect(host.textContent).toContain(reveal);
    for (const key of ["ContextMenu", "F10"]) {
      await show(link, key);
      expect(items().map(item => item.textContent)).toEqual([reveal, save, locale === "fr" ? "Copier le chemin" : "Copy path"]);
      expect(document.activeElement).toBe(items()[0]);
      await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(items()).toHaveLength(0);
      expect(document.activeElement).toBe(link);
    }
    await show(link);
    await act(async () => items()[1]!.click());
    expect(citedFileCopy).toHaveBeenLastCalledWith("~/Desktop/report.pdf", true);
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(revealInFolder).not.toHaveBeenCalled();
    await show(link);
    citedFileCopy.mockRejectedValueOnce(new Error("internal"));
    await act(async () => items()[1]!.click());
    expect(host.querySelector('[role="status"]')?.textContent).toBe(locale === "fr" ? "Ce fichier n'a pas pu être enregistré" : "That file could not be saved");
    citedFileCopy.mockResolvedValueOnce("missing");
    await show(link);
    expect(items().map(item => item.textContent)).not.toContain(save);
  });

  it("preserves Open and Copy path for a named file", async () => {
    Object.assign(window.ogb!, { citedFileCopy: vi.fn(async () => "available") });
    const host = await render("Voici `pelican-a-velo.html`.");
    const link = host.querySelector<HTMLButtonElement>("[data-file-link]")!;
    expect(host.querySelectorAll("button")).toHaveLength(1);
    await show(link);
    expect(items().map(item => item.textContent)).toEqual(["Ouvrir", "Afficher dans le Finder", "Enregistrer une copie", "Copier le chemin"]);
  });
});
