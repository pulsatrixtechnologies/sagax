import { gardenPage } from "./src/gallery/garden-page.ts";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { pageAppSample } from "./src/lib/page-app-samples.ts";
import { decodeSkinTokens } from "./src/lib/page-theme.ts";
import { geistFace } from "./server/geist-face.ts";
import { pageDocument } from "./server/pages/published-pages-render.ts";
import { siteIcon } from "./server/plugins/plugin-site-icon.ts";

// The gallery has no Sagax server: a page card's preview frame
// (/pages/preview/<id>/<n>) fell through to the app's index.html, which booted
// the whole app inside the card and showed its error screen (QA 0.8.66 F11).
// Answer it with a synthetic page instead, as the capture scripts do.
export function galleryPagePreview(): Plugin {
  // in the gallery's language (QA 0.8.67 G10): lang=fr showed an English report
  const page = (dark: boolean, fr: boolean) => `<!doctype html><html lang="${fr ? "fr" : "en"}"><head><meta charset="utf-8"></head><body style="font:16px/1.55 system-ui;margin:0;padding:72px 2rem 2rem;background:${dark ? "#0f1520" : "#fff"};color:${dark ? "#e8edf5" : "#111"}">
<h1 style="margin:0 0 .5rem">${fr ? "Rapport mensuel synthétique" : "Synthetic monthly report"}</h1><p>${fr ? "Billets fermés, délais de réponse et arriéré d'une équipe synthétique." : "Closed tickets, response times and backlog for a synthetic team."}</p>
${Array.from({ length: 3 }, (_, i) => `<h2>Section ${i + 1}</h2><p>${(fr ? "Chiffres et notes synthétiques. " : "Synthetic figures and notes. ").repeat(12)}</p>`).join("")}</body></html>`;
  return {
    name: "gallery-page-preview",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith("/pages/preview/")) return next();
        const theme = new URL(req.url, "http://gallery").searchParams.get("theme");
        // a sample of the pages gallery (#6419) is drawn as itself, in the
        // colour scheme the app's preview would give its frame
        const sample = pageAppSample(/^\/pages\/preview\/(sample-[a-z0-9-]+)\/1(?:\?|$)/.exec(req.url)?.[1] ?? "");
        if (sample) {
          const asked = new URL(req.url, "http://gallery").searchParams;
          const scheme = theme === "light" || theme === "dark" ? theme : undefined;
          const appearance = asked.get("appearance") === "own" ? "own" : "application";
          const skin = scheme ? decodeSkinTokens(asked.get("skin")) : undefined;
          res.setHeader("content-type", "text/html; charset=utf-8");
          res.end(pageDocument({ kind: sample.kind, title: sample.title, content: sample.content }, {
            ...(scheme ? { theme: scheme } : {}),
            appearance,
            ...(skin ? { skin } : {}),
            font: geistFace(),
          }));
          return;
        }
        // the frame's own URL has no lang and the app sends it with no
        // referrer: the gallery page sets a cookie (src/gallery/page-chat-real.tsx)
        const cookie = /(?:^|;\s*)sagax-gallery-lang=(\w+)/.exec(req.headers.cookie ?? "")?.[1];
        const lang = new URL(req.url, "http://gallery").searchParams.get("lang") ?? cookie;
        res.setHeader("content-type", "text/html; charset=utf-8");
        if (req.url.startsWith("/pages/preview/gardenPage01/")) {
          res.end(gardenPage(theme !== "light", lang === "fr"));
          return;
        }
        // annotation mode (src/gallery/page-viewer.html): the app only takes a
        // note from the frame inside the preview, so the synthetic page sits
        // in one and a click on a line posts the numbered note the server's
        // annotation script would post
        if (new URL(req.url, "http://gallery").searchParams.get("annotate") === "1" && !req.url.includes("inner=1")) {
          res.end(`<!doctype html><html><body style="margin:0"><iframe src="${req.url.replace(/"/g, "")}&inner=1" style="border:0;position:fixed;inset:0;width:100%;height:100%"></iframe></body></html>`);
          return;
        }
        res.end(page(theme !== "light", lang === "fr").replace("</body>", req.url.includes("inner=1") ? `<script>let n=0;document.addEventListener("click",(event)=>{const el=event.target.closest("h1,h2,p");if(!el)return;n+=1;el.style.outline="2px solid";top.postMessage({type:"sagax-page-annotation",v:1,n,tag:el.tagName.toLowerCase(),text:el.textContent.slice(0,150),path:"body > "+el.tagName.toLowerCase()},"*")})</script></body>` : "</body>"));
      });
    },
  };
}

// A bot's own picture, for the galleries that show one (src/gallery/mascot-sizes.tsx,
// the sidebar's ?picture=1). The app keeps its avatars on its attachment server,
// and a profile may only name one (shared/bot-avatar.ts), so every
// /api/attachments/<name>.png the gallery is asked for answers with the same
// synthetic portrait: a square the size of the box it is drawn in, so a
// picture's silhouette is its whole box, as a real photo's is.
export function galleryAttachmentImage(): Plugin {
  const portrait = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#2f6fed"/><circle cx="50" cy="38" r="18" fill="#f4f7ff"/><path d="M13 98c6-20 20-30 37-30s31 10 37 30z" fill="#f4f7ff"/></svg>`;
  return {
    name: "gallery-attachment-image",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!/^\/api\/attachments\/[A-Za-z0-9-]+\.(png|jpg|gif|webp)/.test(req.url ?? "")) return next();
        res.setHeader("content-type", "image/svg+xml");
        res.setHeader("cache-control", "no-store");
        res.end(portrait);
      });
    },
  };
}

// A plugin's site mark, for the galleries that show one (#10462): the app
// asks the Sagax server, which takes the mark from the plugin's own domain and
// keeps it. The gallery has no server, so it runs the same fetch here, and the
// captured mark is the site's own, as on the app.
export function galleryPluginIcon(): Plugin {
  return {
    name: "gallery-plugin-icon",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "", "http://gallery");
        if (url.pathname !== "/api/plugins/icon") return next();
        const icon = await siteIcon(url.searchParams.get("domain") ?? "");
        if (!icon) {
          res.statusCode = 404;
          res.end("{}");
          return;
        }
        res.setHeader("content-type", icon.type);
        res.setHeader("cache-control", "no-store");
        res.end(icon.bytes);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), galleryPagePreview(), galleryAttachmentImage(), galleryPluginIcon()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  root: path.resolve(__dirname),
  publicDir: path.resolve(__dirname, "public"),
  server: {
    port: 5199,
    strictPort: true,
    // A worktree's node_modules is often a link to another checkout: let the
    // gallery serve its fonts from there too (dev server only).
    fs: { allow: [path.resolve(__dirname), fs.realpathSync(path.resolve(__dirname, "node_modules"))] },
  },
  build: {
    outDir: path.resolve(__dirname, "dist-gallery"),
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(__dirname, "src/gallery/video-widgets.html"),
    },
  },
});
