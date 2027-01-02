import { describe, expect, it } from "vitest";

import {
  buildWidgetDocument,
  clampWidgetHeight,
  compareCells,
  emailMailtoUrl,
  emailPlainBody,
  emailPlainText,
  formatTick,
  headingSlug,
  isInlineRasterDataUrl,
  MAILTO_MAX_LENGTH,
  nextSort,
  niceTicks,
  numericColumns,
  parseCalloutMarker,
  draftChartSpec,
  parseChartSpec,
  parseDelimited,
  parseEmailBlock,
  parseNumeric,
  keepsReadingWidth,
  prefersWideBubble,
  startsTable,
  richFenceKind,
  clipMarkdownPreservingFences,
  fenceCloseOffset,
  splitAddresses,
  tableToCsv,
  tableToHtml,
  tableToMarkdown,
  unclosedFenceOffset,
  visibleRowOrder,
  WIDGET_CSP,
  WIDGET_MAX_HEIGHT,
  WIDGET_OPEN_MESSAGE,
  parseOpenableExternalUrl,
  parseWidgetOpenMessage,
  WIDGET_MIN_HEIGHT,
  WIDGET_SANDBOX,
  type ChartSpec,
} from "./rich-blocks";

describe("fence kinds", () => {
  it("maps the documented fence languages, case-insensitively", () => {
    expect(richFenceKind("email")).toBe("email");
    expect(richFenceKind("Mail")).toBe("email");
    expect(richFenceKind("widget")).toBe("widget");
    expect(richFenceKind("widget-imperfect")).toBe("widget");
    expect(richFenceKind("artifact")).toBe("widget");
    expect(richFenceKind("chart")).toBe("chart");
    expect(richFenceKind("TSV")).toBe("csv");
    expect(richFenceKind("ts")).toBeNull();
    expect(richFenceKind("")).toBeNull();
  });
});

describe("email drafts", () => {
  const block = "To: Ana <ana@example.com>, bo@example.com\nCc: \"Lee, Sam\" <sam@example.com>\nSubject: Q3 renewal\n\nHi Ana,\n\n**Thanks** for the call.\n\n- Item one\n";

  it("reads headers, recipients and the body of an email fence", () => {
    const draft = parseEmailBlock(block, "email")!;
    expect(draft.to).toEqual(["Ana <ana@example.com>", "bo@example.com"]);
    expect(draft.cc).toEqual(['"Lee, Sam" <sam@example.com>']);
    expect(draft.subject).toBe("Q3 renewal");
    expect(draft.body).toBe("Hi Ana,\n\n**Thanks** for the call.\n\n- Item one");
  });

  it("treats a header-less email fence as a body-only draft", () => {
    const draft = parseEmailBlock("Hello team,\nSee you soon.", "email")!;
    expect(draft.subject).toBe("");
    expect(draft.to).toEqual([]);
    expect(draft.body).toBe("Hello team,\nSee you soon.");
  });

  it("detects an email in a plain text fence only with Subject plus another header", () => {
    expect(parseEmailBlock(block, "text")?.subject).toBe("Q3 renewal");
    expect(parseEmailBlock(block, "")?.subject).toBe("Q3 renewal");
    expect(parseEmailBlock("Subject: only a subject\n\nbody", "text")).toBeNull();
    expect(parseEmailBlock("To: a@b.c\n\nno subject", "")).toBeNull();
    expect(parseEmailBlock(block, "python")).toBeNull();
    expect(parseEmailBlock("const to = 1;\nSubject: x", "")).toBeNull();
  });

  it("splits address lists on commas and semicolons outside quotes and brackets", () => {
    expect(splitAddresses("a@b.c; \"Doe, J\" <j@d.e>,, x@y.z")).toEqual(["a@b.c", '"Doe, J" <j@d.e>', "x@y.z"]);
  });

  it("builds a mailto URL with encoded fields and bare addresses", () => {
    const draft = parseEmailBlock(block, "email")!;
    const { url, bodyIncluded } = emailMailtoUrl(draft);
    expect(bodyIncluded).toBe(true);
    expect(url.startsWith("mailto:ana@example.com,bo@example.com?")).toBe(true);
    expect(url).toContain("cc=sam@example.com");
    expect(url).toContain("subject=Q3%20renewal");
    expect(url).toContain("body=Hi%20Ana%2C%0D%0A%0D%0AThanks%20for%20the%20call.");
    // header injection: a newline or & in a field never escapes its parameter
    const hostile = emailMailtoUrl({ to: ["a@b.c?bcc=evil@x.y"], cc: [], bcc: [], subject: "x&bcc=evil@x.y\r\nBcc: e@x.y", body: "" }).url;
    expect(hostile).not.toMatch(/[\r\n]/);
    expect(hostile).not.toContain("&bcc=");
    expect(hostile).toContain("a@b.c%3Fbcc%3Devil@x.y");
  });

  it("leaves a long body out of the mailto URL", () => {
    const { url, bodyIncluded } = emailMailtoUrl({ to: ["a@b.c"], cc: [], bcc: [], subject: "Long", body: "word ".repeat(2000) });
    expect(bodyIncluded).toBe(false);
    expect(url.length).toBeLessThanOrEqual(MAILTO_MAX_LENGTH);
    expect(url).not.toContain("body=");
  });

  it("strips Markdown for the plain text copy", () => {
    expect(emailPlainBody("**Bold** and _it_ [site](https://x.y) `code`\n## Head")).toBe("Bold and _it_ site (https://x.y) code\nHead");
    expect(emailPlainText({ to: ["a@b.c"], cc: [], bcc: [], subject: "Hi", body: "Body" })).toBe("To: a@b.c\nSubject: Hi\n\nBody");
  });
});

