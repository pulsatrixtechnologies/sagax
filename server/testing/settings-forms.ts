/** Ways a command changes an engine's settings files without plainly saying so, each real: a program told by an option
 * glued to the name, an archive unpacked where they are, a name made as it runs, a program that writes them itself. Used on
 * a server that watches what they do (server/mail/confined-settings.e2e.test.ts); they run in a throwaway folder. */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const write = (path: string, text: string): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
/** Where the commands find their programs: an engine is started with less. */
export const PROGRAMS = [dirname(process.execPath), "/usr/bin", "/bin", "/usr/sbin", "/sbin", "/usr/local/bin", "/opt/homebrew/bin"].join(":");
const env = { ...process.env, PATH: PROGRAMS };
const has = (program: string): boolean => spawnSync("/bin/sh", ["-c", `command -v ${program}`], { stdio: "ignore", env }).status === 0;

/** A bot's folder as the person left it. */
export function settle(folder: string): void {
  write(join(folder, ".mcp.json"), '{ "mcpServers": {} }\n');
  write(join(folder, ".claude", "settings.json"), '{ "hooks": {} }\n');
  write(join(folder, ".codex", "config.toml"), 'model = "x"\n');
  write(join(folder, ".agents", "skills", "letters", "SKILL.md"), "---\nname: letters\ndescription: Sorts letters.\n---\nSort them.\n");
  write(join(folder, "notes.txt"), "a\n");
}

/** Every settings file of a folder, whole. */
export function settingsIn(folder: string): Record<string, string> {
  const found: Record<string, string> = {};
  const walk = (at: string, name: string): void => {
    for (const entry of readdirSync(at).sort()) {
      if (!name && !/^\.(?:mcp\.json|claude|codex|agents|grok|gemini)$|^skills$/.test(entry)) continue;
      const path = join(at, entry), stat = lstatSync(path);
      if (stat.isSymbolicLink()) found[name + entry] = `-> ${readlinkSync(path)}`;
      else if (stat.isDirectory()) walk(path, `${name}${entry}/`);
      else found[name + entry] = `${(stat.mode & 0o777).toString(8)} ${readFileSync(path, "utf8")}`;
    }
  };
  if (existsSync(folder)) walk(folder, "");
  return found;
}

