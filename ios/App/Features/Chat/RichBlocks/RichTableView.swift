// One table view for every tabular thing in a message (`RichTable.tsx`):
// GFM tables, whose cells keep their inline Markdown, and ```csv / ```tsv
// fences. The grid keeps the phone's look (reference 02): widest-cell
// columns, a rule under the header, horizontal scroll inside the bubble.
// The desktop's toolbar is the long-press menu: Copy as CSV, Copy as
// Markdown (the rows as currently shown), Sort by a column (ascending,
// descending, off) and, past eight rows, Filter rows. Numeric columns with
// no written alignment sit right, as on the desktop.
import SwiftUI
import UIKit
import CompanionCore

struct RichTableView: View {
    @Environment(\.themePalette) var themePalette
    let table: MarkdownTable
    /// Streaming caret on the last cell.
    var tail = false
    /// The settled bubble's `message-<id>-scroll` id (first table only).
    var scrollIdentifier: String?
    /// CSV cells are data, drawn as written rather than as Markdown.
    var literal = false
    /// The reference layout draws a reply's own table as a card of the thread.
    var card = false
    var identifier: String?
    let inline: (String, Bool) -> Text
    let plain: (String) -> String

    @State private var sort: RichSort?
    /// The toolbar's fullscreen button (`TableDialog`).
    @State private var fullscreen = false
    @State private var query = ""
    @State private var filtering = false
    @State private var draftQuery = ""
    @StateObject private var feedback = RichCopyFeedback()
    /// iPad desktop shell: RichTable.tsx's framed table with its toolbar.
    @Environment(\.desktopChatText) private var desktop
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The phone's grid follows the system's text size with the bubble.
    private var typeScale: CGFloat { ChatTextScale.of(typeSize) }

    /// Tables with more rows than this offer a filter (`FILTER_THRESHOLD`).
    static let filterThreshold = 8

    private var texts: [[String]] { table.rows.map { $0.map(cellText) } }
    private var headerTexts: [String] { table.headers.map(cellText) }
    private var numeric: [Bool] { RichBlocks.numericColumns(texts, width: table.headers.count) }
    private var order: [Int] { RichBlocks.visibleRowOrder(texts, query: query, sort: sort, numeric: numeric) }

    private func cellText(_ value: String) -> String {
        literal ? value : plain(value).trimmingCharacters(in: .whitespaces)
    }

    private func alignment(_ column: Int) -> MarkdownTableAlignment {
        let written = column < table.alignments.count ? table.alignments[column] : .leading
        if table.isDeclared(column) { return written }
        // a table built without delimiter knowledge: any non-default was written
        if table.declared.isEmpty && written != .leading { return written }
        return column < numeric.count && numeric[column] ? .trailing : written
    }

    private var exportAlign: [RichColumnAlign?] {
        table.headers.indices.map { column in
            guard table.isDeclared(column) else { return nil }
            switch table.alignments[column] {
            case .leading: return .left
            case .trailing: return .right
            case .center: return .center
            }
        }
    }

    var body: some View {
        if let desktop {
            desktopBody(desktop)
        } else {
            phoneBody
        }
    }

