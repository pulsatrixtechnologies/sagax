// The chat screen's chrome (reference 02): the name capsule, the fade under
// the top bar, the white voice / send capsule, and the one place that decides
// what the capsule opens.
//
// Values come from docs/superpowers/specs/assets/ios-visual-parity/
// measure-chat-profile.md §1 and live in `Theme.Chat`.
import SwiftUI
import CompanionCore

// MARK: - Profile hook

/// What the name capsule (and every other door into the bot) opens: the
/// bot panel, full screen, on the door's tab (`BotPanelDoor`), as the
/// desktop's header opens its panel.
enum ChatProfileRoute {
    @ViewBuilder
    static func destination(for bot: Bot, tab: DesktopPanelTab, section: DesktopPanelSection? = nil) -> some View {
        PhoneBotPanel(bot: bot, tab: tab, section: section)
    }
}

// MARK: - Name capsule

/// The centred 44 pt glass capsule: 12 pt in, a 24 pt mascot, 10 pt, the name
/// in 14 medium, 14 pt out (83 pt wide for "Ara").
/// The mascot carries the bot's live state (working, needs you).
struct ChatNameCapsule: View {
    @Environment(\.themePalette) var themePalette
    let chat: Chat
    var state: MausState = .idle
    let open: () -> Void
    @EnvironmentObject private var session: Session
    @ObservedObject private var people = PeopleDirectory.shared

    var body: some View {
        Button {
            Haptics.selection()
            open()
        } label: {
            HStack(spacing: 10) {
                ChatAvatarView(
                    chat: chat,
                    size: Theme.Chat.capsuleMascot,
                    state: state,
                    animated: state.showsActivity,
                    background: Theme.glassFill
                )
                // a green dot on the mascot while the bot works (the
                // reference design's header pill)
                .overlay(alignment: .bottomTrailing) {
                    if chat.isBot, state.showsActivity {
                        Circle()
                            .fill(Theme.success)
                            .frame(width: 10, height: 10)
                            .overlay(Circle().strokeBorder(Theme.glassFill, lineWidth: 2))
                            .offset(x: 2, y: 2)
                            .transition(.opacity)
                            .accessibilityHidden(true)
                    }
                }
                Text(verbatim: Theme.isGrok ? GrokLook.title(chat, name: people.name(chat, session: session)) : people.name(chat, session: session))
                    .font(Theme.Font.bodyMedium)
                    .foregroundStyle(Theme.textPrimary)
                    .lineLimit(1)
                // the title's lock: this thread is confidential
                if ConfidentialBanner.shows(for: chat) {
                    ConfidentialMark(showsLabel: false)
                }
            }
            .padding(.leading, 12)
            .padding(.trailing, 14)
            .frame(height: Theme.Metric.glassLarge)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .themeGlass(Capsule())
        .chatGlassRim(Capsule())
    }
}

// MARK: - Top edge

/// Content scrolled under the top bar is gone before it reaches the status
/// bar, the back button, the name or the menu, then fades back in just under
/// them (the desktop's rule, ChatEdgeFade.tsx). `below` adds what is pinned
/// under the bar.
struct ChatTopEdgeFade: View {
    /// The controls end 50 pt under the safe area's top; the first row of a
    /// conversation read back to its start rests at 68.
    static let solid: CGFloat = 50
    static let tail: CGFloat = 18
    var below: CGFloat = 0

    var body: some View {
        ScrollEdgeGround(solid: Self.solid + below, tail: Self.tail)
    }
}

/// The end of the visible transcript, above the message bar: content fades
/// out instead of being cut on a line. While the reader is away from the end
/// the fade is deeper, and the jump button rests on it at the right, so it
/// never sits on words.
struct ChatBottomEdge: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let showsJump: Bool
    let jump: () -> Void

