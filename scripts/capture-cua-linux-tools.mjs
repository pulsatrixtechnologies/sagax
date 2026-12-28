// Record the Linux wheel pinned in container-computer.ts, without a desktop:
// node scripts/capture-cua-linux-tools.mjs | cua-driver mcp > frames.jsonl
// { node scripts/capture-cua-linux-tools.mjs; node scripts/capture-cua-linux-tools.mjs --reads < frames.jsonl; } | cua-driver mcp > complete.jsonl
// node scripts/capture-cua-linux-tools.mjs --save < complete.jsonl
// Cua Driver MCP discovery (MIT, see third_party/cua-driver/LICENSE.md).
import { readFileSync, writeFileSync } from "node:fs";
import { CUA_DRIVER_VERSION } from "../server/computer/container-computer.ts";

if (process.argv.length === 2) {
  const requests = [
    { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fixture", version: "1" } } },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list" },
    { id: 3, method: "resources/list" },
    { id: 4, method: "skills/list" },
  ];
  for (const request of requests) console.log(JSON.stringify({ jsonrpc: "2.0", ...request }));
  process.exit(0);
}
if (!["--save", "--reads"].includes(process.argv[2])) throw new Error("Expected --reads or --save to record the driver response");
const output = readFileSync(0, "utf8");
const frames = output.trim().split("\n").map(line => JSON.parse(line));
const result = id => frames.find(frame => frame.id === id)?.result;
const initialize = result(1);
const version = initialize?.serverInfo?.version;
const tools = result(2)?.tools;
const resources = result(3)?.resources;
const skills = result(4)?.skills;
if (version !== CUA_DRIVER_VERSION || !initialize.instructions || !initialize.capabilities?.resources ||
    !initialize.capabilities.extensions?.["io.modelcontextprotocol/skills"] ||
    [tools, resources, skills].some(items => !Array.isArray(items) || !items.length) ||
    [2, 3, 4].some(id => result(id).nextCursor)) {
  throw new Error(`Expected complete Linux discovery for Cua Driver ${CUA_DRIVER_VERSION}`);
}
const uris = [...new Set([...resources, ...skills.flatMap(skill => [skill, ...skill.resources])].map(item => item.uri))];
if (process.argv[2] === "--reads") {
  uris.forEach((uri, i) => console.log(JSON.stringify({ jsonrpc: "2.0", id: 10 + i, method: "resources/read", params: { uri } })));
  process.exit(0);
}
const reads = uris.map((uri, i) => {
  const read = result(10 + i);
  if (read?.contents?.[0]?.uri !== uri) throw new Error(`Missing resource ${uri}`);
  return read;
});
const { tools: definitions, ...toolMetadata } = result(2);
const discovery = { version, initialize, resources, skills, reads, toolMetadata };
const rows = definitions.map(tool => "    " + JSON.stringify(tool)).join(",\n");
const header = Object.entries(discovery).map(([key, value]) => `  "${key}": ${JSON.stringify(value)}`).join(",\n");
writeFileSync(new URL("../server/computer/cua-linux-tools.json", import.meta.url),
  `{\n${header},\n  "tools": [\n${rows}\n  ]\n}\n`);
