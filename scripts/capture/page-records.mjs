#!/usr/bin/env node
/**
 * Headless captures of the Records sample page (#6437).
 * Light and dark, desktop and phone, before and after a bot put.
 * Channel chrome, headless. No window. Pass --out for the PNG directory.
 * Without --out, the files go to a temporary directory.
 *   node scripts/capture/page-records.mjs --out DIR
 */
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const outDir = resolve(arg("--out") ?? join(tmpdir(), "page-records-captures"));
await mkdir(outDir, { recursive: true });

const records = await import(pathToFileURL(join(root, "src/lib/page-apps/records.ts")).href);
const capsOf = await import(pathToFileURL(join(root, "shared/page-capabilities.ts")).href);
const storeMod = await import(pathToFileURL(join(root, "server/pages/page-store.ts")).href);
const tool = await import(pathToFileURL(join(root, "server/pages/page-records.ts")).href);

const html = records.recordsPageHtml();
const declared = capsOf.pageCapabilitiesOf(html);
const pageId = "page-rec1";
const page = {
  id: pageId,
  botId: "bot-a",
  threadId: "thread-a",
  ownerId: "person-a",
  status: "published",
  currentVersion: 1,
  versions: [{ n: 1 }],
};
const store = new storeMod.PageStore(null);
const caller = { botId: "bot-a", threadId: "thread-a", personId: "person-a", room: false, confidential: false };
const run = (body) => tool.runPageRecords({
  getPage: (id) => (id === pageId ? page : null),
  capabilities: () => declared,
  stateReadOnlyForData: () => false,
  ownerBytes: () => 0,
  readerHandle: (_id, by) => `h-${by}`,
  store,
}, caller, body);

for (const row of records.RECORDS_ROWS) {
  const put = run({ page_id: pageId, collection: records.RECORDS_COLLECTION, action: "put", id: row.id, value: row });
  if (put.status !== 200) throw new Error(`seed ${row.id} failed`);
}

const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CAPTURE_CHROMIUM ? { executablePath: process.env.CAPTURE_CHROMIUM } : { channel: "chrome" }),
});

const shots = [
  ["desktop", { width: 1280, height: 800 }],
  ["phone", { width: 390, height: 844 }],
];

async function shoot(prefix, expectText, init) {
  for (const theme of ["light", "dark"]) {
    for (const [kind, viewport] of shots) {
      const context = await browser.newContext({ viewport, colorScheme: theme, deviceScaleFactor: 1 });
      try {
        if (init) await context.addInitScript(init.fn, init.arg);
        const pageView = await context.newPage();
        await pageView.setContent(html, { waitUntil: "load" });
        await pageView.getByText(expectText, { exact: true }).waitFor();
        await pageView.screenshot({ path: join(outDir, `${prefix}-${theme}-${kind}.png`), fullPage: true });
      } finally {
        await context.close();
      }
    }
  }
}

try {
  await shoot("before", "Northwind");
  const added = records.RECORDS_ADDED;
  const put = run({ page_id: pageId, collection: records.RECORDS_COLLECTION, action: "put", id: added.id, value: added });
  if (put.status !== 200) throw new Error("bot put failed");
  const listed = run({ page_id: pageId, collection: records.RECORDS_COLLECTION, action: "list" });
  const docs = listed.body.docs;
  if (!Array.isArray(docs) || !docs.some((doc) => doc.value && doc.value.place === added.place)) throw new Error("list missed the put");
  await shoot("after", added.place, {
    fn: (rows) => {
      window.sagax = { store: { collection: () => ({ list: () => Promise.resolve(rows) }) } };
    },
    arg: docs,
  });
} finally {
  await browser.close();
}

console.log(`wrote 8 captures in ${outDir}`);
