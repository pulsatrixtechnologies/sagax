import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

export function validReturnChunk(operation) {
  return operation.exclusive === true && typeof operation.transfer === "string" &&
    /^[a-f0-9-]{36}$/.test(operation.transfer) && Number.isSafeInteger(operation.position) &&
    operation.position >= 0 && typeof operation.final === "boolean";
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

async function checkStage(entry) {
  await checkReturnPath(entry.temp, true);
  const current = await fs.lstat(entry.temp, { bigint: true });
  const original = await entry.handle.stat({ bigint: true });
  if (current.dev !== original.dev || current.ino !== original.ino) throw new Error("Return staging file changed");
}

// Keep the handle private across chunks. Publishing with link is atomic and
// fails if the name (even a symlink) has appeared during the transfer.
const returnsInFlight = new Map();
async function receiveReturn(target, { transfer, position, final }, data) {
  let entry = returnsInFlight.get(transfer);
  if (!entry && position === 0) {
    const temp = path.join(path.dirname(target), ".return-" + randomUUID());
    const handle = await fs.open(temp, "wx", 0o600);
    entry = { temp, target, handle, offset: 0 };
    returnsInFlight.set(transfer, entry);
  }
  if (!entry || entry.target !== target || entry.offset !== position || entry.busy) throw new Error("Return chunks out of order");
  entry.busy = true;
  clearTimeout(entry.timer);
  const discard = async () => {
    returnsInFlight.delete(transfer);
    try {
      await checkStage(entry);
      await fs.unlink(entry.temp);
    } catch { /* Never remove a replacement. */ }
    finally { await entry.handle.close().catch(() => {}); }
  };
  try {
    await entry.handle.writeFile(data);
    entry.offset += data.length;
    if (final) {
      await checkStage(entry);
      await fs.link(entry.temp, target);
      await discard();
    } else {
      entry.busy = false;
      entry.timer = setTimeout(discard, 180000);
      entry.timer.unref();
    }
    return { content: [{ type: "text", text: "received " + entry.offset }] };
  } catch (error) {
    await discard();
    throw error;
  }
}

export async function writeDesktopFile(target, operation, checkParents) {
  const data = Buffer.from(operation.content ?? "", operation.encoding === "base64" ? "base64" : "utf8");
  // The ordinary tool still takes one write. A return's size is independent
  // of this per-message bound.
  if (data.length > 1024 * 1024) throw new Error("Files are limited to 1 MiB per write");
  if (operation.exclusive) await checkReturnPath(target);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await checkParents();
  if (operation.exclusive) await checkReturnPath(target);
  try {
    if (operation.transfer) return await receiveReturn(target, operation, data);
    await fs.writeFile(target, data, { flag: operation.exclusive === true ? "wx" : "w" });
  } catch (error) {
    // Windows can report the missing target of a dangling link instead
    // of EEXIST. Inspect the name itself without following the link.
    // Only a failure to claim the final name is a collision. Preserve
    // errors while receiving chunks or writing the temporary file.
    if (operation.exclusive && error.syscall === (operation.transfer ? "link" : "open")) {
      const entry = await fs.lstat(target).catch(() => undefined);
      if (entry?.isDirectory()) throw new Error("The destination is a folder.", { cause: error });
      if (entry?.isSymbolicLink() && error.code !== "EEXIST") {
        throw Object.assign(new Error("EEXIST: destination is a symbolic link", { cause: error }), { code: "EEXIST" });
      }
    }
    throw error;
  }
  return { content: [{ type: "text", text: "wrote " + data.length + " bytes to " + target }] };
}