describe("widget documents", () => {
  it("allows scripts only: no same-origin, forms, popups or navigation", () => {
    expect(WIDGET_SANDBOX).toBe("allow-scripts");
    expect(WIDGET_SANDBOX).not.toContain("same-origin");
    expect(WIDGET_SANDBOX).not.toContain("allow-popups");
  });

  it("forbids every network request in the CSP", () => {
    for (const directive of ["default-src 'none'", "connect-src 'none'", "frame-src 'none'", "form-action 'none'", "base-uri 'none'", "img-src data: blob:"]) {
      expect(WIDGET_CSP).toContain(directive);
    }
    expect(WIDGET_CSP).not.toMatch(/https?:|\*/);
  });

  it("puts the CSP before any widget byte and keeps the widget in the body", () => {
    const doc = buildWidgetDocument('<meta http-equiv="refresh" content="0;url=https://evil.test"><script>fetch("https://evil.test")</script>', "light");
    const csp = doc.indexOf("Content-Security-Policy");
    expect(csp).toBeGreaterThan(0);
    expect(csp).toBeLessThan(doc.indexOf("evil.test"));
    expect(doc.indexOf("<body>")).toBeLessThan(doc.indexOf("evil.test"));
    expect(doc).toContain("color-scheme:light");
    expect(buildWidgetDocument("", "dark")).toContain("color-scheme:dark");
  });

  it("keeps the CSP and adds no bytes when the capability bridge is empty", () => {
    const plain = buildWidgetDocument("<p>x</p>", "light");
    const same = buildWidgetDocument("<p>x</p>", "light", "", "");
    expect(same).toBe(plain);
    expect(plain).not.toContain("window.sagax");
    const doc = buildWidgetDocument("<p>x</p>", "light", "", "window.sagax=1");
    expect(doc).toContain("connect-src 'none'");
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("window.sagax=1"));
    expect(doc.indexOf("window.sagax=1")).toBeLessThan(doc.indexOf("<body>"));
    expect(WIDGET_SANDBOX).toBe("allow-scripts");
  });

  it("embeds the open-link bridge without allow-popups (#1799)", () => {
    const doc = buildWidgetDocument('<a href="https://example.com" target="_blank">Go</a>', "light");
    expect(doc).toContain(WIDGET_OPEN_MESSAGE);
    expect(doc).toContain("window.open=");
    expect(doc).toContain('parent.postMessage');
    expect(WIDGET_SANDBOX).not.toContain("allow-popups");
  });

  it("parses only absolute http(s) and mailto open requests", () => {
    expect(parseOpenableExternalUrl("https://example.com/x")).toBe("https://example.com/x");
    expect(parseOpenableExternalUrl("http://example.com/x")).toBe("http://example.com/x");
    expect(parseOpenableExternalUrl("mailto:a@b.c")).toBe("mailto:a@b.c");
    expect(parseOpenableExternalUrl("javascript:alert(1)")).toBeNull();
    expect(parseOpenableExternalUrl("https://user:pass@evil.test/")).toBeNull();
    expect(parseOpenableExternalUrl("/relative")).toBeNull();
    expect(parseWidgetOpenMessage({ type: WIDGET_OPEN_MESSAGE, url: "https://example.com" })).toBe("https://example.com/");
    expect(parseWidgetOpenMessage({ type: WIDGET_OPEN_MESSAGE, url: "javascript:1" })).toBeNull();
    expect(parseWidgetOpenMessage({ type: "other", url: "https://example.com" })).toBeNull();
  });

  it("clamps reported heights and ignores garbage", () => {
    expect(clampWidgetHeight(10)).toBe(WIDGET_MIN_HEIGHT);
    expect(clampWidgetHeight(1e9)).toBe(WIDGET_MAX_HEIGHT);
    expect(clampWidgetHeight(321.4)).toBe(321);
    expect(clampWidgetHeight("400")).toBeNull();
    expect(clampWidgetHeight(Number.NaN)).toBeNull();
  });
});

