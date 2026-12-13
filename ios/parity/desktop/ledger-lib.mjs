// Reads ios/parity/desktop/ledger.json and lists the Mac components that have
// no row in it. A notice, never a gate (D-20261209-057): nothing here throws
// for a missing row, and the callers always succeed.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";

export const LEDGER_PATH = join("ios", "parity", "desktop", "ledger.json");

export function loadLedger(root) {
  return JSON.parse(readFileSync(join(root, LEDGER_PATH), "utf8"));
}

/** Every screen-sized Mac component: src/components/**\/*.tsx, less tests and stories. */
export function macComponents(root) {
  const base = join(root, "src", "components");
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith(".tsx") && !/\.(test|dom\.test|stories|gallery)\.tsx$/.test(name)) found.push(relative(root, full));
    }
  };
  if (existsSync(base)) walk(base);
  return found.sort();
}

/** Does a ledger token ("src/components/A.tsx", "A.tsx", "Sidebar.tsx-parts/B.tsx", "dir/*") name this file? */
export function tokenNames(token, file) {
  // ST-107 names the integration independently of the vendor in its filename.
  if (token === "settings/linked-bot") return /(?:^|\/)settings\/Linked\w+BotSettings\.tsx$/.test(file);
  if (token.endsWith("/*")) {
    const dir = token.slice(0, -2);
    return file.includes(`/${dir}/`) || file.startsWith(`${dir}/`);
  }
  if (!token.includes("/")) return basename(file) === token;
  return file === token || file.endsWith(`/${token}`);
}

/** The Mac component files no row (and no macOnly entry) names, sorted. */
export function unledgered(root) {
  const ledger = loadLedger(root);
  const tokens = [...ledger.rows.flatMap((row) => row.mac), ...Object.keys(ledger.macOnly ?? {})];
  return macComponents(root).filter((file) => !tokens.some((token) => tokenNames(token, file)));
}

/** Issue-ready text: a title, a short why, the list grouped by folder. */
export function issueText(root, missing = unledgered(root)) {
  const ledger = loadLedger(root);
  const groups = new Map();
  for (const file of missing) {
    const dir = file.split("/").slice(0, -1).join("/");
    groups.set(dir, [...(groups.get(dir) ?? []), basename(file)]);
  }
  const lines = [
    `Title: iPad parity ledger: ${missing.length} Mac components have no row`,
    "",
    `The ledger (${LEDGER_PATH}, ${ledger.rows.length} rows, seeded against Mac commit ${ledger.macCommit}) lists each Mac screen and its iPad twin.`,
    `These component files under src/components are named by no row. This is a notice, not a gate: for each one add a row (Swift twin and verdict), or add it to "macOnly" with the reason (a helper, a Windows-only piece, a screen the iPad cannot have).`,
    "",
  ];
  for (const [dir, names] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`${dir}/ (${names.length})`);
    for (const name of names) lines.push(`- ${name}`);
    lines.push("");
  }
  return lines.join("\n");
}
