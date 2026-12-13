import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const PIN_FILE = "scripts/testing/file-size-ratchet.test.ts";
const PIN_LIST = /^const LINES: Record<string, number> = \{\r?\n([\s\S]*?)^\};/m;
const PIN_ROW = /^([ \t]*("(?:[^"\\\r\n]|\\.)+")[ \t]*:[ \t]*)(\d+)(,[^\r\n]*)(\r?\n)/gm;

export function countFileLines(file) {
  return readFileSync(file, "utf8").split("\n").length - 1;
}

function pinList(source) {
  const list = PIN_LIST.exec(source);
  if (!list) throw new Error(`Cannot find the pin list in ${PIN_FILE}`);
  return list;
}

export function readSizePins(source) {
  return new Map(Array.from(pinList(source)[1].matchAll(PIN_ROW), ([, , file, pin]) => [
    JSON.parse(file),
    Number(pin),
  ]));
}

export function lowerSizePins(root = ROOT) {
  const pinFile = join(root, PIN_FILE);
  const source = readFileSync(pinFile, "utf8");
  const list = pinList(source);

  const changes = [];
  const updatedRows = list[1].replace(PIN_ROW, (row, prefix, file, pin, suffix, newline) => {
    let lines;
    try {
      lines = countFileLines(join(root, JSON.parse(file)));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      changes.push(`- \`${file}\`: removed (file deleted, previously ${pin} lines)`);
      return "";
    }
    if (lines >= Number(pin)) return row;
    changes.push(`- \`${file}\`: ${pin} to ${lines} lines`);
    return `${prefix}${lines}${suffix}${newline}`;
  });
  if (updatedRows !== list[1]) {
    const start = list.index + list[0].indexOf("\n") + 1;
    writeFileSync(pinFile, source.slice(0, start) + updatedRows + source.slice(start + list[1].length));
  }
  return changes;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const change of lowerSizePins()) console.log(change);
}