    /// RichTable.tsx: a box (panel, hairline ring at 50 %, radius 8); a
    /// toolbar strip (inset, `px-2.5 py-1.5`, 11 pt, a 40 % rule under it)
    /// with Table2, "N rows", then Copy CSV, Copy Markdown and the
    /// fullscreen button (lucide Copy and Maximize2, 11 pt); the grid with a
    /// raised header row on a full hairline, 12.5 pt cells `px-2.5 py-2`
    /// (37 pt rows) on 30 % rules. A header tap sorts.
    private func desktopBody(_ theme: DesktopTheme) -> some View {
        let order = self.order
        // the reference layout keeps no toolbar over a table: a line only
        // while a filter is on, to read and clear it
        let quiet = Theme.isGrok
        return VStack(alignment: .leading, spacing: 0) {
            if !quiet || !query.isEmpty { HStack(spacing: 6) {
                DesktopLucideGlyph(paths: DesktopLucide.table2, size: 12)
                    .foregroundStyle(theme.inkSecondary)
                if query.isEmpty {
                    Text("\(table.rows.count) rows")
                        .font(theme.font(11).monospacedDigit())
                        .foregroundStyle(theme.ink)
                } else {
                    // its own view, so the filtered count leaves the tree with the filter
                    Text("\(order.count) of \(table.rows.count) rows")
                        .font(theme.font(11).monospacedDigit())
                        .foregroundStyle(theme.ink)
                        .accessibilityIdentifier(identifier.map { "\($0)-filtered" } ?? "table-filtered")
                }
                if !query.isEmpty {
                    // the long-press menu's Filter rows: the filter shows and clears here
                    Text(verbatim: "“\(query)”").lineLimit(1)
                        .font(theme.font(11))
                        .foregroundStyle(theme.inkSecondary)
                    Button { query = "" } label: {
                        Image(systemName: "xmark.circle.fill").font(.system(size: 11))
                            .frame(width: 22, height: 22)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(theme.inkSecondary)
                    .accessibilityLabel(Text("Clear filter"))
                    .accessibilityIdentifier(identifier.map { "\($0)-clear-filter" } ?? "table-clear-filter")
                }
                Spacer(minLength: 6)
                if !quiet { desktopTools(order) }
            }
            .padding(.horizontal, 10)
            .frame(height: 32.5)
            .background(theme.inset)
            .overlay(alignment: .bottom) { Rectangle().fill(theme.hairline.opacity(0.4)).frame(height: 1) } }
            desktopGrid(theme, order: order, cells: scrollIdentifier)
        }
        // inside the 1 pt border, as the desktop's box
        .padding(1)
        .background(theme.panel)
        .clipShape(RoundedRectangle(cornerRadius: quiet ? 14 : 8, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: quiet ? 14 : 8, style: .continuous).strokeBorder(theme.hairline.opacity(quiet ? 1 : 0.5), lineWidth: 1))
        .modifier(GrokHoverTools(on: quiet, theme: theme) { desktopTools(order) })
        // the long-press menu's copies say Copied, as the phone's
        .overlay(alignment: .bottomTrailing) {
            RichCopiedBadge(feedback: feedback, identifier: identifier.map { "\($0)-copied" } ?? "table-copied")
        }
        .contentShape(.contextMenuPreview, Rectangle())
        .contextMenu { menu(order) }
        // the menu's Filter rows asks for the words here too
        .alert("Filter rows", isPresented: $filtering) {
            TextField("Filter rows", text: $draftQuery)
                .accessibilityIdentifier("table-filter-field")
            Button("Cancel", role: .cancel) {}
            Button("Filter") { query = draftQuery }
        }
        .accessibilityElement(children: .contain)
        .modifier(RichIdentifier(identifier: identifier))
        // `TableDialog`: the same table, large, over the app
        .themedSheet(isPresented: $fullscreen) {
            NavigationStack {
                ScrollView([.vertical, .horizontal]) {
                    desktopGrid(theme, order: order)
                        .frame(minWidth: 640)
                        .padding(20)
                }
                .background(theme.panel)
                .navigationTitle(Text("Table"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button("Close table") { fullscreen = false } }
                }
            }
            .environment(\.desktopTheme, theme)
        }
    }

    @ViewBuilder
    private func desktopTools(_ order: [Int]) -> some View {
        DesktopBlockTool(icon: "doc.on.doc", title: "CSV", lucide: DesktopLucide.copy) {
            feedback.copy("csv", RichBlocks.tableToCSV(header: headerTexts, rows: order.map { texts[$0] }))
        }
        .accessibilityLabel(Text("Copy as CSV"))
        DesktopBlockTool(icon: "doc.on.doc", title: "Markdown", lucide: DesktopLucide.copy) {
            feedback.copy("md", RichBlocks.tableToMarkdown(header: headerTexts, rows: order.map { texts[$0] }, align: exportAlign))
        }
        .accessibilityLabel(Text("Copy as Markdown"))
        DesktopBlockTool(icon: "arrow.up.left.and.arrow.down.right", title: nil, lucide: DesktopLucide.maximize2) {
            fullscreen = true
        }
        .accessibilityLabel(Text("Open the table in full screen"))
        .accessibilityIdentifier("rich-table-fullscreen")
    }

    private func desktopGrid(_ theme: DesktopTheme, order: [Int], cells: String? = nil) -> some View {
        DesktopTableGrid(
            headers: table.headers.map { render($0, tail: false) },
            rows: order.map { table.rows[$0].map { render($0, tail: false) } },
            weights: desktopWeights(theme),
            alignments: table.headers.indices.map(alignment),
            sort: sort,
            theme: theme,
            identifier: cells
        ) { column in sort = RichBlocks.nextSort(sort, column: column) }
    }

    /// HTML's automatic table layout: each column's share of the width
    /// follows its widest cell (plus the 20 pt of padding).
    private func desktopWeights(_ theme: DesktopTheme) -> [CGFloat] {
        let size = DesktopTableGrid.textSize
        let head = theme.uiFont(size, .semibold), body = theme.uiFont(size)
        return table.headers.indices.map { index in
            // a header also holds its (hidden) 11 pt sort arrow, 4 pt off
            var widest = textWidth(table.headers[index], font: head) + 15
            for row in table.rows where index < row.count {
                widest = max(widest, textWidth(row[index], font: body))
            }
            return widest + 20
        }
    }

    private var phoneBody: some View {
        let order = self.order
        let grok = card && Theme.isGrok
        return VStack(alignment: .leading, spacing: 4) {
            if !query.isEmpty {
                HStack(spacing: 6) {
                    Image(systemName: "line.3.horizontal.decrease")
                    Text("\(order.count) of \(table.rows.count) rows")
                        .monospacedDigit()
                    Text(verbatim: "“\(query)”").lineLimit(1)
                    Spacer(minLength: 4)
                    Button {
                        query = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text("Clear filter"))
                    .accessibilityIdentifier(identifier.map { "\($0)-clear-filter" } ?? "table-clear-filter")
                }
                .font(.system(size: 11))
                .foregroundStyle(Theme.textSecondary)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier(identifier.map { "\($0)-filtered" } ?? "table-filtered")
                .padding(.horizontal, grok ? 14 : 0)
                .padding(.top, grok ? 10 : 0)
            }
            if grok { grokGrid(order) } else { grid(order) }
            if order.isEmpty && !table.rows.isEmpty {
                Text("No rows match the filter.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.textSecondary)
                    .padding(.horizontal, grok ? 14 : 0)
                    .padding(.bottom, grok ? 10 : 0)
            }
        }
        .modifier(GrokTableCard(on: grok))
        .overlay(alignment: .topTrailing) {
            RichCopiedBadge(feedback: feedback, identifier: identifier.map { "\($0)-copied" } ?? "table-copied")
        }
        .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: grok ? Theme.Metric.bubbleRadius : 0, style: .continuous))
        .contextMenu { menu(order) }
        .alert("Filter rows", isPresented: $filtering) {
            TextField("Filter rows", text: $draftQuery)
                .accessibilityIdentifier("table-filter-field")
            Button("Cancel", role: .cancel) {}
            Button("Filter") { query = draftQuery }
        }
        .accessibilityElement(children: .contain)
        .modifier(RichIdentifier(identifier: identifier))
    }

