// The Primary Bot at the top of Duet: its own face, drawn as every other
// screen draws it, and a line that runs around it while it thinks, uses a
// tool, listens or speaks. The line never crosses the face, so a picture
// comes alive as well as a mascot does.
import CompanionCore
import SwiftUI

enum DuetMood: String, Equatable {
    case idle, calm, thinking, tool, listening, speaking

    /// From what the bot does now: a call first, then its turn.
    static func of(call: CallState?, busy: Bool, tool: Bool) -> DuetMood {
        if let call {
            switch call.mascot {
            case .listening: return .listening
            case .sending: return .speaking
            default: return .thinking
            }
        }
        return busy ? (tool ? .tool : .thinking) : .idle
    }

    var face: MausState {
        switch self {
        case .thinking: .thinking
        case .tool: .searching
        case .listening: .listening
        case .speaking: .sending
        case .idle, .calm: .idle
        }
    }
}

/// The bot's character, or its picture in its round crop.
struct DuetFace: View {
    @Environment(\.themePalette) private var palette
    let bot: Bot
    let size: CGFloat
    var mood: DuetMood = .idle
    var animated = false

    private var pictured: Bool { bot.avatarUrl != nil && (bot.avatarCrop ?? .mascot) != .mascot }

    var body: some View {
        let look = bot.resolvedMascotLook.character
        let shape = !pictured && look == .shape, dog = !pictured && look == .shiba
        // under 48 points the dog's art is cut to its head and shoulders:
        // drawn larger and brought down, it stays whole wherever it stands
        let drawn = size * inset * (shape ? 0.8 : dog ? 1.12 : 1), art = dog ? max(drawn, 72) : drawn
        BotMascotView(bot: bot, size: art, state: mood.face, animated: animated, fillBox: shape)
            .scaleEffect(drawn / art)
            .frame(width: size, height: size)
            .offset(y: size * (dog ? -0.05 : shape ? -0.045 : 0))
            .background { if needsGround { Circle().fill(Color(hex: palette.isDark ? 0x8F8B80 : 0x8A867B)) } }
    }

    /// A picture is round already: it takes the whole round.
    private var inset: CGFloat { pictured ? (mood == .idle && size < 60 ? 1.1 : 1) : needsGround ? 0.74 : 0.94 }
    /// A near-black bot on Duet's near-black page, a white one on its paper:
    /// a quiet disc keeps the outline. No other bot gets one.
    private var needsGround: Bool { !pictured && (palette.isDark ? bot.color == "black" : bot.color == "white") }
}

/// The line around the bot: calm, a comet that travels, a ripple, points, bars.
struct DuetRing: View {
    @Environment(\.themePalette) private var palette
    var mood: DuetMood
    var phase: Double
    /// Its radius at rest; what moves stays within `reach` of it.
    var radius: CGFloat
    var reach: CGFloat

