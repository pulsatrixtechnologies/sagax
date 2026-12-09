/// Local navigation over the account's pending cards. Moving through the
/// stack never answers, dismisses or changes the server order of a card.
public struct WatchWaitingStack {
    public let entries: [PinnedWaitingEntry]
    public let index: Int?

    public init(entries: [PinnedWaitingEntry], selected: String?) {
        self.entries = entries
        index = selected.flatMap { id in
            entries.firstIndex { $0.id == id }
        } ?? entries.indices.first
    }

    public static func focusedEntry(in entries: [PinnedWaitingEntry], matching focus: String) -> PinnedWaitingEntry? {
        entries.first { $0.item.messageId == focus || $0.item.id == focus }
    }

    public var current: PinnedWaitingEntry? { index.map { entries[$0] } }

    public func adjacentID(goingForward: Bool) -> String? {
        guard let index, entries.count > 1 else { return nil }
        let offset = goingForward ? 1 : -1
        return entries[(index + offset + entries.count) % entries.count].id
    }
}
