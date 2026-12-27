// The pieces of Duet's Computer place: a row, the card of what waits, the
// drawing of a computer at rest, and what a row opens. A computer that
// sleeps, that is away or that shows nothing yet is drawn, never black.
import CompanionCore
import SwiftUI

extension DuetComputer {
    var title: String {
        if let name, !name.isEmpty { return name }
        if let owner { return String(localized: "\(owner)'s computer") }
        return place == .cloud ? String(localized: "Cloud computer") : String(localized: "Computer")
    }

    /// Who works there or since when it is silent, then where it is.
    var line: String {
        let parts: [String] = switch state {
        case .working:
            if case .support = place { [String(localized: "Support session, open now")] }
            else if workers.count > 2 { [String(localized: "\(workers.count) bots at work")] }
            else { [String(localized: "\(workers.formatted(.list(type: .and))) at work")] }
        case .ready: [String(localized: "Connected"), hasScreen ? String(localized: "Nothing running") : String(localized: "No screen to show")]
        case .paused: (lastSeenAt.map { [String(localized: "Seen \(DuetWords.ago($0))")] } ?? []) + [String(localized: "Not connected")]
        }
        return (parts + (mine ? [String(localized: "Your computer")] : [])).joined(separator: " · ")
    }

    private var mine: Bool {
        switch place {
        case .bot: owner == nil
        case .desktop: true
        case .cloud, .host, .support: false
        }
    }

    var symbol: String {
        switch place {
        case .cloud: "cloud"
        case .bot: owner == nil ? "laptopcomputer" : "cloud"
        case .desktop: "laptopcomputer"
        case .host: "desktopcomputer"
        case .support: "person.2"
        }
    }
}

struct DuetComputerRow: View {
    @Environment(\.themePalette) private var palette
    let computer: DuetComputer
    var busy = false
    let open: () -> Void

    var body: some View {
        let on = computer.state != .paused
        DuetSessionRow(symbol: computer.symbol, ink: (on ? palette.accentText : palette.textTertiary).color,
                       dot: computer.state == .working ? palette.success.color : nil,
                       title: computer.title, line: computer.line, busy: busy, identifier: "duet-computer-row.\(computer.id)", open: open)
    }
}

/// Work that waits on the person: an answer set aside, or a result to read.
struct DuetTurnRow: View {
    @Environment(\.themePalette) private var palette
    let turn: DuetComputerAsk
    let open: () -> Void

    var body: some View {
        let state = turn.finished ? String(localized: "Finished, to review") : String(localized: "Needs your answer")
        DuetSessionRow(symbol: "chevron.left.forwardslash.chevron.right", ink: palette.accentText.color, dot: palette.unreadDot.color,
                       title: turn.botName, line: turn.words.isEmpty ? state : "\(state) · \(turn.words)",
                       identifier: "duet-turn.\(turn.botId)", open: open)
    }
}

/// A row of the place: a tinted mark and its dot, a name, one line, a chevron.
struct DuetSessionRow: View {
    @Environment(\.themePalette) private var palette
    let symbol: String
    let ink: Color
    var dot: Color?
    let title: String
    let line: String
    var busy = false
    let identifier: String
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 10) {
                Image(systemName: symbol)
                    .font(.system(size: 15, weight: .regular))
                    .foregroundStyle(ink)
                    .frame(width: 36, height: 36)
                    .background(ink.opacity(0.17), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                    .overlay(alignment: .topTrailing) {
                        if let dot { Circle().fill(dot).frame(width: 8, height: 8).offset(x: 3, y: -3) }
                    }
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: title)
                        .font(palette.duetFont(16, .semibold))
                        .foregroundStyle(palette.textPrimary.color)
                        .lineLimit(2)
                    Text(verbatim: line)
                        .font(palette.duetFont(13))
                        .foregroundStyle(palette.textSecondary.color)
                        .lineLimit(2)
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                if busy {
                    ProgressView().tint(palette.textSecondary.color)
                } else {
                    Image(systemName: "chevron.right").font(.system(size: 14, weight: .medium)).foregroundStyle(palette.chevron.color)
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 15)
            .contentShape(Rectangle())
        }
        .buttonStyle(DuetPress())
        .disabled(busy)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }
}