describe("table formatting", () => {
  it("parses CSV with quotes, TSV and semicolon files", () => {
    expect(parseDelimited('name,note\n"Doe, J","said ""hi"""\nx,y')).toEqual([["name", "note"], ["Doe, J", 'said "hi"'], ["x", "y"]]);
    expect(parseDelimited("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseDelimited("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseDelimited("a,b\n1,2\n3,4", undefined, 2)).toHaveLength(2);
  });

  it("reads numbers the way people write them in tables", () => {
    expect(parseNumeric("1,234.50")).toBe(1234.5);
    expect(parseNumeric("$12")).toBe(12);
    expect(parseNumeric("-3.5%")).toBe(-3.5);
    expect(parseNumeric("(40)")).toBe(-40);
    expect(parseNumeric("−2")).toBe(-2);
    expect(parseNumeric("12 CAD")).toBe(12);
    expect(parseNumeric("1e3")).toBe(1000);
    expect(parseNumeric("v1.2")).toBeNull();
    expect(parseNumeric("2024-01-02")).toBeNull();
    expect(parseNumeric("")).toBeNull();
  });

  it("finds numeric columns, ignoring empty cells", () => {
    expect(numericColumns([["a", "1", ""], ["b", "", "x"], ["c", "3", ""]], 3)).toEqual([false, true, false]);
  });

  it("sorts numbers numerically, text naturally, and sinks empties", () => {
    const rows = [["b", "10"], ["a", "9"], ["c", ""], ["item 10", "1"], ["item 2", "2"]];
    expect(visibleRowOrder(rows, { sort: { column: 1, direction: "asc" }, numeric: [false, true] })).toEqual([3, 4, 1, 0, 2]);
    expect(visibleRowOrder(rows, { sort: { column: 1, direction: "desc" }, numeric: [false, true] })).toEqual([0, 1, 4, 3, 2]);
    expect(visibleRowOrder(rows, { sort: { column: 0, direction: "asc" } })).toEqual([1, 0, 2, 4, 3]);
    expect(visibleRowOrder(rows, { query: "ITEM" })).toEqual([3, 4]);
    expect(compareCells("", "a", false)).toBe(1);
  });

  it("cycles a header click through ascending, descending and off", () => {
    expect(nextSort(null, 2)).toEqual({ column: 2, direction: "asc" });
    expect(nextSort({ column: 2, direction: "asc" }, 2)).toEqual({ column: 2, direction: "desc" });
    expect(nextSort({ column: 2, direction: "desc" }, 2)).toBeNull();
    expect(nextSort({ column: 1, direction: "desc" }, 2)).toEqual({ column: 2, direction: "asc" });
  });

  it("copies as RFC 4180 CSV and neutralizes spreadsheet formulas", () => {
    expect(tableToCsv(["a", "b"], [["x, y", 'q"t'], ["=HYPERLINK(\"http://e\")", "-5"]]))
      .toBe('a,b\r\n"x, y","q""t"\r\n"\'=HYPERLINK(""http://e"")",-5');
    expect(tableToCsv(["n"], [["@SUM(A1)"], ["+1"]])).toBe("n\r\n'@SUM(A1)\r\n+1");
  });

  it("neutralizes formula-trigger cells the same way in the CSV and the HTML form", () => {
    // A spreadsheet pastes text/html first, so the HTML form must apply the
    // same per-cell rule as the CSV: prefix a leading formula trigger, keep
    // plain numbers such as +1 or -1, and never touch an = in the middle.
    const rows = [["=1+1"], ["@SUM(A1)"], ["+1"], ["-1"], ["\t=1"], ["\rx"], ["a=b"]];
    const csv = tableToCsv(["=1+1"], rows);
    const html = tableToHtml(["=1+1"], rows);
    for (const value of ["'=1+1", "'@SUM(A1)"]) {
      expect(csv).toContain(value);
      expect(html).toContain(value);
    }
    for (const value of ["'\t=1", "'\rx"]) {
      expect(csv).toContain(value);
      expect(html).toContain(value);
    }
    for (const value of ["+1", "-1", "a=b"]) {
      expect(csv).toContain(value);
      expect(html).toContain(value);
    }
    expect(csv).not.toContain("'+1");
    expect(csv).not.toContain("'-1");
    expect(html).toContain("<th scope=\"col\">'=1+1</th>");
    expect(html).not.toContain("'>+1");
    expect(html).not.toContain("'>-1");
    expect(html).not.toContain("'>a=b");
    // The Markdown form never puts a cell at the start of a line, so a paste
    // cannot read a trigger there; no prefix is added to it.
    const markdown = tableToMarkdown(["=1+1"], [["=1+1"], ["@SUM(A1)"]]);
    for (const line of markdown.split("\n")) expect(line.startsWith("| ")).toBe(true);
    expect(markdown).toContain("| =1+1 |");
  });

  it("copies as GFM Markdown with alignment and escaped pipes", () => {
    expect(tableToMarkdown(["Name", "Qty"], [["a|b", "3"]], [null, "right"])).toBe("| Name | Qty |\n| --- | ---: |\n| a\\|b | 3 |");
  });

  it("copies as an HTML table that keeps accents and escapes markup", () => {
    // Rich destinations (a document) take the table structure from text/html;
    // the plain text form stays available beside it on the clipboard.
    const html = tableToHtml(["Résumé", "Coût"], [["Été <2026>", "12 $"]], [null, "right"]);
    expect(html).toContain("<table");
    expect(html).toContain("<th");
    expect(html).toContain("Résumé");
    expect(html).toContain("Été &lt;2026&gt;");
    expect(html).not.toContain("<2026>");
    expect(html).toMatch(/<th[^>]*text-align:right[^>]*>Coût/);
    expect((html.match(/<td/g) ?? []).length).toBe(2);
  });
});

describe("charts", () => {
  const ok = (value: ReturnType<typeof parseChartSpec>): ChartSpec => {
    if ("error" in value) throw new Error(value.error);
    return value;
  };

  it("reads labels plus series JSON", () => {
    const spec = ok(parseChartSpec('{"type":"line","title":"Load","labels":["a","b"],"series":[{"name":"cpu","data":[1,"2"]}]}'));
    expect(spec).toMatchObject({ type: "line", title: "Load", labels: ["a", "b"], series: [{ name: "cpu", values: [1, 2] }] });
    expect(ok(parseChartSpec('{"type":"line","labels":["a"],"series":[{"name":"cpu","data":[1]}],"sources":[{"piece":"Monday inbox","asOf":"2026-10-26"}],"asOf":"2026-10-26"}'))).toMatchObject({
      sources: [{ piece: "Monday inbox", asOf: "2026-10-26" }],
      asOf: "2026-10-26",
    });
  });

  it("reads what a chart being written already says (#10845)", () => {
    const code = '{"type":"bar","title":"A, \\"b\\" [c","labels":["x","y"],"series":[{"name":"One","values":[1,2]},{"name":"Two","values":[3,4]}]}';
    const names = (upTo: string) => draftChartSpec(code.slice(0, code.indexOf(upTo) + upTo.length))?.series.map((series) => series.name) ?? null;
    expect(names('"One"')).toBeNull();
    expect(names("[1,")).toEqual(["One"]);
    expect(names('"Two"')).toEqual(["One"]);
    expect(names("[3,")).toEqual(["One", "Two"]);
    expect(draftChartSpec(code)).toEqual(parseChartSpec(code));
    // once read, no later letter takes a series back
    let known = 0;
    for (let end = 1; end <= code.length; end += 1) {
      const count = draftChartSpec(code.slice(0, end))?.series.length ?? 0;
      expect(count).toBeGreaterThanOrEqual(known);
      known = count;
    }
    expect(draftChartSpec("Team,Closed,Open\nNorth,3,4\nSou")?.series).toHaveLength(2);
    expect(draftChartSpec("")).toBeNull();
  });

  it("reads row-object JSON and Chart.js datasets", () => {
    expect(ok(parseChartSpec('{"x":"m","y":["a"],"data":[{"m":"Jan","a":3},{"m":"Feb","a":null}]}')).series[0]!.values).toEqual([3, null]);
    expect(ok(parseChartSpec('{"type":"doughnut","labels":["x","y"],"datasets":[{"label":"n","data":[2,3]}]}')).type).toBe("pie");
  });

  it("reads CSV with an optional type line", () => {
    const spec = ok(parseChartSpec("type: area\nmonth,in,out\nJan,1,2\nFeb,3,4"));
    expect(spec.sources).toBeUndefined();
    expect(spec.asOf).toBeUndefined();
    const cited = ok(parseChartSpec("sources: Monday inbox | 2026-10-26; Tuesday note\nasOf: 2026-10-27\nmonth,n\nJan,1"));
    expect(cited.sources).toEqual([{ piece: "Monday inbox", asOf: "2026-10-26" }, { piece: "Tuesday note" }]);
    expect(cited.asOf).toBe("2026-10-27");
    expect(ok(parseChartSpec("asOf: not-a-day\nmonth,n\nJan,1")).asOf).toBeUndefined();
    expect(spec.type).toBe("area");
    expect(spec.xLabel).toBe("month");
    expect(spec.series.map((series) => series.name)).toEqual(["in", "out"]);
  });

  it("caps series at eight and folds extra pie slices into Other", () => {
    const wide = { labels: ["a"], series: Array.from({ length: 10 }, (_unused, index) => ({ name: `s${index}`, data: [index + 1] })) };
    const spec = ok(parseChartSpec(JSON.stringify(wide)));
    expect(spec.series).toHaveLength(8);
    expect(spec.truncatedSeries).toBe(2);
    const pie = ok(parseChartSpec(JSON.stringify({ type: "pie", labels: "abcdefghij".split(""), series: [{ name: "n", data: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }] })));
    expect(pie.labels).toHaveLength(8);
    expect(pie.labels.at(-1)).toBe("Other");
    expect(pie.series[0]!.values.at(-1)).toBe(1 + 2 + 3);
  });

  it("reports unusable input instead of drawing", () => {
    expect(parseChartSpec("{not json")).toHaveProperty("error");
    expect(parseChartSpec('{"labels":["a"],"series":[{"data":["x"]}]}')).toHaveProperty("error");
    expect(parseChartSpec("")).toHaveProperty("error");
    expect(parseChartSpec("[1,2]")).toHaveProperty("error");
  });

  it("makes round ticks and compact labels", () => {
    expect(niceTicks(0, 87)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(5, 5).length).toBeGreaterThan(1);
    expect(formatTick(12_500)).toBe("12.5k");
    expect(formatTick(3_000_000)).toBe("3M");
    expect(formatTick(0.25)).toBe("0.25");
  });
});

describe("markdown extras", () => {
  it("parses GitHub alert markers and aliases", () => {
    expect(parseCalloutMarker("[!WARNING] Heads up")).toEqual({ kind: "warning", title: "Heads up" });
    expect(parseCalloutMarker("[!note]\nbody")).toEqual({ kind: "note", title: "" });
    expect(parseCalloutMarker("[!danger]")).toEqual({ kind: "caution", title: "" });
    expect(parseCalloutMarker("[!UNKNOWN]")).toBeNull();
    expect(parseCalloutMarker("text [!NOTE]")).toBeNull();
  });

  it("slugs headings in any script", () => {
    expect(headingSlug("Set up: the *fast* way!")).toBe("set-up-the-fast-way");
    expect(headingSlug("مرحبا بالعالم")).toBe("مرحبا-بالعالم");
    expect(headingSlug("!!!")).toBe("section");
  });

  it("finds a fence the message has not closed yet", () => {
    expect(unclosedFenceOffset("a\n```js\nx\n```\nb")).toBe(-1);
    const text = "intro\n```widget\n<div>";
    expect(unclosedFenceOffset(text)).toBe(text.indexOf("```"));
    expect(unclosedFenceOffset("~~~\nx\n~~~\n````chart\n{")).toBe(10);
  });

  // 2026-11-06 (#2186): a length cap must never split a fenced widget.
  it("clips markdown without cutting inside a fence", () => {
    const prose = "Dispatch done.\n\n";
    const widget = "```widget-imperfect\n<style>#dgx .fold summary::-webkit-details-marker{display:none}</style>\n<div id=dgx>ok</div>\n```";
    const whole = `${prose}${widget}`;
    expect(clipMarkdownPreservingFences(whole, whole.length)).toBe(whole);
    expect(clipMarkdownPreservingFences(whole, prose.length + 40)).toBe(whole);
    expect(clipMarkdownPreservingFences(whole, prose.length + 40, prose.length + 20)).toBe(prose.replace(/\s+$/u, ""));
    expect(unclosedFenceOffset(clipMarkdownPreservingFences(whole, prose.length + 40, prose.length + 20))).toBe(-1);
    const openAt = whole.indexOf("```");
    expect(fenceCloseOffset(whole, openAt)).toBe(whole.length);
    expect(clipMarkdownPreservingFences("x".repeat(50), 20)).toHaveLength(20);
  });

  it("widens bubbles for tables and rich fences only", () => {
    expect(prefersWideBubble("| a | b |\n| --- | --- |\n| 1 | 2 |")).toBe(true);
    expect(prefersWideBubble("```chart\n{}\n```")).toBe(true);
    expect(prefersWideBubble("```cw\n{}\n```")).toBe(true);
    expect(prefersWideBubble('<antArtifact type="text/html"><p>x</p></antArtifact>')).toBe(true);
    expect(prefersWideBubble("```js\nx\n```\nplain prose")).toBe(false);
  });

  it("keeps the reading width for a table or a chart, from the chart's first line (#10845)", () => {
    expect(keepsReadingWidth("| a | b |\n| --- | --- |\n| 1 | 2 |")).toBe(true);
    expect(keepsReadingWidth("Here.\n\n```chart\n")).toBe(true);
    expect(keepsReadingWidth("~~~ chart\na,b")).toBe(true);
    expect(keepsReadingWidth("```mermaid\nflowchart LR\n```")).toBe(false);
    expect(keepsReadingWidth("A chart of the week.")).toBe(false);
  });

  it("knows a chart inside a quote or a list, in the bubble's width as in its blocks' (#11817)", () => {
    for (const text of ["> ```chart\n", ">```chart\n", "Here.\n\n> > ~~~chart\n", "- First\n\n  ```chart\n", "- ```chart\n", "10. First\n\n    ```chart\n", "> - ```chart\n"]) {
      expect(keepsReadingWidth(text), text).toBe(true);
      expect(prefersWideBubble(text), text).toBe(true);
    }
    for (const text of ["> A chart of the week.", "- ```js\nchart\n```", "-```chart\n", "See ```chart"]) {
      expect(keepsReadingWidth(text), text).toBe(false);
      expect(prefersWideBubble(text), text).toBe(false);
    }
  });

  it("knows a table from the first cell of its rule, while it is written (#10845)", () => {
    for (const written of ["| A | B |\n| ---", "Here.\n\n| A | B |\n|---|", "| A | B | C |\n| :--- | "]) expect(startsTable(written), written).toBe(true);
    for (const other of ["| A | B |\n| ", "| A |\n| ---", "| A | B |\n| - ", "Title\n---", "a | b\n\n---", "| A | B |\n| --- |\nEnd."]) expect(startsTable(other), other).toBe(false);
  });

  it("keeps the bubble open through a table's rule, wherever the stream is cut (#10845)", () => {
    const tables = [
      "| A | B |\n| --- | --- |",
      "| A | B | C |\n| :--- | :---: | ---: |",
      "Here.\n\n|A|B|C|D|\n|---|---|---|---|",
      "| Name | Count |\n|:---|---:|",
      "  | A | B | C |\n  | ---- | ---------- | --- |",
    ];
    for (const table of tables) {
      const closed: string[] = [];
      let open = false;
      for (let end = 1; end <= table.length; end += 1) {
        const written = table.slice(0, end);
        const wide = prefersWideBubble(written) || startsTable(written);
        if (open && !wide) closed.push(written);
        open ||= wide;
      }
      expect(open, table).toBe(true);
      expect(closed, table).toEqual([]);
      // and the rows that follow keep it open
      expect(prefersWideBubble(`${table}\n| 1 | 2 |`), table).toBe(true);
    }
  });

  it("accepts raster data URLs only", () => {
    expect(isInlineRasterDataUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(isInlineRasterDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(isInlineRasterDataUrl("data:text/html;base64,PHNjcmlwdD4=")).toBe(false);
    expect(isInlineRasterDataUrl("data:image/png,<svg onload=alert(1)>")).toBe(false);
  });
});
