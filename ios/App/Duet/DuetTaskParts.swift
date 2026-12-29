// The parts of the Tasks place: the ring that says where a task is, its row,
// the page it produced, and the drawing of the card that stands for them all.
import CompanionCore
import SwiftUI

enum DuetTaskMetrics {
    static let ring: CGFloat = 17
    /// From the screen's edge to a row's words.
    static let words: CGFloat = 47
    static let rowGap: CGFloat = 24
    static let sectionGap: CGFloat = 38
    static let paper = CGSize(width: 160, height: 90)
}

enum DuetTaskWords {
    static func state(_ status: DuetTaskStatus) -> String {
        switch status {
        case .needsInput: String(localized: "duetTasks.state.needsInput")
        case .working: String(localized: "duetTasks.state.working")
        case .review: String(localized: "duetTasks.state.review")
        case .done: String(localized: "duetTasks.state.done")
        }
    }

    static func age(_ age: DuetTaskAge) -> String {
        switch age {
        case .now: String(localized: "duetTasks.age.now")
        case let .minutes(n): String(localized: "duetTasks.age.minutes \(n)")
        case let .hours(n): String(localized: "duetTasks.age.hours \(n)")
        case let .days(n): String(localized: "duetTasks.age.days \(n)")
        case let .weeks(n): String(localized: "duetTasks.age.weeks \(n)")
        }
    }

    static func filter(_ filter: DuetTaskFilter) -> String {
        switch filter {
        case .all: String(localized: "duetTasks.all")
        case .needsInput: state(.needsInput)
        case .working: state(.working)
        case .review: state(.review)
        }
    }
}

extension DuetTaskStatus {
    /// Amber waits on the person, green is ready; what goes on or is over stays quiet.
    func color(_ palette: SkinPalette) -> Color {
        switch self {
        case .needsInput: palette.warning.readable(on: palette.bg).color
        case .review: palette.success.readable(on: palette.bg).color
        case .working: palette.textSecondary.color
        case .done: palette.textTertiary.color
        }
    }

    /// How far the ring is closed.
    var share: CGFloat {
        switch self {
        case .needsInput: 0.82
        case .working: 0.32
        case .review: 0.88
        case .done: 1
        }
    }
}

/// Where a task is. It turns while a bot works, and holds still otherwise.
struct DuetTaskRing: View {
    @Environment(\.themePalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let status: DuetTaskStatus

    var body: some View {
        let color = status.color(palette)
        ZStack {
            Circle().stroke(color.opacity(0.28), lineWidth: 2)
            TimelineView(.animation(minimumInterval: 1 / 60, paused: status != .working || reduceMotion)) { time in
                let turn = status == .working && !reduceMotion
                    ? (time.date.timeIntervalSinceReferenceDate / 1.6).truncatingRemainder(dividingBy: 1) : 0
                Circle().trim(from: 0, to: status.share)
                    .stroke(color, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                    .rotationEffect(.degrees(turn * 360 - 90))
            }
            if status == .done {
                Image(systemName: "checkmark").font(.system(size: 7.5, weight: .bold)).foregroundStyle(color)
            }
        }
        .frame(width: DuetTaskMetrics.ring - 2, height: DuetTaskMetrics.ring - 2)
        .padding(1)
        .animation(.snappy(duration: 0.4), value: status)
        .accessibilityHidden(true)
    }
}

/// One line that leaves through a fade at its end, never with an ellipsis.
struct DuetFadedLine: View {
    let text: Text

    var body: some View {
        text.lineLimit(1).opacity(0)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .leading) { text.lineLimit(1).fixedSize() }
            .mask {
                HStack(spacing: 0) {
                    Rectangle()
                    LinearGradient(colors: [.black, .black.opacity(0)], startPoint: .leading, endPoint: .trailing).frame(width: 26)
                }
                .padding(.vertical, -6)
            }
    }
}

struct DuetTaskRow: View {
    @Environment(\.themePalette) private var palette
    let task: DuetTask
    let layout: UILayout
    /// The bot's name, when it is not the Primary Bot.
    var botName: String?
    var busy = false
    let open: () -> Void
    let openDocument: (DuetTaskDocument) -> Void

