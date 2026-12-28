// Record the Linux wheel pinned in container-computer.ts, without a desktop:
// node scripts/capture-cua-linux-tools.mjs | cua-driver mcp > frames.jsonl
// node scripts/capture-cua-linux-tools.mjs --save < frames.jsonl
// Cua Driver tool definitions (MIT, see third_party/cua-driver/LICENSE.md).
import { readFileSync, writeFileSync } from "node:fs";
import { CUA_DRIVER_VERSION } from "../server/computer/container-computer.ts";

if (process.argv.length === 2) {
  const requests = [
    { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fixture", version: "1" } } },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list" },
  ];
  for (const request of requests) console.log(JSON.stringify({ jsonrpc: "2.0", ...request }));
  process.exit(0);
}
if (process.argv[2] !== "--save") throw new Error("Expected --save to record the driver response");
const output = readFileSync(0, "utf8");
const frames = output.trim().split("\n").map(line => JSON.parse(line));
const version = frames.find(frame => frame.id === 1)?.result?.serverInfo?.version;
const list = frames.find(frame => frame.id === 2)?.result;
if (version !== CUA_DRIVER_VERSION || !Array.isArray(list?.tools) || !list.tools.length || list.nextCursor) {
  throw new Error(`Expected a complete Linux tools/list for Cua Driver ${CUA_DRIVER_VERSION}`);
}
const rows = list.tools.map(tool => "    " + JSON.stringify(tool)).join(",\n");
writeFileSync(new URL("../server/computer/cua-linux-tools.json", import.meta.url),
  `{\n  "version": "${version}",\n  "tools": [\n${rows}\n  ]\n}\n`);
