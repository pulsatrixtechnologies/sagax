/** Document types the composer accepts, by file extension. Kept out of
 * composer-attachments.ts, which reads them from here. */

export const DOCUMENT_MIMES: Readonly<Record<string, string>> = {
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  pdf: "application/pdf",
  evtx: "application/x-ms-evtx",
  // Plain-text config a browser often types as nothing (#5005). Each
  // extension that fits a stored name keeps its own type; .properties is
  // longer than that name allows, so it rides as text.
  conf: "text/x-conf",
  cfg: "text/x-cfg",
  ini: "text/x-ini",
  cnf: "text/x-cnf",
  env: "text/x-env",
  toml: "text/x-toml",
  yaml: "text/x-yaml",
  yml: "text/x-yml",
  ps1: "text/x-powershell",
  psm1: "text/x-powershell-module",
  psd1: "text/x-powershell-data",
  bat: "text/x-bat",
  cmd: "text/x-cmd",
  sh: "text/x-shellscript",
  py: "text/x-python",
  vbs: "text/x-vbs",
  reg: "text/x-reg",
  kix: "text/x-kix",
  // A draw.io diagram a browser types as nothing (#7158). A plain .xml is
  // not here: only a browser that declares "application/xml" sends one.
  drawio: "application/x-drawio",
  properties: "text/plain",
  rtf: "application/rtf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
};
