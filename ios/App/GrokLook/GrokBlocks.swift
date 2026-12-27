// The reference layout's tables and code blocks (#9894): a table is a card of
// the thread, as wide and as round as a bubble, the reply's words in bubbles
// before and after it; the tools stand nowhere at rest. A long press opens
// them on both devices, and a pointer on the iPad shows them over the block
// (D-20261226-017): no band is kept for them.
import CompanionCore
import SwiftUI

/// How far a table reaches past the reply's words, to the bubble's edges.
struct GrokTableBleed: Equatable {
    var side: CGFloat
    /// Nil where the reply has something above or below its words.
    var top: CGFloat?
    var bottom: CGFloat?
}

/// Where the tables of a reply stand in its bubble.
struct GrokTableFrames: PreferenceKey {
    static let defaultValue: [Anchor<CGRect>] = []
    static func reduce(value: inout [Anchor<CGRect>], nextValue: () -> [Anchor<CGRect>]) { value += nextValue() }
}

/// A reply's bubble: whole, or in pieces around its tables.
struct GrokBubbleGround: View {
    let tables: [Anchor<CGRect>]
    let radius: CGFloat
    let fill: Color

    var body: some View {
        if tables.isEmpty {
            RoundedRectangle(cornerRadius: radius, style: .continuous).fill(fill)
        } else {
            GeometryReader { geometry in
                let pieces = GrokBubblePieces.around(tables.map { geometry[$0] }, height: geometry.size.height)
                Path { path in
                    for piece in pieces {
                        let rect = CGRect(x: 0, y: piece.lowerBound, width: geometry.size.width, height: piece.upperBound - piece.lowerBound)
                        path.addRoundedRect(in: rect, cornerSize: CGSize(width: radius, height: radius), style: .continuous)
                    }
                }
                .fill(fill)
            }
        }
    }
}

/// A table's place in the reply: out to the bubble's edges.
struct GrokTablePlace: ViewModifier {
    let bleed: GrokTableBleed?
    let first: Bool
    let last: Bool

    func body(content: Content) -> some View {
        if let bleed {
            content
                .anchorPreference(key: GrokTableFrames.self, value: .bounds) { [$0] }
                .padding(.horizontal, -bleed.side)
                .padding(.top, first ? bleed.top.map { -$0 } ?? 7 : 7)
                .padding(.bottom, last ? bleed.bottom.map { -$0 } ?? 7 : 7)
        } else {
            content
        }
    }
}

/// The table's grid: the thread's text size, a rule between two rows, long
/// words on several lines, the figures at the trailing edge.
struct GrokTableGrid: View {
    @Environment(\.themePalette) private var themePalette
    let headers: [Text]
    let rows: [[Text]]
    let labels: [[String]]
    /// Each column's widest cell, on one line.
    let widths: [CGFloat]
    let alignments: [MarkdownTableAlignment]
    let sort: RichSort?
    let size: CGFloat
    var identifier: String?
    @State private var room: CGFloat = 0

    private static let widest: CGFloat = 210
    private static let side: CGFloat = 14

    /// Long columns wrap; what is left of the card goes to the first one.
    private var drawn: [CGFloat] {
        var all = widths.map { min($0, Self.widest) + 2 * Self.side }
        if !all.isEmpty { all[0] += max(0, room - all.reduce(0, +)) }
        return all
    }

    var body: some View {
        let drawn = drawn
        OverflowScroll(hint: true) {
            VStack(alignment: .leading, spacing: 0) {
                row(headers, at: 0, widths: drawn, weight: .semibold)
                ForEach(Array(rows.enumerated()), id: \.offset) { position, cells in
                    Rectangle().fill(Theme.hairline).frame(height: 0.5)
                    row(cells, at: position + 1, widths: drawn, weight: .regular)
                }
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { room = $0 }
        .background(alignment: .topLeading) {
            if let identifier {
                Color.white.opacity(0.001).frame(width: 12, height: 12).accessibilityIdentifier(identifier)
            }
        }
    }

    private func row(_ cells: [Text], at position: Int, widths: [CGFloat], weight: Font.Weight) -> some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(Array(cells.enumerated()), id: \.offset) { index, cell in
                if index < widths.count {
                    let align = DesktopTableGrid.align(alignments, index)
                    HStack(spacing: 4) {
                        cell.font(Theme.font(size, weight))
                            .multilineTextAlignment(align == .trailing ? .trailing : align == .center ? .center : .leading)
                            .fixedSize(horizontal: false, vertical: true)
                        if position == 0, sort?.column == index {
                            Image(systemName: sort?.direction == .asc ? "arrow.up" : "arrow.down")
                                .font(.system(size: 10, weight: .semibold))
                        }
                    }
                    .foregroundStyle(Theme.textPrimary)
                    .padding(.horizontal, Self.side)
                    .padding(.vertical, 11)
                    .frame(width: widths[index], alignment: align)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(position < labels.count && index < labels[position].count ? labels[position][index] : "")
                    .modifier(RichIdentifier(identifier: identifier.map { "\($0)-cell-\(position)-\(index)" }))
                }
            }
        }
    }
}

/// The card around it.
struct GrokTableCard: ViewModifier {
    @Environment(\.themePalette) private var themePalette
    let on: Bool

    func body(content: Content) -> some View {
        if on {
            let shape = RoundedRectangle(cornerRadius: Theme.Metric.bubbleRadius, style: .continuous)
            content
                .background(BubbleColor.botReply(desktop: nil), in: shape)
                .clipShape(shape)
                .overlay(shape.strokeBorder(Theme.hairline, lineWidth: 0.5))
        } else {
            content
        }
    }
}

/// The iPad's tools: over the block while a pointer is on it, nowhere at rest.
struct GrokHoverTools<Tools: View>: ViewModifier {
    let on: Bool
    let theme: DesktopTheme
    @ViewBuilder let tools: () -> Tools
    @State private var hovering = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        if on {
            content
                .overlay(alignment: .topTrailing) {
                    if hovering {
                        HStack(spacing: 2) { tools() }
                            .padding(4)
                            .background(theme.raised, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(theme.hairline, lineWidth: 0.5))
                            .padding(6)
                            .transition(.opacity)
                    }
                }
                .onHover { over in
                    withAnimation(Motion.animation(.easeOut(duration: 0.12), reduce: reduceMotion)) { hovering = over }
                }
        } else {
            content
        }
    }
}

/// The tools of a block with no strip, on a long press.
struct GrokBlockMenu<Items: View>: ViewModifier {
    let on: Bool
    @ViewBuilder let items: () -> Items

    func body(content: Content) -> some View {
        if on { content.contextMenu { items() } } else { content }
    }
}
