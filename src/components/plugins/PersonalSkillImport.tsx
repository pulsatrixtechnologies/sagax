// Several SKILL.md files into the personal library at once. Each file reports
// on its own. A refused file does not drop the others.
import { useRef, useState, type MutableRefObject } from "react";
import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { ApiError, api } from "@/state/store";

interface ImportBody {
  installed?: Array<{ name?: string }>;
  refused?: Array<{ index?: number; error?: string }>;
}

export function PersonalSkillImport({ openRef }: { openRef: MutableRefObject<(() => void) | null> }) {
  const input = useRef<HTMLInputElement>(null);
  const [lines, setLines] = useState<Array<{ name: string; ok: boolean; detail?: string }>>([]);
  openRef.current = () => input.current?.click();

  const show = (files: File[], body: ImportBody) => {
    const installed = (body.installed ?? []).flatMap((item) => typeof item.name === "string" ? [{ name: item.name, ok: true }] : []);
    const refused = (body.refused ?? []).map((item) => ({
      name: files[item.index ?? -1]?.name ?? "skill",
      ok: false,
      detail: item.error ?? "",
    }));
    setLines([...installed, ...refused]);
  };

  const onChange = async (list: FileList | null) => {
    const files = [...(list ?? [])];
    if (input.current) input.current.value = "";
    if (!files.length) return;
    const texts = await Promise.all(files.map((file) => file.text()));
    try {
      const body = await api("/api/me/skills-library", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ texts }),
      }) as ImportBody;
      show(files, body);
    } catch (cause) {
      const body = cause instanceof ApiError ? cause.body as ImportBody | undefined : undefined;
      if (body && (Array.isArray(body.refused) || Array.isArray(body.installed))) show(files, body);
      else setLines([{ name: files[0]?.name ?? "skill", ok: false, detail: readableError(cause) }]);
    }
  };

  return (
    <div data-skill-import="">
      <p id="skill-import-help" className="sr-only">{t("connectApps.skill.importManyHelp")}</p>
      <input
        ref={input}
        type="file"
        multiple
        accept=".md,.markdown,text/markdown"
        className="hidden"
        aria-describedby="skill-import-help"
        data-skill-import-input=""
        onChange={(event) => void onChange(event.target.files)}
      />
      {lines.length > 0 && (
        <ul className="mx-6 mt-2 flex flex-col gap-1 text-[12px] sm:mx-8" data-skill-import-results="">
          {lines.map((line, index) => (
            <li key={`${line.name}-${index}`} data-skill-import-result={line.ok ? "installed" : "refused"}>
              {line.ok
                ? t("connectApps.skill.imported", { name: line.name })
                : t("connectApps.skill.importRefused", { name: line.name, detail: line.detail ?? "" })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