    var body: some View {
        let color = palette.textPrimary.color
        Canvas { context, size in
            let c = CGPoint(x: size.width / 2, y: size.height / 2)
            let line = max(1.5, radius * 0.032)
            func at(_ a: Double, _ r: CGFloat) -> CGPoint { CGPoint(x: c.x + r * CGFloat(cos(a)), y: c.y + r * CGFloat(sin(a))) }
            func closed(_ r: (Double) -> CGFloat) -> Path {
                var path = Path()
                for i in 0..<240 {
                    let a = Double(i) / 240 * 2 * .pi
                    if i == 0 { path.move(to: at(a, r(a))) } else { path.addLine(to: at(a, r(a))) }
                }
                path.closeSubpath()
                return path
            }
            let turn = phase * 2 * .pi
            switch mood {
            case .idle: break
            case .calm:
                context.stroke(closed { radius + reach * 0.18 * CGFloat(sin(3 * $0 + turn)) }, with: .color(color.opacity(0.75)), lineWidth: line)
            case .thinking:
                context.stroke(closed { _ in radius }, with: .color(color.opacity(0.2)), lineWidth: line)
                // its head leads, its tail thins out behind it
                let n = 46
                for i in 0..<n {
                    let k = Double(i) / Double(n - 1)
                    let w = line * (0.5 + CGFloat(k))
                    let p = at(turn - .pi / 2 - (1 - k) * 1.9, radius)
                    context.fill(Path(ellipseIn: CGRect(x: p.x - w / 2, y: p.y - w / 2, width: w, height: w)), with: .color(color.opacity(0.12 + 0.88 * k * k)))
                }
            case .tool:
                context.stroke(closed { radius + reach * 0.62 * CGFloat(sin(10 * $0 + turn)) }, with: .color(color), style: StrokeStyle(lineWidth: line, lineJoin: .round))
            case .listening, .speaking:
                let n = 36
                for i in 0..<n {
                    let a = Double(i) / Double(n) * 2 * .pi
                    let w = line * 1.15
                    var h = w * (1 + 0.5 * CGFloat(abs(sin(turn / 2 + Double(i) * 1.7))))
                    if mood == .speaking {
                        let v = 0.5 + 0.27 * sin(3 * a + turn) + 0.23 * sin(7 * a - 2 * turn)
                        h = max(w, 2 * reach * CGFloat(min(1, max(0, v))))
                    }
                    var bar = context
                    let p = at(a, radius)
                    bar.translateBy(x: p.x, y: p.y)
                    bar.rotate(by: .radians(a + .pi / 2))
                    bar.fill(Path(roundedRect: CGRect(x: -w / 2, y: -h / 2, width: w, height: h), cornerRadius: w / 2), with: .color(color))
                }
            }
        }
        .frame(width: 2 * (radius + reach) + 4, height: 2 * (radius + reach) + 4)
        .accessibilityHidden(true)
    }
}

/// A phase from 0 to 1 every 2.4 seconds; still under Reduce Motion.
struct DuetLive<Content: View>: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ViewBuilder let content: (Double) -> Content

    var body: some View {
        if reduceMotion { content(0.3) } else {
            TimelineView(.animation(minimumInterval: 1 / 30)) { time in
                content((time.date.timeIntervalSinceReferenceDate / 2.4).truncatingRemainder(dividingBy: 1))
            }
        }
    }
}

/// The bot in the header's round: all of the round at rest, a step smaller
/// once its line runs.
struct DuetHead: View {
    let bot: Bot?
    var mood: DuetMood = .idle
    /// Its place is kept while the bot is on its way there.
    var empty = false

    static let restingFace: CGFloat = 50
    static func faceSize(live: Bool) -> CGFloat { live ? 42 : restingFace }
    private var live: Bool { mood != .idle }

    var body: some View {
        ZStack {
            if let bot, !empty {
                DuetFace(bot: bot, size: Self.faceSize(live: live), mood: mood, animated: true)
                    .duetProbe("bot face", kind: .inner)
                if live {
                    DuetLive { DuetRing(mood: mood, phase: $0, radius: 26.4, reach: 3.2) }
                        .duetProbe("bot line", kind: .inner)
                        .transition(.opacity)
                }
            }
        }
        .frame(width: Duet.round, height: Duet.round)
        .duetGlass(Circle())
        .animation(.spring(response: 0.4, dampingFraction: 0.8), value: live)
    }
}

/// The place of the Primary Bot when there is none.
struct DuetNobody: View {
    @Environment(\.themePalette) private var palette
    var size: CGFloat

    var body: some View {
        ZStack {
            Circle().strokeBorder(palette.textSecondary.color, style: StrokeStyle(lineWidth: max(1.3, size * 0.014), lineCap: .round, dash: [size * 0.045, size * 0.065]))
            Image(systemName: "plus").font(.system(size: size * 0.3, weight: .light)).foregroundStyle(palette.textSecondary.color)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
