// Fixed sentences a server words in English: the app's catalog carries their
// French, so a French interface never shows them as they came. A sentence
// the catalog does not know stays as the server wrote it.
import Foundation

public enum ServerText {
    /// Looks a catalog key up, falling back to the key itself (Bundle.main in
    /// the app; tests inject the app's catalog, which Bundle.main lacks).
    public typealias Lookup = (String) -> String

    nonisolated(unsafe) private static var lookup: Lookup = {
        Bundle.main.localizedString(forKey: $0, value: $0, table: nil)
    }

    public static func localized(_ text: String, lookup: Lookup? = nil) -> String {
        if let locked = lockedPairing(text) { return locked }
        if let notes = teamNotes(text) { return notes }
        if let stopped = stoppedTurn(text) { return stopped }
        if let page = savedPage(text) { return page }
        // The server stores a few fixed sentences with an em dash. The string
        // catalog does not: the desktop already says those sentences with a
        // colon, and the phone looks the server sentence up in that form.
        // An unknown sentence still comes back as the server wrote it.
        return (lookup ?? self.lookup)(catalogKey(text))
    }

    /// Catalog key for a server sentence: an em dash or en dash becomes a colon.
    private static func catalogKey(_ text: String) -> String {
        text
            .replacingOccurrences(of: " \u{2014} ", with: ": ")
            .replacingOccurrences(of: " \u{2013} ", with: ": ")
            .replacingOccurrences(of: "\u{2014}", with: ":")
            .replacingOccurrences(of: "\u{2013}", with: ":")
    }

    /// A device locked out of pairing: the server names the end in UTC
    /// (server/auth/sessions.ts `lockEndsAt`); it is shown on this device's
    /// clock, as the desktop shows it.
    static func lockedPairing(_ text: String, now: Date = Date()) -> String? {
        guard text.hasPrefix("too many wrong codes from this device") || text.hasPrefix("too many failed pairing attempts"),
              let range = text.range(of: #"\d{2}:\d{2}(?= UTC)"#, options: .regularExpression)
        else { return nil }
        let parts = text[range].split(separator: ":").compactMap { Int($0) }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? calendar.timeZone
        guard parts.count == 2,
              let at = calendar.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: now)
        else { return nil }
        let time = at.formatted(date: .omitted, time: .shortened)
        return String(localized: "Too many wrong codes from this device. Try again at \(time).")
    }

    /// Why a turn stopped, when the sentence carries a number, a command or
    /// a name (server/turns/turn-watchdog.ts `stallNotice`,
    /// shared/turn-cause-words.ts).
    static func stoppedTurn(_ text: String) -> String? {
        if let minutes = captures(#"^no activity for (\d+) minutes, so the turn was stopped$"#, in: text)?.first.flatMap(Int.init) {
            return String(localized: "No activity for \(minutes) minutes, so the turn was stopped.")
        }
        if let parts = captures(#"^the command `(.+)` ran for (\d+) minutes without finishing and looks stuck, so the turn was stopped$"#, in: text),
           parts.count == 2, let minutes = Int(parts[1]) {
            let command = parts[0]
            return String(localized: "The command `\(command)` ran for \(minutes) minutes without finishing and looks stuck, so the turn was stopped.")
        }
        if let token = captures(#"^This turn ended without an answer \(the engine stopped with "(.+)"\)\. Send your message again\.$"#, in: text)?.first {
            return String(localized: "This turn ended without an answer (the engine stopped with \"\(token)\"). Send your message again.")
        }
        if let place = captures(#"^This turn stopped: the bot's Works on changed from This computer to (.+) while it ran\. Send your message again\.$"#, in: text)?.first {
            let shown = Bundle.main.localizedString(forKey: place, value: place, table: nil)
            return String(localized: "This turn stopped: the bot's Works on changed from This computer to \(shown) while it ran. Send your message again.")
        }
        if let detail = captures(#"^turn interrupted — Sagax restarted; resuming failed: (.+)$"#, in: text)?.first {
            return String(localized: "Sagax restarted and the turn could not resume: \(detail)")
        }
        return nil
    }

    /// The line a saved page leaves in a conversation
    /// (server/artifacts/artifact-chat-card.ts).
    public static func savedPage(_ text: String) -> String? {
        if let title = captures(#"^Page saved: (.+)$"#, in: text)?.first { return String(localized: "Page saved: \(title)") }
        if let parts = captures(#"^Page updated: (.+) \((v\d+)\)$"#, in: text), parts.count == 2 {
            let title = parts[0], version = parts[1]
            return String(localized: "Page updated: \(title) (\(version))")
        }
        return nil
    }

    private static func captures(_ pattern: String, in text: String) -> [String]? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.dotMatchesLineSeparators]),
              let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
        else { return nil }
        return (1..<match.numberOfRanges).compactMap { Range(match.range(at: $0), in: text).map { String(text[$0]) } }
    }

    /// "3 team notes" (server/routes/memory-manager.ts).
    static func teamNotes(_ text: String) -> String? {
        let words = text.split(separator: " ")
        guard words.count == 3, let count = Int(words[0]), words[1] == "team", words[2] == "note" || words[2] == "notes"
        else { return nil }
        return count == 1 ? String(localized: "1 team note") : String(localized: "\(count) team notes")
    }
}

/// A failed turn's row reads as its cause, never "error: …" (the desktop's
/// chat row, src/lib/failed-turn.ts).
public enum FailedTurnWords {
    public static func shown(_ name: String) -> String {
        guard let cause = FailureDedup.failedTurnCause(name) else { return name }
        return cause == "turn stopped" ? String(localized: "Turn stopped") : ServerText.localized(cause)
    }
}
