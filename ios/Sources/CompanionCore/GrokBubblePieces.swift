import CoreGraphics

/// The reference layout (#9894): a reply that holds a table is a bubble for
/// the words before it, the table's own card, then a bubble for the words
/// after it. Where the words' bubbles stand, top to bottom.
public enum GrokBubblePieces {
    /// Between a card and the bubble beside it.
    public static let gap: CGFloat = 8
    /// Shorter than a line of text: there are no words there.
    static let least: CGFloat = 20

    public static func around(_ tables: [CGRect], height: CGFloat) -> [ClosedRange<CGFloat>] {
        var pieces: [ClosedRange<CGFloat>] = []
        var top: CGFloat = 0
        for table in tables.sorted(by: { $0.minY < $1.minY }) {
            if table.minY - gap - top >= least { pieces.append(top...(table.minY - gap)) }
            top = max(top, table.maxY + gap)
        }
        if height - top >= least { pieces.append(top...height) }
        return pieces
    }
}