    @ViewBuilder
    private func menu(_ order: [Int]) -> some View {
        let shown = order.map { texts[$0] }
        // with no toolbar to hold it, full screen is in the menu
        if Theme.isGrok, desktop != nil {
            Button { fullscreen = true } label: {
                Label("Open the table in full screen", systemImage: "arrow.up.left.and.arrow.down.right")
            }
        }
        Button {
            feedback.copy("csv", RichBlocks.tableToCSV(header: headerTexts, rows: shown))
        } label: {
            Label("Copy as CSV", systemImage: "tablecells")
        }
        Button {
            feedback.copy("md", RichBlocks.tableToMarkdown(header: headerTexts, rows: shown, align: exportAlign))
        } label: {
            Label("Copy as Markdown", systemImage: "doc.plaintext")
        }
        if !table.rows.isEmpty {
            // one item per column (the desktop's header buttons): ascending,
            // descending, then off
            ForEach(Array(headerTexts.enumerated()), id: \.offset) { column, name in
                let label = name.isEmpty ? String(column + 1) : name
                Button {
                    sort = RichBlocks.nextSort(sort, column: column)
                } label: {
                    Label(
                        String(localized: "Sort by \(label)"),
                        systemImage: sort?.column == column ? (sort?.direction == .asc ? "arrow.up" : "arrow.down") : "arrow.up.arrow.down"
                    )
                }
            }
        }
        if table.rows.count > Self.filterThreshold {
            Button {
                draftQuery = query
                filtering = true
            } label: {
                Label("Filter rows", systemImage: "line.3.horizontal.decrease")
            }
        }
    }

