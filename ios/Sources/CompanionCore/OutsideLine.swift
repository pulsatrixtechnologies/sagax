import Foundation

// A line written outside (shared/outside-line.ts): a message of a linked
// Telegram group. Nobody of this server wrote it: it has a role of its own,
// `Message.Role.outside`, which a role that is missing or unknown decodes to.
// Its writer chose the name it carries, so every reader of a line's writer
// goes through `Message.authorName`: where the line comes from is said
// first, before anything the writer chose and before any cut.
// shared/outside-name.vectors.json holds the same cases for every platform.

public enum OutsideLine {
    private static let origin = "Telegram"
    private static let afterOrigin = " \u{B7} "
    private static let nameMax = 40

    /// An outside writer as everyone reads them: "Telegram · Eve", or
    /// "Telegram" alone. Given its own answer, it gives it back.
    public static func writer(_ name: String?) -> String {
        let own = withoutOrigin(clean(withoutOrigin((name ?? "").trimmingCharacters(in: .whitespacesAndNewlines))))
        return own.isEmpty ? origin : origin + afterOrigin + own
    }

    private static func withoutOrigin(_ name: String) -> String {
        var own = name
        while own == origin || own.hasPrefix(origin + afterOrigin) {
            own = String(own.dropFirst(origin.count + afterOrigin.count)).trimmingCharacters(in: .whitespaces)
        }
        return own
    }

    /// The writer's own part of the name, on one line and within a bounded
    /// length; "" when nothing readable is left.
    private static func clean(_ raw: String) -> String {
        var shown: [Unicode.Scalar] = []
        var marks = 0
        for scalar in raw.unicodeScalars {
            let next: Unicode.Scalar
            if scalar == "\u{2019}" { next = "'" }
            else if scalar == "@" { next = "\u{FF20}" }
            else if scalar.properties.isWhitespace || isDelimiter(scalar) { next = " " }
            else if isDrawn(scalar) { next = scalar }
            else { continue }
            if isMark(next) {
                marks += 1
                // no mark without a letter to sit on, and no pile of them
                if shown.isEmpty || marks > 3 { continue }
            } else {
                marks = 0
            }
            if next == " ", shown.isEmpty || shown.last == " " { continue }
            shown.append(next)
        }
        while shown.last == " " { shown.removeLast() }
        guard shown.contains(where: isReadable) else { return "" }
        guard shown.count > nameMax else { return text(shown) }
        var cut = Array(shown.prefix(nameMax - 1))
        while cut.last == " " { cut.removeLast() }
        return text(cut) + "\u{2026}"
    }

    private static func text(_ scalars: [Unicode.Scalar]) -> String {
        String(String.UnicodeScalarView(scalars))
    }

    private static func isMark(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .nonspacingMark, .spacingMark, .enclosingMark: true
        default: false
        }
    }

    private static func isReadable(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
             .decimalNumber, .letterNumber, .otherNumber: true
        default: scalar.properties.isEmoji
        }
    }

    /// What a name may hold, by Unicode class. Controls, direction and
    /// zero-width characters, and symbols (some draw nothing) are in none.
    private static func isDrawn(_ scalar: Unicode.Scalar) -> Bool {
        if scalar.properties.isDefaultIgnorableCodePoint { return false }
        if isReadable(scalar) || isMark(scalar) { return true }
        switch scalar.properties.generalCategory {
        case .connectorPunctuation, .dashPunctuation, .otherPunctuation, .currencySymbol: return true
        default: return false
        }
    }

    /// What sets a name apart from the words after it: quotes, brackets, the
    /// colon in each of its widths, and the signs used as brackets.
    private static func isDelimiter(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .initialPunctuation, .finalPunctuation, .openPunctuation, .closePunctuation, .mathSymbol: return true
        default: return ["\"", ":", "\u{FE13}", "\u{FE55}", "\u{FF02}", "\u{FF1A}"].contains(scalar)
        }
    }
}

public extension Message {
    /// A message of a linked Telegram group: nobody of this server wrote it.
    var isOutsideLine: Bool { role == .outside }

    /// The one way to read who a line names as its writer: an outside
    /// writer behind the origin, anyone else as the server stored them.
    var authorName: String? { isOutsideLine ? OutsideLine.writer(sender?.name) : sender?.name }

    /// The mark over the line's words that says where it came from.
    var provenanceMark: String? {
        switch role {
        case .bot: relayVia ?? (webhookPost == true ? "webhook" : nil)
        case .user: nil
        case .outside: "telegram"
        }
    }

    /// The line's words where no name stands beside them (a chat's row, a
    /// call's transcript): an outside line opens with its writer.
    func withOutsideWriter(_ words: String) -> String {
        isOutsideLine ? "\(OutsideLine.writer(sender?.name)): \(words)" : words
    }
}

public extension SearchHit {
    /// What the result is named by: its conversation, behind the writer of
    /// an outside line.
    var title: String { role == .outside ? "\(OutsideLine.writer(from)) \u{B7} \(name)" : name }
}

extension KeyedDecodingContainer {
    /// A line that lost its role is nobody's of this server.
    func decode(_ type: Message.Role.Type, forKey key: Key) throws -> Message.Role {
        try decodeIfPresent(type, forKey: key) ?? .outside
    }
}