    var body: some View {
        ScrollEdgeGround(edge: .bottom, solid: showsJump ? 34 : 0, tail: showsJump ? 34 : 14)
            .overlay(alignment: .bottomTrailing) {
                if showsJump {
                    JumpToLatestButton(action: jump)
                        .padding(.trailing, Theme.Chat.composerMargin)
                }
            }
            .animation(Motion.animation(.snappy(duration: 0.2), reduce: reduceMotion), value: showsJump)
    }
}

// MARK: - Voice / send

/// Five rounded bars: 2 pt wide on a 3.33 pt pitch, 6 / 14.7 / 8.7 / 14.7 / 6
/// pt tall, centred. Drawn rather than taken from SF Symbols so it matches.
struct VoiceWaveformGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        let heights: [CGFloat] = [6, 14.7, 8.7, 14.7, 6]
        let width: CGFloat = 2
        let pitch: CGFloat = 3.33
        let total = pitch * CGFloat(heights.count - 1) + width
        var path = Path()
        for (index, height) in heights.enumerated() {
            let x = rect.midX - total / 2 + CGFloat(index) * pitch
            let bar = CGRect(x: x, y: rect.midY - height / 2, width: width, height: height)
            path.addRoundedRect(in: bar, cornerSize: CGSize(width: width / 2, height: width / 2))
        }
        return path
    }
}

/// The white 36x28 capsule at the end of the field: the waveform starts voice
/// mode; once there is something to send it becomes the send arrow.
struct ComposerVoiceSendButton: View {
    @Environment(\.themePalette) var themePalette
    let canSend: Bool
    let busy: Bool
    /// This chat is on a call: the capsule hangs up (the desktop's red
    /// call button).
    var onCall = false
    /// The bot cannot answer now (SendState.swift): send and voice mode
    /// wait, hanging up a call still works.
    var blocked = false
    /// Duet: the turn's Stop, while nothing is typed; nil everywhere else.
    var stop: (() -> Void)?
    /// Reference layout: the round wears the bot's colour, as the person's bubble does.
    var botColor: String?
    let send: () -> Void
    let voice: () -> Void
    private var botFill: Color { BubbleColors.user(botColor: botColor)?.fill.color ?? Theme.primaryFill }
    private var botInk: Color { BubbleColors.user(botColor: botColor)?.ink.color ?? Theme.primaryInk }
    private var duet: Bool { themePalette.id.isDuet }
    private var grok: Bool { themePalette.id.isGrok }

    /// A block holds a send and a call that starts, never what ends something:
    /// hanging up, or the turn's Stop.
    private var held: Bool { blocked && (canSend || !(onCall || stop != nil)) }

    var body: some View {
        Button {
            Haptics.selection()
            canSend ? send() : (stop ?? voice)()
        } label: {
            ZStack {
                if onCall && !canSend {
                    Image(systemName: "phone.down.fill")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Color.white)
                        .transition(.scale.combined(with: .opacity))
                } else if canSend {
                    Image(systemName: "arrow.up")
                        .font(.system(size: duet ? 17 : 15, weight: duet ? .medium : .bold))
                        .transition(.scale.combined(with: .opacity))
                } else if stop != nil {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 13, weight: .medium))
                        .transition(.scale.combined(with: .opacity))
                } else if duet {
                    Image(systemName: "waveform")
                        .font(.system(size: 17, weight: .medium))
                        .transition(.scale.combined(with: .opacity))
                } else if grok {
                    Image(systemName: "phone.fill")
                        .font(.system(size: 17, weight: .medium))
                        .transition(.scale.combined(with: .opacity))
                } else {
                    VoiceWaveformGlyph()
                        .transition(.scale.combined(with: .opacity))
                }
            }
            .foregroundStyle(grok ? botInk : Theme.primaryInk)
            .frame(width: duet ? 37 : grok ? GrokLook.round : Theme.Chat.voiceCapsule.width, height: duet ? 37 : grok ? GrokLook.round : Theme.Chat.voiceCapsule.height)
            .background(onCall && !canSend ? AnyShapeStyle(Color(red: 0.89, green: 0.27, blue: 0.27)) : grok ? AnyShapeStyle(botFill) : Theme.primaryFillStyle, in: Capsule())
            .opacity(busy || held ? 0.45 : 1)
            .padding(duet ? 3.5 : 0)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(busy || held)
        .animation(.snappy(duration: 0.2), value: canSend)
        .animation(.snappy(duration: 0.2), value: onCall)
        .accessibilityLabel(canSend ? Text(String(localized: "Send")) : onCall ? Text(String(localized: "End call")) : stop != nil ? Text("Stop this turn") : Text(String(localized: "Start voice mode")))
        .accessibilityIdentifier(canSend ? "composer-send" : onCall ? "composer-end-call" : stop != nil ? "composer-stop" : "composer-voice")
    }
}