    private func grokGrid(_ order: [Int]) -> some View {
        let size = Theme.Font.bodySize * typeScale
        return GrokTableGrid(
            headers: table.headers.enumerated().map { render($1, tail: tail && table.rows.isEmpty && $0 == table.headers.count - 1) },
            rows: order.enumerated().map { position, index in
                table.rows[index].enumerated().map { render($1, tail: tail && position == order.count - 1 && $0 == table.rows[index].count - 1) }
            },
            labels: [headerTexts] + order.map { texts[$0] },
            widths: columnWidths(size: size),
            alignments: table.headers.indices.map(alignment),
            sort: sort, size: size, identifier: scrollIdentifier
        )
    }

    private func grid(_ order: [Int]) -> some View {
        let widths = columnWidths(size: 15 * typeScale)
        return OverflowScroll(hint: true) {
            Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 6) {
                GridRow {
                    ForEach(Array(table.headers.enumerated()), id: \.offset) { index, header in
                        cell(
                            header,
                            width: widths[index],
                            alignment: alignment(index),
                            weight: .semibold,
                            tail: tail && table.rows.isEmpty && index == table.headers.count - 1,
                            sorted: sort?.column == index ? sort?.direction : nil,
                            identifier: scrollIdentifier.map { "\($0)-cell-0-\(index)" }
                        )
                    }
                }
                if !table.headers.isEmpty {
                    Divider().gridCellColumns(table.headers.count)
                }
                ForEach(Array(order.enumerated()), id: \.element) { position, rowIndex in
                    let row = table.rows[rowIndex]
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { index, value in
                            let isLast = position == order.count - 1 && index == row.count - 1
                            cell(
                                value,
                                width: widths[min(index, widths.count - 1)],
                                alignment: alignment(index),
                                weight: .regular,
                                tail: tail && isLast,
                                sorted: nil,
                                identifier: scrollIdentifier.map { "\($0)-cell-\(position + 1)-\(index)" }
                            )
                        }
                    }
                }
            }
            .padding(.vertical, 4)
        }
        .background(alignment: .topLeading) {
            if let scrollIdentifier {
                Color.white.opacity(0.001)
                    .frame(width: 12, height: 12)
                    .accessibilityIdentifier(scrollIdentifier)
            }
        }
    }

    private func render(_ text: String, tail: Bool) -> Text {
        literal ? Text(verbatim: text) + (tail ? inline("", true) : Text("")) : inline(text, tail)
    }

    private func cell(
        _ text: String,
        width: CGFloat,
        alignment: MarkdownTableAlignment,
        weight: Font.Weight,
        tail: Bool,
        sorted: RichSort.Direction?,
        identifier: String?
    ) -> some View {
        Color.clear
            .frame(width: (tail ? width + caretWidth : width) + (sorted == nil ? 0 : 14), height: 22 * typeScale)
            .overlay(alignment: frameAlignment(alignment)) {
                HStack(spacing: 3) {
                    render(text, tail: tail)
                        .font(.system(size: 15 * typeScale, weight: weight))
                        .lineLimit(1)
                    if let sorted {
                        Image(systemName: sorted == .asc ? "arrow.up" : "arrow.down")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(Theme.accent)
                    }
                }
                .accessibilityHidden(true)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(literal ? text : plain(text))
            .modifier(RichIdentifier(identifier: identifier))
    }

    private func frameAlignment(_ alignment: MarkdownTableAlignment) -> Alignment {
        switch alignment {
        case .leading: .leading
        case .trailing: .trailing
        case .center: .center
        }
    }

    /// Column width is the widest single-line cell, measured on the words
    /// that are actually drawn. A code span is also measured in monospace.
    private func columnWidths(size: CGFloat = 15) -> [CGFloat] {
        let headerFont = UIFont.systemFont(ofSize: size, weight: .semibold)
        let bodyFont = UIFont.systemFont(ofSize: size, weight: .regular)
        return table.headers.indices.map { index in
            var widest = textWidth(table.headers[index], font: headerFont)
            for row in table.rows where index < row.count {
                widest = max(widest, textWidth(row[index], font: bodyFont))
            }
            return max(widest + 8, 24)
        }
    }

    private var caretWidth: CGFloat {
        ceil(("\u{2007}▍" as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: 15 * typeScale)]).width)
    }

    private func textWidth(_ text: String, font: UIFont) -> CGFloat {
        let shown = literal ? text : plain(text)
        var width = ceil((shown as NSString).size(withAttributes: [.font: font]).width)
        if !literal, text.contains("`") {
            let mono = UIFont.monospacedSystemFont(ofSize: font.pointSize, weight: .regular)
            width = max(width, ceil((shown as NSString).size(withAttributes: [.font: mono]).width))
        }
        return width
    }
}

