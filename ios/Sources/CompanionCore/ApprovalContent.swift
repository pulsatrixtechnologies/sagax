import Foundation

/// What the approval card writes once, and how it words the time left.
public enum ApprovalContent {
    /// Whether a summary line only repeats `whole`: the same words, or their
    /// start cut short with an ellipsis. The card then leaves the line out.
    public static func saysAgain(_ summary: String, _ whole: String?) -> Bool {
        guard let whole else { return false }
        func flat(_ text: String) -> String { text.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
        let line = flat(summary)
        if line == flat(whole) { return true }
        return line.hasSuffix("…") && flat(whole).hasPrefix(line.dropLast().trimmingCharacters(in: .whitespaces))
    }

    /// Whether a text of `height` still has words under a view `shown` tall,
    /// scrolled down by `scrolled`.
    public static func goesOn(height: CGFloat, shown: CGFloat, scrolled: CGFloat) -> Bool {
        height - shown - max(0, scrolled) > 1
    }

    /// Where the next part starts, as the scroll anchor (0 the top, 1 the end).
    public static func nextPart(height: CGFloat, shown: CGFloat, scrolled: CGFloat) -> CGFloat {
        let end = height - shown
        guard end > 0 else { return 1 }
        // one view down, less a line that stays in sight
        return min(1, (max(0, scrolled) + max(shown / 2, shown - 20)) / end)
    }

    /// What is left before a request expires (src/lib/approval-expiry.ts):
    /// from an hour up, "5 hours" or "7 days" in the app's language, hours up
    /// to two days; under an hour, the clock.
    public static func timeLeft(seconds: Int, locale: Locale) -> String {
        guard seconds >= 3600 else { return String(format: "%d:%02d", seconds / 60, seconds % 60) }
        // a request made for seven days reads "7 days" just after it is made
        let slack = seconds + 60
        let inDays = slack >= 2 * 86_400
        let count = inDays ? (seconds + 3600) / 86_400 : slack / 3600
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = locale
        let formatter = DateComponentsFormatter()
        formatter.calendar = calendar
        formatter.unitsStyle = .full
        formatter.allowedUnits = inDays ? .day : .hour
        return formatter.string(from: inDays ? DateComponents(day: count) : DateComponents(hour: count)) ?? "\(count)"
    }
}