// MARK: - Glyphs

/// The computer button's outline monitor, as measured: an 18 x 12.3 pt
/// screen with a 1.8 pt stroke, a 2 pt neck and a 10 pt base (ink 18 x 16.7).
struct ComputerGlyph: Shape {
    static let size = CGSize(width: 18, height: 16.7)

    func path(in rect: CGRect) -> Path {
        let sx = rect.width / Self.size.width
        let sy = rect.height / Self.size.height
        func r(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGRect {
            CGRect(x: rect.minX + x * sx, y: rect.minY + y * sy, width: w * sx, height: h * sy)
        }
        var path = Path()
        let screen = Path(roundedRect: r(0.9, 0.9, 16.2, 10.5), cornerRadius: 1.4 * sx, style: .continuous)
        path.addPath(screen.strokedPath(StrokeStyle(lineWidth: 1.8 * sx)))
        path.addRect(r(8, 12.2, 2, 2.8))
        path.addRoundedRect(in: r(4, 14.95, 10, 1.75), cornerSize: CGSize(width: 0.87 * sx, height: 0.87 * sy))
        return path
    }
}

/// The composer's mic, as measured (ink 11.7 x 16.3): a filled capsule, a
/// 1.2 pt cradle and a short stem, no base.
struct MicGlyph: Shape {
    static let size = CGSize(width: 11.7, height: 16.3)

    func path(in rect: CGRect) -> Path {
        let sx = rect.width / Self.size.width
        let sy = rect.height / Self.size.height
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * sx, y: rect.minY + y * sy) }
        var path = Path()
        path.addRoundedRect(
            in: CGRect(origin: p(3.05, 0), size: CGSize(width: 5.7 * sx, height: 10.2 * sy)),
            cornerSize: CGSize(width: 2.85 * sx, height: 2.85 * sx)
        )
        var cradle = Path()
        cradle.move(to: p(0.65, 5.3))
        cradle.addLine(to: p(0.65, 7.6))
        cradle.addArc(center: p(5.9, 7.6), radius: 5.25 * sx, startAngle: .degrees(180), endAngle: .degrees(0), clockwise: true)
        cradle.addLine(to: p(11.15, 5.3))
        cradle.move(to: p(5.9, 13.3))
        cradle.addLine(to: p(5.9, 15.8))
        path.addPath(cradle.strokedPath(StrokeStyle(lineWidth: 1.15 * sx, lineCap: .round)))
        return path
    }
}

// MARK: - Rim

extension View {
    /// The reference's glass rim peaks around #777 and fades within 1 pt;
    /// the system Liquid Glass rim reads brighter over the dark chat. A 1 pt
    /// inner veil of the glass fill brings it back to the measured values.
    func chatGlassRim<S: InsettableShape>(_ shape: S, visible: Bool = true) -> some View {
        overlay(
            // on the reference layout's near-white page the glass needs an edge all around
            shape.strokeBorder(Theme.isGrok && !Theme.palette.isDark ? Theme.hairline.opacity(0.7) : Theme.glassFill.opacity(0.35), lineWidth: 1)
                .opacity(visible ? 1 : 0)
                .allowsHitTesting(false)
        )
    }
}