/// What stopped for an answer. It is answered in its own conversation.
struct DuetAskCard: View {
    @Environment(\.themePalette) private var palette
    let ask: DuetComputerAsk
    let open: () -> Void
    let later: () -> Void

    var body: some View {
        DuetWaitCard {
            Image(systemName: "chevron.left.forwardslash.chevron.right")
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(palette.textPrimary.color)
                .frame(height: 24)
                .padding(.top, 4)
                .padding(.bottom, 12)
                .accessibilityHidden(true)
            Text("\(ask.botName) needs you")
                .font(palette.duetFont(16, .semibold))
                .foregroundStyle(palette.textPrimary.color)
            if !ask.words.isEmpty {
                Text("“\(ask.words)”")
                    .font(palette.duetFont(13.5))
                    .foregroundStyle(palette.textSecondary.color)
                    .lineLimit(3)
                    .padding(.top, 8)
            }
            Text("The work is stopped until you answer in the conversation.")
                .font(palette.duetFont(14.5))
                .foregroundStyle(palette.textPrimary.color)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 12)
            DuetButton(title: Text("Open the conversation"), filled: true, height: 41, action: open)
                .padding(.top, 14)
                .accessibilityIdentifier("duet-ask-open")
            DuetButton(title: Text("Not now"), height: 41, wide: false, action: later)
                .padding(.top, 11)
                .accessibilityIdentifier("duet-ask-later")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("duet-ask.\(ask.botId)")
    }
}

// MARK: - A computer at rest

/// A laptop in lines: its eyes shut while it sleeps, its link cut while it
/// is away, a quiet cursor while it has nothing to show.
struct DuetComputerArt: View {
    enum Mood { case asleep, away, idle }
    let mood: Mood
    var size: CGFloat = 84
    var ink: Color?
    @Environment(\.themePalette) private var palette

    var body: some View {
        let color = ink ?? palette.textPrimary.color
        Canvas { context, canvas in
            context.scaleBy(x: canvas.width / 84, y: canvas.width / 84)
            let style = StrokeStyle(lineWidth: 1.7, lineCap: .round, lineJoin: .round)
            var lid = Path(roundedRect: CGRect(x: 14, y: 8, width: 56, height: 38), cornerRadius: 6, style: .continuous)
            lid.addPath(Path(roundedRect: CGRect(x: 5, y: 49, width: 74, height: 7), cornerRadius: 3.5, style: .continuous))
            context.stroke(lid, with: .color(color), style: mood == .away ? StrokeStyle(lineWidth: 1.7, lineCap: .round, dash: [5, 4.4]) : style)
            var inside = Path()
            switch mood {
            case .asleep:
                for x in [31.0, 45.0] {
                    inside.move(to: CGPoint(x: x, y: 27))
                    inside.addQuadCurve(to: CGPoint(x: x + 8, y: 27), control: CGPoint(x: x + 4, y: 32))
                }
            case .away:
                inside.move(to: CGPoint(x: 36, y: 21)); inside.addLine(to: CGPoint(x: 48, y: 33))
                inside.move(to: CGPoint(x: 48, y: 21)); inside.addLine(to: CGPoint(x: 36, y: 33))
            case .idle:
                inside.move(to: CGPoint(x: 24, y: 20)); inside.addLine(to: CGPoint(x: 29, y: 24.5)); inside.addLine(to: CGPoint(x: 24, y: 29))
                inside.move(to: CGPoint(x: 34, y: 29)); inside.addLine(to: CGPoint(x: 43, y: 29))
            }
            context.stroke(inside, with: .color(color), style: style)
        }
        .frame(width: size, height: size * 60 / 84)
        .accessibilityHidden(true)
    }
}

/// On the remote screen's own black stage, while there is no picture.
struct DuetStageRest: View {
    let name: String
    let offline: Bool
    let none: Bool

