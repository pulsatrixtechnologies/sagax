// A call in Duet (#9616): the bot leaves the header for the middle of the
// screen, its line around it while it listens and speaks. The message bar
// stays, with the microphone and the way out beside it. The call itself is
// the app's own (`CallController`); this file only draws it.
import Combine
import CompanionCore
import SwiftUI

/// Where the call page stands, for what is drawn around it. The header, the
/// message bar and the places keep their call state from the call's first
/// moment until the bot leaves the middle of the screen; they come back while
/// it travels up, and the header's round stays empty until it lands. Read from
/// the call itself, so no drawing of the conversation ever shows a state in
/// between (the places over a message bar still in its call state).
@MainActor
final class DuetCallScene: ObservableObject {
    static let shared = DuetCallScene()

    /// The conversation whose call page is drawn.
    @Published private(set) var chatId: String?
    /// The call is over and the bot is on its way back to the header.
    @Published private(set) var leaving = false
    private var watch: AnyCancellable?

    private init() {
        watch = CallController.shared.$target.sink { [weak self] target in
            MainActor.assumeIsolated { self?.called(target) }
        }
    }

    private func called(_ target: Chat?) {
        guard Theme.isDuet else { return }
        guard let target else {
            // The page takes the conversation back itself (`DuetCallStage`).
            // Should none be on screen to do it, nothing stays in a call state.
            guard let id = chatId else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in self?.landed(id) }
            return
        }
        if chatId != target.id { chatId = target.id }
        if leaving { leaving = false }
    }

    /// The bot leaves the middle of the screen.
    func leave(_ id: String) {
        if chatId == id, !leaving { leaving = true }
    }

    /// The bot is back in the header, or no page was there to bring it back.
    func landed(_ id: String) {
        guard chatId == id, CallController.shared.target?.id != id else { return }
        chatId = nil
        if leaving { leaving = false }
    }

    /// The page holds this conversation: on a call, or on its way out of one.
    func stages(_ id: String) -> Bool { chatId == id }
}

/// The page of a call, drawn whole from one progress: 0 the bot in the
/// header, 1 the bot in the middle.
struct DuetCallPage: ViewModifier, Animatable {
    @Environment(\.themePalette) private var palette
    var progress: CGFloat
    let bot: Bot
    let mood: DuetMood
    let headerBusy: Bool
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

    /// The middle of the header's round on this screen, where the bot leaves
    /// from and comes back to (`DuetHeader`).
    private static var headerY: CGFloat { IslandGeometry.topInset + Duet.headerTop + Duet.round / 2 + 2 }

    /// It waits for the words to leave, then goes down through an empty
    /// screen; its line opens around it on the way.
    private func face(_ screen: CGRect) -> some View {
        let way = duetSpan(progress, 0.2, 1)
        let heard = Double(duetSpan(progress, 0.7, 1))
        let radius = 27 + 72 * way, reach = 3 + 13 * way
        return ZStack {
            DuetFace(bot: bot, size: duetMix(DuetHead.faceSize(live: headerBusy), 144, way), mood: mood, animated: true)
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
        .position(x: screen.width / 2, y: Self.headerY + (screen.height * 0.45 - Self.headerY) * way)
        .frame(width: screen.width, height: screen.height, alignment: .topLeading)
    }
}

/// The rounds beside the message bar while a call runs, in the person's order
/// (Customize, `UILayout.duetCallButtons`).
struct DuetCallControls: View {
    @Environment(\.themePalette) private var palette
    @ObservedObject var call: CallController
    @ObservedObject private var prefs = SidebarPrefsModel.shared

    var body: some View {
        HStack(spacing: 8) {
            ForEach(prefs.uiLayout.duetCallButtons, id: \.self) { id in
                if id == "callEnd" { hangUp } else { microphone }
            }
        }
    }

