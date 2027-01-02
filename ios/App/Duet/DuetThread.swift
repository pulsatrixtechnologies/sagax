// The conversation in Duet (#9616): a reply that says a lot is a full-width
// card, a short one hugs its words, the person's own words sit in clay on the
// right. Between them, quiet dates, a wavy "New" line, and an outlined pill
// while the bot works. The rows are the app's own (`TextBubble`,
// `MarkdownText`, `ChatLiveTail`); this file holds their measures and the
// lines only Duet draws.
import CompanionCore
import SwiftUI

enum DuetThread {
    /// Replies up to one line of a phone hug their words.
    static let shortReply = 44
    static let cardRadius: CGFloat = 26
    static let shortRadius: CGFloat = 18
    /// The person's words never start further left than this.
    static let mineLead: CGFloat = 60

    /// A reply that says little: one line, nothing drawn in it.
    static func isShort(_ text: String) -> Bool {
        text.count <= shortReply && !text.contains("\n") && !text.contains("```")
    }

    /// The space above a row, by who spoke last: an answer stands close to
    /// its question, a new question a step apart, a run of cards tight.
    static func gap(after previous: TranscriptRow, before row: TranscriptRow) -> CGFloat {
        if row.role == previous.role { return 9 }
        return row.role == .user ? 24 : 17
    }
}

/// What a bubble measures in Duet; nil in every other look.
struct DuetBubble {
    let radius: CGFloat
    let vertical: CGFloat
    /// A card takes the conversation's width.
    let fills: Bool

    static func of(mine: Bool, text: String, attached: Bool = false) -> DuetBubble? {
        guard Theme.isDuet else { return nil }
        if mine { return DuetBubble(radius: DuetThread.shortRadius, vertical: 8, fills: false) }
        return DuetThread.isShort(text) && !attached
            ? DuetBubble(radius: DuetThread.shortRadius, vertical: 8, fills: false)
            : DuetBubble(radius: DuetThread.cardRadius, vertical: 13, fills: true)
    }
}

/// « Aujourd'hui 7 h 50 » between two stretches of the conversation.
struct DuetDateLine: View {
    @Environment(\.themePalette) private var palette
    let date: Date
    var first = false

    var body: some View {
        Text(RelativeStamp.separator(date))
            .font(Theme.font(11.5, .semibold))
            .foregroundStyle(palette.chatTimestamp.color)
            .frame(maxWidth: .infinity)
            .padding(.top, first ? 8 : 19)
            .padding(.bottom, 19)
    }
}

/// « Nouveau » between two wavy rules.
struct DuetNewLine: View {
    @Environment(\.themePalette) private var palette

    private struct Wave: Shape {
        func path(in rect: CGRect) -> Path {
            var path = Path()
            path.move(to: CGPoint(x: 0, y: rect.midY))
            for x in stride(from: CGFloat(0), through: rect.width, by: 1) {
                path.addLine(to: CGPoint(x: x, y: rect.midY + 1.6 * sin(x / 15 * 2 * .pi)))
            }
            return path
        }
    }

    var body: some View {
        HStack(spacing: 9) {
            Wave().stroke(palette.unreadDot.color.opacity(0.65), lineWidth: 1).frame(height: 6)
            Text("New")
                .font(Theme.font(12, .semibold))
                .foregroundStyle(palette.isDark ? palette.accent.color : Color(hex: 0x9A4A2E))
                .fixedSize()
            Wave().stroke(palette.unreadDot.color.opacity(0.65), lineWidth: 1).frame(height: 6)
        }
        .padding(.horizontal, 5)
        .padding(.vertical, 14)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("New messages"))
        .accessibilityIdentifier("chat-new-divider")
    }
}

/// The reply that is being made: an outline, two turning dots or the step's
/// mark, and a short verb.
struct DuetWorkingPill: View {
    @Environment(\.themePalette) private var palette
    var paused = false
    let words: Text
    /// A tool is running: its mark stands where the dots turn.
    var symbol: String?

    var body: some View {
        HStack(spacing: 8) {
            if let symbol {
                Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(palette.textSecondary.color).frame(width: 16)
            } else {
                DuetTurningDots(paused: paused)
            }
            words.font(Theme.font(14.5)).foregroundStyle(palette.textSecondary.color).lineLimit(1).truncationMode(.middle)
        }
        .padding(.leading, 10)
        .padding(.trailing, 14)
        .frame(minHeight: 34)
        .overlay { Capsule().strokeBorder(palette.hairline.color, lineWidth: 1) }
    }

    /// The mark of a step, by its key (shared/working-step.ts).
    static func symbol(_ step: WorkingStep?) -> String? {
        switch step?.key {
        case nil: nil
        case "readMail"?, "writeMail"?: "envelope"
        case "calendar"?, "writeCalendar"?: "calendar"
        case "readChat"?, "writeChat"?: "bubble.left"
        case "browse"?, "readPage"?, "searchWeb"?: "globe"
        case "run"?: "terminal"
        case "readFile"?, "writeFile"?, "editFile"?, "searchFiles"?: "doc"
        case "screen"?, "computer"?: "display"
        case "teammate"?, "subagent"?: "person.2"
        case "memory"?: "brain"
        default: "wrench.adjustable"
        }
    }
}

/// Two dots that turn around each other; still under Reduce Motion.
private struct DuetTurningDots: View {
    let paused: Bool
    @Environment(\.themePalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: paused || reduceMotion)) { time in
            let turn = (time.date.timeIntervalSinceReferenceDate / 1.3).truncatingRemainder(dividingBy: 1)
            let angle = ((paused || reduceMotion ? 0.35 : turn) - 0.35) * 2 * .pi
            ZStack {
                Circle().frame(width: 6.5, height: 6.5).offset(x: 4 * cos(angle), y: 2.2 * sin(angle))
                Circle().frame(width: 6.5, height: 6.5).offset(x: -4 * cos(angle), y: -2.2 * sin(angle))
            }
            .foregroundStyle(palette.accent.color)
        }
        .frame(width: 16, height: 14)
        .accessibilityHidden(true)
    }
}

/// Under a finished answer, once: what the person talks with.
struct DuetNote: View {
    @Environment(\.themePalette) private var palette
    let name: String

    var body: some View {
        Text("\(name) is an AI and can make mistakes.")
            .font(Theme.font(12.5))
            .foregroundStyle(palette.textTertiary.color)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.leading, 14)
            .padding(.top, 24)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("duet-note")
    }
}