    var body: some View {
        let ink = Color(hex: 0xC2C0B6)
        VStack(spacing: 0) {
            DuetComputerArt(mood: offline ? .away : none ? .asleep : .idle, ink: ink).padding(.bottom, 14)
            Text(none ? "This bot has no computer" : offline ? "Not connected" : "Nothing on this screen yet")
                .font(DuetFont.font(16, .semibold))
                .foregroundStyle(Color(hex: 0xF9F9F7))
            if !none {
                Text(offline ? "The picture comes back with the connection." : "The picture appears as soon as \(name) uses this computer.")
                    .font(DuetFont.font(13))
                    .foregroundStyle(ink)
                    .padding(.top, 3)
            }
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 32)
        .allowsHitTesting(false)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("duet-stage-rest")
    }
}

/// What a row opens: the app's own remote screen, or the drawing of a
/// computer that cannot be looked at now.
enum DuetOpenedComputer: Identifiable {
    case screen(DuetComputer, Bot, String?)
    case rest(DuetComputer)

    var id: String {
        switch self {
        case let .screen(row, _, _): "screen:\(row.id)"
        case let .rest(row): "rest:\(row.id)"
        }
    }
}

struct DuetComputerCover: View {
    let item: DuetOpenedComputer
    let bot: Bot
    let check: () async -> Void

    var body: some View {
        switch item {
        case let .screen(_, owner, picked): ComputerView(bot: owner, picked: picked)
        case let .rest(row): DuetComputerRest(computer: row, bot: bot, check: check)
        }
    }
}

struct DuetComputerRest: View {
    @Environment(\.themePalette) private var palette
    @Environment(\.dismiss) private var dismiss
    let computer: DuetComputer
    let bot: Bot
    let check: () async -> Void
    @State private var checking = false

    var body: some View {
        let away = computer.state == .paused
        ScrollView {
            VStack(spacing: 0) {
                DuetComputerArt(mood: away ? .asleep : .idle, size: 112).padding(.bottom, 20)
                Text(verbatim: computer.title)
                    .font(palette.duetFont(18, .semibold))
                    .foregroundStyle(palette.textPrimary.color)
                Text(verbatim: computer.line)
                    .font(palette.duetFont(13.5))
                    .foregroundStyle(palette.textSecondary.color)
                    .padding(.top, 3)
                VStack(alignment: .leading, spacing: 0) {
                    Text(away ? "This computer is not connected." : "This computer has no screen to show here.")
                        .font(palette.duetFont(15, .semibold))
                        .foregroundStyle(palette.textPrimary.color)
                    Text(away ? "Check that it is awake and online, with the Sagax app open." : "Turn on the Local VM in the Sagax app on that computer to see it here.")
                        .font(palette.duetFont(13))
                        .foregroundStyle(palette.textSecondary.color)
                        .padding(.top, 3)
                    DuetButton(title: Text("Check again"), height: 41, wide: false, busy: checking) { again() }
                    .padding(.top, 13)
                    .accessibilityIdentifier("duet-rest-check")
                }
                .fixedSize(horizontal: false, vertical: true)
                .multilineTextAlignment(.leading)
                .padding(13)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.attentionSurface.color, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay { RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.attentionBorder.color, lineWidth: 0.7) }
                .padding(.top, 40)
            }
            .multilineTextAlignment(.center)
            .padding(.horizontal, Duet.edge)
            .padding(.top, 54)
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            DuetPlaceTop(title: "Details", bot: bot, identifier: "duet-rest-title") {
                DuetRoundButton(symbol: "chevron.left", label: "Back", identifier: "duet-rest-back") { dismiss() }
            } trailing: { DuetRoundButton(symbol: "arrow.clockwise", label: "Refresh", identifier: "duet-rest-refresh", turning: true) { again() } }
        }
        .background(palette.bg.color.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("duet-rest")
    }

    private func again() {
        guard !checking else { return }
        checking = true
        Task {
            await check()
            checking = false
            // the list says what was found
            dismiss()
        }
    }
}