    @ViewBuilder private var microphone: some View {
        let muted = call.state.muted
        if call.callSettings.input == .push {
            round("hand.raised", lit: call.state.phase == .hearing)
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
    }

    private var hangUp: some View {
        Button {
            Haptics.impact(.medium)
            call.end()
        } label: { round("xmark", lit: false) }
            .buttonStyle(DuetPress())
            .accessibilityLabel(Text("Hang up"))
            .accessibilityIdentifier("call-end")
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
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    let name: String
    let status: String
    /// The conversation, and its approvals this page covers: a yes that needs
    /// the whole text read is refused by voice, so it is read and given here.
    let chat: Chat
    let approvals: [PendingApproval]
    @State private var reviewing = false
    @State private var shown: CallBarPanel?
    @State private var list: CallSettingsPanel.List?

    var body: some View {
        VStack(spacing: 0) {
            if prefs.uiLayout.shows("callMenu") {
                HStack {
                    Spacer()
                    Menu {
                        if call.callSettings.input == .push && prefs.uiLayout.duetCallButtons.contains("callMute") {
                            Button(call.state.muted ? "Unmute" : "Mute", systemImage: call.state.muted ? "mic" : "mic.slash") {
                                call.setMuted(!call.state.muted)
                            }
                        }
                        Button("Voice chat settings", systemImage: "gearshape") { shown = .settings }
                        Button("View transcript", systemImage: "text.bubble") { shown = .transcript }
                        let held = call.state.phase == .held
                        Button(held ? "Resume the call" : "Put the call on hold", systemImage: held ? "play" : "pause") { held ? call.resume() : call.hold() }
                        // the way out, also for a person who hid its round
                        Button(role: .destructive) { call.end() } label: { Label("Hang up", systemImage: "phone.down") }
                    } label: {
                        HStack(spacing: 8) {
                            Text(verbatim: status).font(palette.duetFont(14, .medium))
                            Image(systemName: "ellipsis").font(.system(size: 17))
                        }
                        .foregroundStyle(palette.textPrimary.color)
                        .padding(.horizontal, 16)
                        .frame(minHeight: Duet.menuButton)
                        .contentShape(Capsule())
                        .duetGlass(Capsule())
                    }
                    .accessibilityLabel(Text("Voice chat settings"))
                    .accessibilityIdentifier("call-settings")
                }
                .padding(.horizontal, Duet.edge)
                .padding(.top, Duet.headerTop + (Duet.round - Duet.menuButton) / 2)
            }
            Spacer()
            if !approvals.isEmpty {
                DuetButton(title: Text("Review pending approval"), filled: true, wide: false) { reviewing = true }
                    .accessibilityIdentifier("duet-call-approval")
                    .padding(.horizontal, 40).padding(.bottom, 18)
            }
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
        // answered, here or by voice: back to the call
        .onValueChange(of: approvals.isEmpty) { none in if none { reviewing = false } }
        .themedSheet(isPresented: $reviewing) {
            ScrollView {
                ApprovalDock(chat: chat, approvals: approvals, inline: true).padding(16)
            }
            .background(palette.bg.color.ignoresSafeArea())
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
        .themedSheet(item: $shown) { which in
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
    /// What is drawn around the page reads this: true from the call's first
    /// moment until the bot leaves the middle of the screen, so the header,
    /// the message bar and the places come back while it travels up.
    var showsDuetCall: Bool {
        guard Theme.isDuet, desktopChat == nil, case .bot = current else { return false }
        if callPillShown { return true }
        return duetCallScene.stages(current.id) && !duetCallScene.leaving
    }

    /// The bot is in the call's page or on its way back: the header keeps
    /// its round empty for it.
    var duetBotAway: Bool { duetHome != nil && duetCallScene.stages(current.id) }

    @ViewBuilder
    var duetCall: some View {
        if case let .bot(bot) = current {
            DuetCallStage(chat: current, bot: bot, call: call, approvals: duetCallApprovals) { jumpToEnd += 1 }
        }
    }
}

/// The call on its way in and out: drawn from before the bot leaves the
/// header until it is back there.
struct DuetCallStage: View {
    let chat: Chat
    let bot: Bot
    @ObservedObject var call: CallController
    /// The approvals of the conversation the page covers.
    let approvals: [PendingApproval]
    /// The call is over and the conversation is back.
    let ended: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var drawn = false
    /// The way in, and the page at rest: 0 the bot in the header, 1 in the middle.
    @State private var progress: CGFloat = 0
    /// When the bot left the middle of the screen for the header; nil unless
    /// it is on its way back.
    @State private var leftAt: Date?

    var body: some View {
        // Read from the call here, not handed down: the page answers a
        // hang-up in its own drawing, whatever the conversation around it is
        // busy with at that moment.
        let live = call.isOnCall(chat)
        let status = CallController.phaseLabel(call.state)
        ZStack {
            if drawn {
                if let leftAt {
                    // The way out is read from the clock, one step for each
                    // frame: the end of a call is the conversation's busiest
                    // moment (the call's rows arrive, the bot starts its turn),
                    // and every frame that is drawn then shows where the bot is.
                    TimelineView(.animation) { time in
                        page(CGFloat(DuetRules.callReturn(elapsed: time.date.timeIntervalSince(leftAt), still: reduceMotion)), status: status)
                    }
                } else {
                    page(progress, status: status)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .allowsHitTesting(live)
        .onAppear { move(live) }
        .onValueChange(of: live) { on in move(on) }
    }

    private func page(_ progress: CGFloat, status: String) -> some View {
        ZStack {
            Color.clear.modifier(DuetCallPage(
                progress: progress, bot: bot, mood: DuetMood.of(call: call.state, busy: false, tool: false), headerBusy: chat.busy, status: status,
                interrupt: call.state.botAudible ? { call.interrupt() } : nil))
            DuetCallNotes(call: call, name: bot.name, status: status, chat: chat, approvals: approvals)
                .opacity(Double(duetSpan(progress, 0.6, 1)))
        }
    }

    private var motion: Animation {
        reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.55, dampingFraction: 0.84)
    }

    private func move(_ on: Bool) {
        let scene = DuetCallScene.shared
        if on {
            // a call that starts while the last one leaves: from the header again
            if leftAt != nil {
                leftAt = nil
                progress = 0
            }
            guard !drawn || progress == 0 else { return }
            drawn = true
            // the call's first moments are busy: the bot leaves once the screen keeps pace
            DuetCalm.wait {
                guard drawn, leftAt == nil, call.isOnCall(chat) else { return }
                withAnimation(motion) { progress = 1 }
            }
        } else if drawn, leftAt == nil {
            let started = Date()
            leftAt = started
            // what stands around the page comes back in the same passage
            withAnimation(motion) { scene.leave(chat.id) }
            DispatchQueue.main.asyncAfter(deadline: .now() + DuetRules.callReturnDuration(still: reduceMotion)) {
                guard leftAt == started else { return }
                drawn = false
                leftAt = nil
                progress = 0
                scene.landed(chat.id)
                ended()
            }
        } else if !drawn {
            // no page here: nothing keeps this conversation in a call state
            scene.landed(chat.id)
        }
    }
}
