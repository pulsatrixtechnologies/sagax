import fs from "node:fs/promises";
import path from "node:path";
import { assertOutsideProtected } from "./shared-computer-access.mjs";

export function validReturnOperation(op) {
  if (op.returnRead !== undefined && (op.returnRead !== true || op.action !== "read_file")) return false;
  if (op.transferId === undefined) return true;
  return op.action === "write_file" && op.exclusive === true && op.encoding === "base64" &&
    typeof op.transferId === "string" && /^[a-f0-9-]{36}$/.test(op.transferId) &&
    typeof op.final === "boolean" && Number.isSafeInteger(op.offset) && op.offset >= 0 &&
    typeof op.content === "string";
}

// Check from the root down before creating any missing folder. A link at
// the leaf is an occupied name on create, never proof of a completed write.
export async function checkReturnPath(target, read = false) {
  const root = path.parse(target).root;
  let current = root;
  for (const part of target.slice(root.length).split(path.sep)) {
    current = path.join(current, part);
    if (!read && current === target) break;
    const info = await fs.lstat(current).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!info) break;
    if (info.isSymbolicLink()) throw new Error("The return path contains a link.");
  }
}

// Returns are serialized per computer. Only the live registration owns
// unfinished bytes. Starting over discards a cut transfer.
function collect(returns, target, op, data) {
  if (!returns || !validReturnOperation(op)) throw new Error("Invalid return chunk");
  if (op.offset === 0) {
    returns.clear();
    returns.set(op.transferId, { target, parts: [], size: 0 });
  }
  const pending = returns.get(op.transferId);
  if (!pending || pending.target !== target || pending.size !== op.offset) {
    returns.delete(op.transferId);
    throw new Error("Return chunks out of order");
  }
  pending.parts.push(data);
  pending.size += data.length;
  if (!op.final) return null;
  returns.delete(op.transferId);
  return Buffer.concat(pending.parts);
}

export async function writeDesktopFile(target, op, roots, returns) {
  if (op.exclusive) await checkReturnPath(target);
  await assertOutsideProtected(roots, target);
  const chunk = Buffer.from(op.content ?? "", op.encoding === "base64" ? "base64" : "utf8");
  if (chunk.length > 1024 * 1024) throw new Error("Files are limited to 1 MiB per write");
  const data = op.transferId === undefined ? chunk : collect(returns, target, op, chunk);
  if (!data) return "ok";
  const parent = path.dirname(target);
  await fs.mkdir(parent, { recursive: true });
  await assertOutsideProtected(roots, target);
  if (!op.exclusive) await fs.writeFile(target, data);
  else {
    await checkReturnPath(target);
    const dir = await fs.mkdtemp(path.join(parent, ".return-"));
    const staged = path.join(dir, "file");
    try {
      await fs.writeFile(staged, data, { flag: "wx", mode: 0o600 });
      await checkReturnPath(staged);
      await assertOutsideProtected(roots, target);
      // Same-volume link publishes complete bytes without replacing a name.
      await fs.link(staged, target);
    } finally {
      await fs.unlink(staged).catch(() => {});
      await fs.rmdir(dir).catch(() => {});
    }
  }
  return `wrote ${data.length} bytes to ${target}`;
}
