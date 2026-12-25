// A call in Duet (#9616): the bot leaves the header for the middle of the
// screen, its line around it while it listens and speaks. The message bar
// stays, with the microphone and the way out beside it. The call itself is
// the app's own (`CallController`); this file only draws it.
import CompanionCore
import SwiftUI

/// The page of a call, drawn whole from one progress: 0 the bot in the
/// header, 1 the bot in the middle.
struct DuetCallPage: ViewModifier, Animatable {
    @Environment(\.themePalette) private var palette
    var progress: CGFloat
    let bot: Bot
    let mood: DuetMood
    let status: String
    let interrupt: (() -> Void)?

    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func body(content: Content) -> some View {
        content.overlay {
            GeometryReader { geometry in
                let frame = geometry.frame(in: .global)
                let screen = UIScreen.main.bounds
                ZStack(alignment: .topLeading) {
                    ground
                        .frame(width: screen.width, height: screen.height)
                        .offset(x: -frame.minX, y: -frame.minY)
                    face(screen)
                        .offset(x: -frame.minX, y: -frame.minY)
                }
            }
        }
    }

    private var ground: some View {
        ZStack {
            palette.bg.color
            LinearGradient(
                colors: palette.isDark ? [Color(hex: 0x2B2623), Color(hex: 0x2A2421), Color(hex: 0x0B0A0A)] : [Color(hex: 0xF3E6DD), Color(hex: 0xF7EFE8), palette.bg.color],
                startPoint: .top, endPoint: .bottom)
        }
        .opacity(Double(duetSpan(progress, 0, 0.7)))
        .contentShape(Rectangle())
        .accessibilityHidden(true)
    }

    /// It waits for the words to leave, then goes down through an empty
    /// screen; its line opens around it on the way.
    private func face(_ screen: CGRect) -> some View {
        let way = duetSpan(progress, 0.2, 1)
        let heard = Double(duetSpan(progress, 0.7, 1))
        let radius = 27 + 72 * way, reach = 3 + 13 * way
        return ZStack {
            DuetFace(bot: bot, size: 50 + 94 * way, mood: mood, animated: true)
            DuetLive { phase in DuetRing(mood: mood == .idle ? .listening : mood, phase: phase, radius: radius, reach: reach) }
                .opacity(heard)
        }
        .frame(width: 240, height: 240)
        .contentShape(Circle())
        .onTapGesture { interrupt?() }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(interrupt == nil ? Text(verbatim: bot.name) : Text("Interrupt"))
        .accessibilityValue(Text(verbatim: status))
        .accessibilityAddTraits([.updatesFrequently, .isButton])
        .accessibilityIdentifier("call-avatar")
        .position(x: screen.width / 2, y: 98 + (screen.height * 0.45 - 98) * way)
        .frame(width: screen.width, height: screen.height, alignment: .topLeading)
    }
}

/// The two rounds beside the message bar while a call runs.
struct DuetCallControls: View {
    @Environment(\.themePalette) private var palette
    @ObservedObject var call: CallController

    var body: some View {
        let muted = call.state.muted, push = call.callSettings.input == .push
        let hearing = call.state.phase == .hearing
        HStack(spacing: 8) {
            if push {
                round("hand.raised", lit: hearing)
                    .gesture(
                        DragGesture(minimumDistance: 0)
                            .onChanged { _ in if call.state.phase != .hearing { call.pushToTalk(true) } }
                            .onEnded { _ in call.pushToTalk(false) }
                    )
                    .accessibilityElement()
                    .accessibilityAddTraits(.isButton)
                    .accessibilityLabel(Text("Hold to talk"))
                    .accessibilityIdentifier("call-ptt")
            } else {
                Button {
                    Haptics.selection()
                    call.setMuted(!muted)
                } label: { round(muted ? "mic.slash" : "mic", lit: muted) }
                    .buttonStyle(DuetPress())
                    .accessibilityLabel(muted ? Text("Unmute") : Text("Mute"))
                    .accessibilityAddTraits(muted ? .isSelected : [])
                    .accessibilityIdentifier("call-mute")
            }
            Button {
                Haptics.impact(.medium)
                call.end()
            } label: { round("xmark", lit: false) }
                .buttonStyle(DuetPress())
                .accessibilityLabel(Text("Hang up"))
                .accessibilityIdentifier("call-end")
        }
    }

    /// `lit`: what the person must notice, the microphone closed or theirs.
    private func round(_ symbol: String, lit: Bool) -> some View {
        Image(systemName: symbol).font(.system(size: 18))
            .foregroundStyle((lit ? palette.primaryInk : palette.textPrimary).color)
            .frame(width: DuetBarMetrics.field, height: DuetBarMetrics.field)
            .background { if lit { Circle().fill(palette.primaryFill.color) } }
            .contentShape(Circle())
            .duetGlass(Circle())
    }
}

