// Loads the fence parser in a plain Node process: extensionless TypeScript,
// the "@/" alias, and JSON packs. import.meta.env exists only under Vite.
import { existsSync, readFileSync, statSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { dirname, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
const FILE_SUFFIXES = [".ts", ".tsx", ".mjs", ".js", ".json"];

function fileWithExtension(absolute) {
  const tries = [];
  if (/\.(?:ts|tsx|mjs|js|json)$/.test(absolute)) tries.push(absolute);
  else {
    for (const suffix of FILE_SUFFIXES) {
      tries.push(absolute + suffix);
      tries.push(join(absolute, `index${suffix}`));
    }
  }
  for (const candidate of tries) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return undefined;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    let absolute;
    if (specifier.startsWith("@/")) absolute = join(SRC, specifier.slice(2));
    else if (specifier.startsWith("./") || specifier.startsWith("../")) {
      const parent = context.parentURL ? dirname(fileURLToPath(context.parentURL)) : SRC;
      absolute = join(parent, specifier);
    }
    if (absolute) {
      const file = fileWithExtension(absolute);
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, _context, nextLoad) {
    if (!url.startsWith("file:")) return nextLoad(url, _context);
    const path = fileURLToPath(url);
    if (!path.startsWith(`${SRC}${sep}`)) return nextLoad(url, _context);
    if (path.endsWith(".json")) {
      return {
        format: "module",
        source: `export default ${readFileSync(path, "utf8")};\n`,
        shortCircuit: true,
      };
    }
    if (!path.endsWith(".ts") && !path.endsWith(".tsx") && !path.endsWith(".mjs") && !path.endsWith(".js")) {
      return nextLoad(url, _context);
    }
    let source = readFileSync(path, "utf8");
    if (path.endsWith(".ts") || path.endsWith(".tsx")) source = stripTypeScriptTypes(source, { mode: "strip" });
    if (source.includes("import.meta.env")) {
      source = source.replaceAll("import.meta.env", "(globalThis.__importMetaEnv ??= {})");
    }
    return { format: "module", source, shortCircuit: true };
  },
});