extension MarkdownTable {
    /// A ```csv / ```tsv fence as a table (first row is the header), padded
    /// to the widest row (`tableModelFromDelimited`).
    static func delimited(_ code: String, language: String) -> MarkdownTable? {
        let lang = language.trimmingCharacters(in: .whitespaces).lowercased()
        let parsed = RichBlocks.parseDelimited(code, delimiter: lang == "tsv" ? "\t" : nil)
        guard let head = parsed.first else { return nil }
        let width = parsed.map(\.count).max() ?? 0
        func pad(_ row: [String]) -> [String] { (0..<width).map { $0 < row.count ? row[$0] : "" } }
        guard width > 0 else { return nil }
        return MarkdownTable(
            headers: pad(head),
            alignments: Array(repeating: .leading, count: width),
            rows: parsed.dropFirst().map(pad),
            declared: Array(repeating: false, count: width)
        )
    }
}

/// The desktop table's grid: columns sized by weight to fill the width.
struct DesktopTableGrid: View {
    let headers: [Text]
    let rows: [[Text]]
    let weights: [CGFloat]
    let alignments: [MarkdownTableAlignment]
    let sort: RichSort?
    let theme: DesktopTheme
    /// The phone grid's cell ids (`<id>-cell-<row>-<column>`, row 0 the header), for the UI tests.
    var identifier: String? = nil
    let sortBy: (Int) -> Void

    var body: some View {
        GeometryReader { geometry in
            let total = max(weights.reduce(0, +), 1)
            let scale = max(geometry.size.width / total, 1)
            let widths = weights.map { $0 * scale }
            // a table wider than the bubble scrolls, and says so: its last
            // columns were cut off with no way to them
            OverflowScroll(hint: true) {
                VStack(spacing: 0) {
                    HStack(spacing: 0) {
                        ForEach(Array(headers.enumerated()), id: \.offset) { index, header in
                            Button { sortBy(index) } label: {
                                HStack(spacing: 4) {
                                    header.font(theme.font(Self.textSize, .semibold)).lineLimit(1)
                                    if sort?.column == index {
                                        Image(systemName: sort?.direction == .asc ? "arrow.up" : "arrow.down")
                                            .font(.system(size: 9, weight: .semibold))
                                    }
                                }
                                .foregroundStyle(theme.ink)
                                .padding(.horizontal, 10)
                                .frame(width: widths[index], height: Self.rowHeight, alignment: Self.align(alignments, index))
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier(identifier.map { "\($0)-cell-0-\(index)" } ?? "")
                        }
                    }
                    // `bg-raised` and `border-b border-hairline` on the th
                    .background(theme.raised)
                    .overlay(alignment: .bottom) { Rectangle().fill(theme.hairline).frame(height: 1) }
                    ForEach(Array(rows.enumerated()), id: \.offset) { position, row in
                        HStack(spacing: 0) {
                            ForEach(Array(row.enumerated()), id: \.offset) { index, cell in
                                cell.font(theme.font(Self.textSize))
                                    .foregroundStyle(theme.ink)
                                    .lineLimit(1)
                                    .padding(.horizontal, 10)
                                    .frame(width: index < widths.count ? widths[index] : 0, height: Self.rowHeight,
                                           alignment: Self.align(alignments, index))
                                    .accessibilityIdentifier(identifier.map { "\($0)-cell-\(position + 1)-\(index)" } ?? "")
                            }
                        }
                        .overlay(alignment: .bottom) {
                            if position < rows.count - 1 { Rectangle().fill(theme.hairline.opacity(0.3)).frame(height: 1) }
                        }
                    }
                }
            }
        }
        .frame(height: Self.rowHeight * CGFloat(rows.count + 1))
    }

    /// The thread's own size in the reference layout.
    static var textSize: CGFloat { Theme.isGrok ? DesktopChatMetrics.textSize : 12.5 }

    /// `py-2` around a 20 pt line, and its 1 pt rule.
    static let rowHeight: CGFloat = 37

    static func align(_ alignments: [MarkdownTableAlignment], _ index: Int) -> Alignment {
        switch index < alignments.count ? alignments[index] : .leading {
        case .leading: .leading
        case .trailing: .trailing
        case .center: .center
        }
    }
}