/// What the call has to say (a lost line, a settings notice), under the bot,
/// and its settings and words, one touch away.
struct DuetCallNotes: View {
    @Environment(\.themePalette) private var palette
    @ObservedObject var call: CallController
    let name: String
    let status: String
    @State private var shown: CallBarPanel?
    @State private var list: CallSettingsPanel.List?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Spacer()
                Menu {
                    Button("Voice chat settings", systemImage: "gearshape") { shown = .settings }
                    Button("View transcript", systemImage: "text.bubble") { shown = .transcript }
                    let held = call.state.phase == .held
                    Button(held ? "Resume the call" : "Put the call on hold", systemImage: held ? "play" : "pause") { held ? call.resume() : call.hold() }
                } label: {
                    Image(systemName: "ellipsis").font(.system(size: 17)).foregroundStyle(palette.textPrimary.color)
                        .frame(width: Duet.menuButton, height: Duet.menuButton).contentShape(Circle()).duetGlass(Circle())
                }
                .accessibilityLabel(Text("Voice chat settings"))
                .accessibilityIdentifier("call-settings")
            }
            .padding(.horizontal, Duet.edge)
            .padding(.top, Duet.headerTop + (Duet.round - Duet.menuButton) / 2)
            Spacer()
            if let note = call.note {
                VStack(spacing: 10) {
                    Text(verbatim: note).font(palette.duetFont(14.5)).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("call-note")
                    DuetButton(title: Text("Try again"), wide: false) { call.retry() }
                }
                .foregroundStyle(palette.textPrimary.color)
                .padding(.horizontal, 40).padding(.bottom, 26)
            } else if let notice = call.notice {
                Text(verbatim: notice).font(palette.duetFont(13.5)).multilineTextAlignment(.center).foregroundStyle(palette.textSecondary.color)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 40).padding(.bottom, 26)
                    .onTapGesture { call.dismissNotice() }
                    .accessibilityIdentifier("call-notice")
            }
        }
        .onAppear { call.loadVoices() }
        .sheet(item: $shown) { which in
            ScrollView {
                Group {
                    switch which {
                    case .settings: CallSettingsPanel(call: call, open: $list)
                    case .transcript:
                        CallTranscriptPanel(name: name, room: false, call: call, status: status, line: call.state.phase == .speaking ? call.caption : call.heard)
                    }
                }
                .padding(16)
            }
            .background(palette.bg.color.ignoresSafeArea())
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
    }
}

extension CallBarPanel: Identifiable {
    var id: String { rawValue }
}

extension ChatView {
    /// A call with a bot, in Duet: a page. A room keeps the app's call bar.
    var showsDuetCall: Bool {
        guard Theme.isDuet, desktopChat == nil, case .bot = current else { return false }
        return callPillShown
    }

    @ViewBuilder
    var duetCall: some View {
        if case let .bot(bot) = current {
            DuetCallStage(active: showsDuetCall, bot: bot, call: call) { jumpToEnd += 1 }
        }
    }
}

/// The call on its way in and out: drawn from before the bot leaves the
/// header until it is back there.
struct DuetCallStage: View {
    let active: Bool
    let bot: Bot
    @ObservedObject var call: CallController
    /// The call is over and the conversation is back.
    let ended: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var drawn = false
    @State private var progress: CGFloat = 0

    var body: some View {
        let status = CallController.phaseLabel(call.state)
        ZStack {
            if drawn {
                Color.clear.modifier(DuetCallPage(
                    progress: progress, bot: bot, mood: DuetMood.of(call: call.state, busy: false, tool: false), status: status,
                    interrupt: call.state.botAudible ? { call.interrupt() } : nil))
                DuetCallNotes(call: call, name: bot.name, status: status)
                    .opacity(Double(duetSpan(progress, 0.6, 1)))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .allowsHitTesting(active)
        .onValueChange(of: active, initial: true) { on in move(on) }
    }

    private var motion: Animation {
        reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.55, dampingFraction: 0.84)
    }

    private func move(_ on: Bool) {
        if on {
            drawn = true
            // the call's first moments are busy: the bot leaves once the screen keeps pace
            DuetCalm.wait { withAnimation(motion) { progress = 1 } }
        } else if drawn {
            withAnimation(motion) { progress = 0 }
            DispatchQueue.main.asyncAfter(deadline: .now() + (reduceMotion ? 0.25 : 0.6)) {
                guard progress == 0 else { return }
                drawn = false
                ended()
            }
        }
    }
}
