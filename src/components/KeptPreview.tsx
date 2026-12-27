import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { filePreviewKind } from "@/lib/file-preview";
import { ChatMarkdown } from "./ChatMarkdown";

export function KeptPreview({ name, url }: { name: string; url: string }) {
  const [value, setValue] = useState("");
  const kind = filePreviewKind({ name, size: null, available: true });
  const pdf = /\.pdf$/i.test(name);
  useEffect(() => {
    const abort = new AbortController();
    let objectUrl = "";
    if (kind === "text" || pdf) {
      void fetch(url, { signal: abort.signal }).then(async response => {
        if (!response.ok) throw new Error();
        const data = pdf ? await response.blob() : await response.text();
        if (abort.signal.aborted) return;
        setValue(typeof data === "string" ? data : (objectUrl = URL.createObjectURL(data.slice(0, data.size, "application/pdf"))));
      }).catch(() => { if (!abort.signal.aborted) setValue(t("kept.error")); });
    }
    return () => { abort.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [url, kind, pdf]);
  if (pdf && value.startsWith("blob:")) return <iframe title={name} className="h-[75vh] w-full" src={value} />;
  if (kind === "image") return <img alt={name} src={url} />;
  if (/\.md$/i.test(name)) return <ChatMarkdown text={value} />;
  return <pre className="whitespace-pre-wrap break-words">{kind === "meta" && !pdf ? t("kept.binary") : value}</pre>;
}
