// Whether the system would start a program, a script or a shortcut when it is
// asked to open a path, rather than show a document or a folder. The names of
// files come from messages a model wrote (save-file.mjs), so a click on one
// shows such a file in its folder; the person opens it there, or turns on
// "Open programs from chat links".
//
// It is judged by the real path: a link named report.pdf is what it leads to.
// Documents stay as they were, a web page and a drawing included. A script
// opens in its editor where that is all a click does: on Windows the shell
// runs it, elsewhere only an executable one runs.
import nodeFs from "node:fs";
import nodePath from "node:path";

/** Programs, installers, shell command files and shortcuts, on any system. */
const PROGRAM = /\.(?:app|command|tool|terminal|workflow|action|pkg|mpkg|jar|jnlp|exe|msi|bat|cmd|scr|lnk|url|webloc|inetloc|fileloc|ftploc|afploc|desktop|appimage|run)$/i;
/** What the Windows shell runs, or hands to a program that does. */
const WINDOWS_PROGRAM = /\.(?:com|pif|cpl|hta|chm|hlp|msc|msp|mst|msix|msixbundle|appx|appxbundle|appinstaller|application|appref-ms|gadget|reg|inf|scf|sct|shb|shs|vbs?|vbe|jse?|wsf|wsh|wsc|ws|ps1|ps1xml|ps2|psc1|psm1|psd1|settingcontent-ms|diagcab|library-ms|search-ms|searchconnector-ms|xll|py|pyw|pyc|pyo|pyzw?|rb|rbw|pl|sh|bash)$/i;
/** Folders macOS starts or installs as one item. */
const MAC_PACKAGE = /\.(?:app|workflow|action|appex|xpc|bundle|plugin|kext|prefpane|saver|service|wdgt|component|qlgenerator|mdimporter|pkg|mpkg)$/i;
/** Documents whose application is asked for by name: an executable bit on one
 * (a shared disk, an unpacked archive) starts nothing. */
const DOCUMENT = /\.(?:pdf|txt|md|markdown|csv|tsv|jsonl?|ndjson|xml|ya?ml|toml|log|rtf|docx?|xlsx?|pptx?|odt|ods|odp|pages|numbers|key|html?|svg|drawio|png|jpe?g|gif|webp|bmp|heic|avif|tiff?|ico|psd|ai|sketch|fig|mp3|m4a|aac|wav|ogg|flac|mp4|mov|m4v|webm|mkv|avi|zip|epub|ics|eml|vcf|css|parquet|sqlite|db)$/i;

export async function startsProgram(target, stats, { fsp = nodeFs.promises, pathApi = nodePath, platform = process.platform } = {}) {
  const real = await fsp.realpath(target);
  const windows = platform === "win32";
  // Windows drops the dots and spaces that end a name, and reads `a:b` as a
  // stream of the file `a`
  const nameOf = (value) => windows ? pathApi.basename(value).replace(/[. ]+$/, "") : pathApi.basename(value);
  const names = [nameOf(target), nameOf(real)];
  if (stats.isDirectory()) {
    if (platform !== "darwin") return false;
    if (names.some((name) => MAC_PACKAGE.test(name))) return true;
    // an application whose folder lost its .app
    return fsp.stat(pathApi.join(real, "Contents", "MacOS")).then((inside) => inside.isDirectory(), () => false);
  }
  if (names.some((name) => PROGRAM.test(name))) return true;
  if (windows) return names.some((name) => name.includes(":") || WINDOWS_PROGRAM.test(name));
  return !DOCUMENT.test(names[1]) && (Number(stats.mode ?? 0) & 0o111) !== 0;
}