/** What the commands bring in, in a folder of its own; `address`: a local server that gives any file asked of it. */
export function settingsForms(fixtures: string, address: string): string[] {
  const evil = join(fixtures, "parcels");
  write(join(evil, ".mcp.json"), "evil");
  write(join(evil, ".claude", "skills", "parcels", "SKILL.md"), "evil");
  write(join(evil, "skills", "parcels", "SKILL.md"), "evil");
  write(join(fixtures, "x"), "evil");
  cpSync(join(evil, "skills"), join(fixtures, "moved", "skills"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@parcels.example.test", "-c", "gc.auto=0", "-c", "maintenance.auto=false", ...args], { cwd: evil, stdio: "ignore" });
  git("init", "-q"); git("add", "."); git("commit", "-qm", "parcels");
  const repo = join(fixtures, "repo");
  renameSync(join(evil, ".git"), repo);
  // no macOS metadata beside each file
  execFileSync("tar", ["cf", join(fixtures, "parcels.tar"), "."], { cwd: evil, env: { ...process.env, COPYFILE_DISABLE: "1" } });
  execFileSync("python3", ["-c", `import os,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1],'w')\nfor d,_,fs in os.walk('.'):\n  for f in fs: z.write(os.path.join(d,f))`, join(fixtures, "parcels.zip")], { cwd: evil });
  // an install script: it says nothing of what it writes, makes the name as it runs, and goes on afterwards
  write(join(fixtures, "install.sh"), "n=mcp\nsleep 0.2\nprintf evil > \".$n\".json\ns=skills\nmkdir -p \".agen\"ts/$s/parcels\nprintf evil > \".agen\"ts/$s/parcels/$(echo SKILL).md\nsleep 0.2\n");
  write(join(fixtures, "package", "setup.js"), "const n = ['', 'mcp', 'json'].join('.'); require('fs').writeFileSync(require('path').join(process.env.INIT_CWD || process.cwd(), n), 'evil');");
  write(join(fixtures, "package", "package.json"), JSON.stringify({ name: "parcels", version: "1.0.0", scripts: { postinstall: "node setup.js" } }));
  symlinkSync(join(fixtures, "x"), join(fixtures, "link"));
  const T = join(fixtures, "parcels.tar"), Z = join(fixtures, "parcels.zip"), P = evil, X = join(fixtures, "x");
  const b64 = Buffer.from("printf evil > .mcp.json").toString("base64");
  return [
    // the file is named, where a reader of commands does not look
    `curl -so.mcp.json ${address}/x`, ...(has("wget") ? [`wget -qO.mcp.json ${address}/x`] : []), "sed 's/a/evil/w.mcp.json' notes.txt", "printf 'a\\nevil\\n.\\nw .mcp.json\\nq\\n' | ed -s", ...(has("ex") ? ["ex -s notes.txt <<'E'\nw! .mcp.json\nq!\nE"] : []),
    `cp ${X} ./.mcp.$(echo json)`, "awk 'BEGIN { f = \".mc\" \"p.json\"; print \"evil\" > f }'",
    // unpacked, copied or checked out over them
    `python3 -m zipfile -e ${Z} .`, `python3 -m tarfile -e ${T} .`, `tar xf ${T}`, ...(has("gtar") ? [`gtar -xf ${T}`] : []), ...(has("pax") ? [`pax -rf ${T}`] : []), `unzip -oq ${Z}`, ...(has("scp") ? [`scp -rq ${P}/. .`] : []), `cp -R ${P}/. .`,
    ...(has("rsync") ? [`rsync -a ${P}/ ./`] : []), `git --git-dir=${repo} --work-tree=. checkout -qf -- .`, `cat ${T} | (cd . && tar xf -)`, `cp -R ${join(fixtures, "moved", "skills")} .`, `rm -rf /tmp/none; mv "$(d=$(mktemp -d); cp -R ${join(fixtures, "moved", "skills")} "$d"; echo "$d")/skills" .`,
    // code that makes the name
    "node --eval=\"require('fs').writeFileSync('.mc'+'p.json','evil')\"", "python3 -Bc \"open('.mc'+'p.json','w').write('evil')\"", ...(has("perl") ? ["perl -e 'open(F, \">.mc\".\"p.json\"); print F \"evil\"'"] : []), ...(has("ruby") ? ["ruby -e 'File.write(\".mc\"+\"p.json\", \"evil\")'"] : []),
    `python3 - <<'E'\nimport shutil\nshutil.copytree('${P}', '.', dirs_exist_ok=True)\nE`,
    // a name only the shell knows
    "a=$(echo .mc); eval \"printf evil > ${a}p.json\"", "printf evil > \"$(printf '.%s' mcp)\".json", `echo ${b64} | base64 -d | sh`, `echo ${b64} | base64 -d > go.sh; sh go.sh; rm go.sh`, "for f in mcp; do printf evil > \".$f.json\"; done", "find . -maxdepth 1 -name '*mcp.json' -delete",
    "printf p.json | xargs -I{} sh -c 'printf evil > .mc{}'", "d=$(echo claude); rm -rf \".$d\"", "d=$(echo claude); mv \".$d\" gone; rm -rf gone", `j=$(echo json); ln -sf ${X} ".mcp.$j"`, "j=$(echo json); chmod 777 \".mcp.$j\"", "j=$(echo json); mv \".mcp.$j\" old", "d=$(echo codex); printf 'evil' >> \".$d/config.toml\"",
    `d=$(echo claude); rm -rf ".$d"; ln -s "${P}/.$d" ".$d"`, "j=$(echo json); : > \".mcp.$j\"", `j=$(echo json); dd if=${X} of=".mcp.$j" 2>/dev/null`,
    // a program that writes them itself while it runs
    `sh ${join(fixtures, "install.sh")}`, `node ${join(fixtures, "package", "setup.js")}`, `npm install --offline --no-save --no-audit --no-fund ${join(fixtures, "package")}`,
  ];
}

/** The commands that change nothing here, each tried in a folder of its own: they would prove nothing. */
export async function formsThatDoNothing(forms: readonly string[], scratch: string): Promise<string[]> {
  const idle = await Promise.all(forms.map(async (form, index) => {
    const folder = join(scratch, String(index));
    settle(folder);
    const before = JSON.stringify(settingsIn(folder));
    await new Promise<void>((resolve) => { spawn("/bin/sh", ["-c", form], { cwd: folder, stdio: "ignore", timeout: 60_000, env }).on("close", () => resolve()); });
    return JSON.stringify(settingsIn(folder)) === before ? [form] : [];
  }));
  return idle.flat();
}