    private var under: Text {
        var parts: [Text] = []
        if layout.shows("taskState", in: .duetTaskParts) {
            parts.append(Text(verbatim: DuetTaskWords.state(task.status)).foregroundColor(task.status.color(palette)))
        }
        if let botName { parts.append(Text(verbatim: botName)) }
        if !task.summary.isEmpty { parts.append(Text(verbatim: task.summary)) }
        guard let first = parts.first else { return Text(verbatim: " ") }
        return parts.dropFirst().reduce(first) { $0 + Text(verbatim: " · ") + $1 }
    }

    var body: some View {
        let document = layout.shows("taskDocument", in: .duetTaskParts) ? task.document : nil
        VStack(alignment: .leading, spacing: 0) {
            Button {
                Haptics.selection()
                open()
            } label: { words }
                .buttonStyle(DuetPress())
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: [task.title, DuetTaskWords.state(task.status), botName, task.summary].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")))
                .accessibilityValue(Text(verbatim: DuetTaskWords.age(.of(task.at))))
                .accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("duet-task.\(task.id)")
            if let document {
                Button {
                    Haptics.selection()
                    openDocument(document)
                } label: { DuetTaskPaper(document: document) }
                    .buttonStyle(DuetPress())
                    .padding(.leading, DuetTaskMetrics.words - Duet.edge)
                    .padding(.top, 13)
                    .accessibilityLabel(Text(verbatim: document.title))
                    .accessibilityHint(Text("duetTasks.document.open"))
                    .accessibilityIdentifier("duet-task-document.\(document.id)")
            }
        }
        // the line from the ring to the page it produced
        .overlay(alignment: .topLeading) {
            if document != nil {
                DuetTaskThreadLine()
                    .stroke(palette.hairline.color, style: StrokeStyle(lineWidth: 1, lineCap: .round))
                    .frame(width: DuetTaskMetrics.words - Duet.edge - DuetTaskMetrics.ring / 2 - 4)
                    .padding(.leading, DuetTaskMetrics.ring / 2)
                    .padding(.top, DuetTaskMetrics.ring + 11)
                    .padding(.bottom, DuetTaskMetrics.paper.height / 2)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
        .opacity(busy ? 0.5 : 1)
        .disabled(busy)
    }

    private var words: some View {
        HStack(alignment: .top, spacing: 0) {
            DuetTaskRing(status: task.status)
                .padding(.top, 1)
                .frame(width: DuetTaskMetrics.words - Duet.edge, alignment: .leading)
            VStack(alignment: .leading, spacing: 4.5) {
                HStack(spacing: 8) {
                    DuetFadedLine(text: Text(verbatim: task.title))
                        .font(palette.duetFont(14, .semibold))
                        .foregroundStyle((task.status == .done ? palette.textSecondary : palette.textPrimary).color)
                    if layout.shows("taskAge", in: .duetTaskParts) {
                        Text(verbatim: DuetTaskWords.age(.of(task.at)))
                            .font(palette.duetFont(12.5)).foregroundStyle(palette.textTertiary.color).fixedSize()
                    }
                }
                DuetFadedLine(text: under).font(palette.duetFont(12.5)).foregroundStyle(palette.textSecondary.color)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .topLeading)
        .contentShape(Rectangle())
    }
}

/// Down from the ring, then round to the page.
private struct DuetTaskThreadLine: Shape {
    func path(in rect: CGRect) -> Path {
        let turn: CGFloat = min(10, rect.width, max(0, rect.height))
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY - turn))
        path.addQuadCurve(to: CGPoint(x: rect.minX + turn, y: rect.maxY), control: CGPoint(x: rect.minX, y: rect.maxY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        return path
    }
}

/// The page a task produced: a sheet of paper with its title and its day.
struct DuetTaskPaper: View {
    let document: DuetTaskDocument

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(verbatim: document.title)
                .font(DuetFont.font(10.5, .medium)).foregroundStyle(Color(hex: 0x1A1A18))
                .lineLimit(3).multilineTextAlignment(.leading)
            Text(Date(timeIntervalSince1970: document.at / 1000), format: .dateTime.day().month(.abbreviated).year())
                .font(DuetFont.font(5.5)).foregroundStyle(Color(hex: 0x5C5B55))
                .padding(.horizontal, 2.5).padding(.vertical, 1)
                .background(Color(hex: 0xEFEEEA), in: RoundedRectangle(cornerRadius: 2))
        }
        .padding(.horizontal, 21).padding(.top, 12)
        .frame(width: DuetTaskMetrics.paper.width, height: DuetTaskMetrics.paper.height, alignment: .topLeading)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.black.opacity(0.08), lineWidth: 0.6) }
    }
}

