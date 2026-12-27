// What Duet's approval card writes in view (#9616). The card is calm, never
// short: everything the app's own dock shows before a yes is on the card, and
// a yes says the card's text was shown only when it was.
import Foundation

public enum DuetApprovalRules {
    /// What stands under the title, in view, before any answer.
    public enum Request: Hashable, Sendable {
        /// A message to teammates: who it goes to and its words.
        case teammate(TeammateAsk)
        /// What runs or what is proposed (a command, a path, an address, the
        /// card's own text), written whole on a block that scrolls.
        case text(String)
        /// The card has no text of its own.
        case none
    }

    /// The same text the dock of every other look prints (`ApprovalHeading.detail`),
    /// never folded.
    public static func request(_ card: OptionCard) -> Request {
        if let ask = TeammateAsk.parse(card) { return .teammate(ask) }
        guard let text = ApprovalHeading.detail(card), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .none }
        return .text(text)
    }

    /// The sentence over the request, left out when it only says it again.
    public static func sentence(_ line: String, over request: Request) -> String? {
        if case let .text(whole) = request, ApprovalContent.saysAgain(line, whole) { return nil }
        return line.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : line
    }

    /// Whether a yes on this card may say the card's text was shown
    /// (`ApprovalDockRules.decision(whole:)`, `OptionCard.wholeText`): the
    /// block in view holds all of it. A teammate ask is drawn as the dock of
    /// every other look draws it, so it answers as that dock does.
    public static func showsWhole(_ card: OptionCard) -> Bool {
        guard card.wholeText != nil else { return true }
        func flat(_ text: String) -> String { text.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
        let whole = flat(card.subtitle)
        if whole.isEmpty { return true }
        switch request(card) {
        case .teammate: return true
        case let .text(text): return flat(text).contains(whole)
        case .none: return false
        }
    }
}