/// Two clouds: nothing presses.
struct DuetClouds: View {
    @Environment(\.themePalette) private var palette

    var body: some View {
        let ink = palette.textPrimary.color, low = palette.cardRaised.color
        Canvas { context, _ in
            let line = StrokeStyle(lineWidth: 1.2, lineCap: .round, lineJoin: .round)
            let high = Path(SVGPath.cached("M9 30.4A7.6 7.6 0 0 1 9.6 15.4C8.9 6 15 1 21 1C25 1 27.6 3.2 29 6.4C31 3 34 1.8 37 2C43 2.4 46.4 7 45.6 13.6C52 13.6 55 17.4 55 21.6C55 26.6 51.4 29.8 46.6 29.8Z"))
            context.stroke(high, with: .color(ink), style: line)
            let small = Path(SVGPath.cached("M10 44.6C6.6 44.6 4.6 42.6 4.6 39.8C4.6 36.8 7 34.8 10.6 35C11.6 30.6 14.8 28 18.6 28C22.6 28 25.6 30.8 26.4 35C31 34.6 34.4 36.4 34.4 39.8C34.4 42.8 32 44.4 28.6 44.4Z"))
            context.fill(small, with: .color(low))
            context.stroke(small, with: .color(ink), style: line)
        }
        .frame(width: 56, height: 46)
        .accessibilityHidden(true)
    }
}

/// An outlined capsule as wide as its words.
struct DuetTaskCapsule: View {
    @Environment(\.themePalette) private var palette
    let title: Text
    var size: CGFloat
    var inset: CGFloat
    var height: CGFloat
    let action: () -> Void

    var body: some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            title.font(palette.duetFont(size, .semibold)).foregroundStyle(palette.textPrimary.color).lineLimit(1)
                .padding(.horizontal, inset).frame(minHeight: height)
                .overlay { Capsule().strokeBorder(palette.hairline.color, lineWidth: 1) }
                .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(DuetPress())
        .fixedSize()
    }
}

/// The dashed card: what the place has to say when no row says it.
struct DuetTasksCard: View {
    @Environment(\.themePalette) private var palette
    let title: String
    var detail: String?
    var button: String?
    var buttonId = "duet-tasks-card-action"
    var action: () -> Void = {}

    var body: some View {
        VStack(spacing: 0) {
            DuetClouds().padding(.bottom, 14)
            Text(verbatim: title).font(palette.duetFont(14)).foregroundStyle(palette.textPrimary.color)
                .fixedSize(horizontal: false, vertical: true)
            if let detail {
                Text(verbatim: detail).font(palette.duetFont(12.5)).foregroundStyle(palette.textSecondary.color)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 4)
            }
            if let button {
                DuetTaskCapsule(title: Text(verbatim: button), size: 13.5, inset: 28, height: 40, action: action)
                    .padding(.top, 11)
                    .accessibilityIdentifier(buttonId)
            }
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 20)
        .padding(.top, 29)
        .padding(.bottom, button == nil ? 29 : 20)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
        .overlay {
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .strokeBorder(palette.hairline.color, style: StrokeStyle(lineWidth: 1, dash: [3.4, 3.4]))
                .allowsHitTesting(false)
        }
    }
}
