import CompanionCore
import SwiftUI
import WatchKit

struct WatchChat: View {
    let bot: Bot
    /// Past conversation to open (#5651); nil opens the bot's live home.
    var threadId: String? = nil
    @ObservedObject var session: WatchSession
    var presence: WatchBotRow?
    var waitingCount = 0
    var flight = WatchFlight(elapsed: WatchRise.duration, returning: false)
    var dotAction: DotAction? = nil
    var dotOrder = UILayout.Zone.dotWatch.items
    @State private var readingDot = false
    @State private var beganDictation = false
    var navigate: ((WatchMore) -> Void)?
    @State private var more = false
    @State private var pending: WatchMore?
    @Environment(\.watchDimmed) private var dim
    @Environment(\.scenePhase) private var phase
    private struct Line: Identifiable {
        let message: Message
        let threadId: String
        var id: String { message.id }
    }

    private struct Draft {
        let text: String
        let threadId: String
        let sendId = UUID().uuidString
        /// Said or written by the person, not a suggested reply (`SendOptions.typed`).
        var typed = false
    }

    private struct Subscription: Equatable {
        let connection: Connection
        let threads: [String]
    }

    @State private var messages: [Line] = []
    @State private var history: [String: [Line]] = [:]
    @State private var refreshId = UUID()
    @State private var loaded = false
    @State private var readFailed = false
    @State private var sending = false
    @State private var unsent: Draft?
    @State private var showTextInput = false
    @StateObject private var talk = WatchTalkModel()
    @ObservedObject private var meeting = WatchMeeting.shared
    @ObservedObject private var call = WatchCallModel.shared

    /// Thread replies and loads use: the opened past one, else live home.
    private var activeThreadId: String { threadId ?? Self.home(of: bot) }
    /// Live home folds earlier segments into one chat; a past open stays alone.
    private var isLiveHome: Bool { threadId == nil || threadId == Self.home(of: bot) }

    private var subscription: Subscription? {
        guard phase == .active, let client = session.client else { return nil }
        let earlier = isLiveHome ? SingleStream.earlierSegments(bot.tasks, before: activeThreadId).map(\.threadId) : []
        return Subscription(connection: client.connection, threads: [activeThreadId] + earlier)
    }

    /// The bot's conversation on the watch, as on the phone's single stream.
    static func home(of bot: Bot) -> String { SingleStream.home(of: bot) ?? bot.mainThreadId ?? bot.threadId }
    private var palette: SkinPalette { WatchCardTokens.palette(for: bot) }

    private var suggestion: String? {
        guard let message = messages.last?.message, message.role == .bot, message.card == nil,
              talk.phase == .idle, unsent == nil, !readFailed else { return nil }
        return String(localized: "Thanks!")
    }

    private var conversation: some View {
        VStack(spacing: WatchCardTokens.compactSpace) {
            if presence != nil {
                VStack(spacing: 1) {
                    header
                    Text(verbatim: bot.name)
                        .font(.caption2.bold()).foregroundStyle(Color(palette.accentText))
                        .lineLimit(1).minimumScaleFactor(0.7)
                }
            }
            ZStack {
                transcript
                    .clipped()
                    .opacity(talk.phase.showsListeningDisk ? 0 : 1)
                    .accessibilityHidden(talk.phase.showsListeningDisk)
                    .allowsHitTesting(!talk.phase.showsListeningDisk)

                if talk.phase.showsListeningDisk {
                    ScrollView {
                        VStack(spacing: WatchCardTokens.compactSpace) {
                            WatchListeningDisk(accent: Color(palette.accent))
                            WatchTalkStatus(talk: talk)
                            if let words = talk.transcribedWords {
                                Text(verbatim: words)
                                    .font(WatchCardTokens.body)
                                    .multilineTextAlignment(.center)
                                    .frame(maxWidth: .infinity)
                            }
                        }
                        .padding(.horizontal, WatchCardTokens.smallSpace)
                    }
                }
            }

            if !talk.phase.showsListeningDisk, !talk.phase.showsTypingIndicator {
                WatchTalkStatus(talk: talk)
            }

            if presence == nil && (dotAction == nil || !call.isActive) {
                HStack(spacing: WatchCardTokens.smallSpace) {
                    Button("Reply") { compose() }
                        .buttonStyle(WatchCardControlStyle(fill: WatchCardTokens.surface))
                    microphone
                }
                .disabled(sending)
            }
            if presence != nil {
                HStack(spacing: 0) {
                    Button("Reply", systemImage: "keyboard") { compose() }.disabled(sending)
                    Spacer()
                    microphone.disabled(sending)
                    Spacer()
                    Button("More", systemImage: "ellipsis") { more = true }
                }
                .labelStyle(.iconOnly)
                .buttonStyle(WatchBarButton())
                .padding(.horizontal, 8)
                .offset(y: 60 * (1 - flight.travel))
            }
        }
    }

    private var dotIdentity: some View {
        Button { readingDot = false } label: {
            HStack(spacing: 4) {
                MascotCharacterView(bot: bot, size: 22)
                Text(verbatim: bot.name).font(.caption.bold()).lineLimit(1)
                Spacer(minLength: 0)
            }
        }.buttonStyle(.plain)
    }

    private var dotPrimary: WatchCardControlStyle {
        WatchCardControlStyle(fill: Color(palette.accent), ink: Color(palette.accentInk))
    }

    private var dotActions: some View {
        VStack(spacing: 8) {
            if let unsent {
                if dotOrder.contains("dotIdentity") { dotIdentity }
                ScrollView { Text(verbatim: unsent.text).frame(maxWidth: .infinity) }
                Text("Send failed").foregroundStyle(.red).font(.caption)
                Button("Retry", systemImage: "arrow.clockwise") { Task { await send(unsent) } }
                    .buttonStyle(dotPrimary)
            } else if sending {
                ProgressView()
            } else {
                let rows = DotAction.rows(dotOrder)
                ForEach(rows, id: \.self) { row in
                    if row == ["dotIdentity"] {
                        dotIdentity
                    } else if row == ["dotRead"] {
                        Button("Read thread", systemImage: "message") { readingDot = true }
                            .buttonStyle(WatchCardControlStyle(fill: WatchCardTokens.surface))
                    } else {
                        HStack {
                            ForEach(row, id: \.self) { item in
                                if item == "dotDictate" && !call.isActive {
                                    Button("Dictate", systemImage: "mic") { compose() }
                                        .buttonStyle(dotPrimary)
                                } else if item == "dotCall" && (call.offered || call.isActive) {
                                    Button("Call", systemImage: "phone") { navigate?(.call) }
                                        .labelStyle(.iconOnly)
                                        .buttonStyle(WatchCardControlStyle(fill: WatchCardTokens.surface))
                                        .frame(width: WatchCardTokens.controlTarget)
                                }
                            }
                        }
                    }
                    if row != rows.last { Spacer(minLength: 0) }
                }
            }
        }
        .font(.caption.bold())
        .task {
            #if DEBUG
            if WatchDemo.screen == "dot-failed", unsent == nil {
                unsent = Draft(text: String(localized: "I’ll take care of it."), threadId: activeThreadId, typed: true)
            }
            #endif
            if dotAction == .dictate && !beganDictation && !call.isActive {
                beganDictation = true
                compose()
            }
        }
    }

    var body: some View {
        Group {
            if dotAction != nil {
                VStack(spacing: 4) {
                    if readingDot {
                        if dotOrder.contains("dotIdentity") { dotIdentity }
                        conversation
                    } else { dotActions }
                }
            } else { conversation }
        }

        .ignoresSafeArea(.container, edges: presence == nil ? [] : .top)
        .sheet(isPresented: $more, onDismiss: {
            if let pending { navigate?(pending) }
            pending = nil
        }) {
            if let presence {
                WatchBotHubView(row: presence, waitingCount: waitingCount) {
                    pending = $0
                    more = false
                }
                .background(Color.black.opacity(0.94).ignoresSafeArea())
            }
        }
        #if DEBUG
        .task {
            guard presence != nil else { return }
            if WatchDemo.screen == "rise" {
                do { try await Task.sleep(for: .seconds(2.5)) } catch { return }
                more = true
                do { try await Task.sleep(for: .seconds(2)) } catch { return }
                more = false
                do { try await Task.sleep(for: .seconds(1.5)) } catch { return }
                navigate?(.changeBot)
            } else if ["dim-more", "hub"].contains(WatchDemo.screen ?? "") { more = true }
        }
        #endif
        .opacity(dim ? 0.45 : 1)
        .padding(.horizontal, WatchCardTokens.compactSpace)
        .background((presence == nil ? WatchCardTokens.canvas : Color.clear).ignoresSafeArea())
        .sheet(isPresented: $showTextInput) {
            List {
                TextFieldLink("Reply") { text in submitInput(text) }
            }
        }
        .navigationTitle(presence == nil && dotAction == nil ? bot.name : "")
        .tint(presence == nil ? Color(palette.accentText) : .white)
        .task(id: session.identity) {
            await talk.check(bot: bot, client: session.client)
            await call.check(bot: bot, client: session.client)
        }
        .onChange(of: session.phoneCallEndedAt) { _, _ in call.phoneEnded() }
        .onDisappear { talk.leaveChat() }
        .task(id: subscription) {
            guard let subscription, let client = session.client else { return }
            let updates = WatchChatUpdates(threads: Set(subscription.threads))
            await updates.follow(events: { try session.chatEvents(using: client) },
                                 recover: { await session.recover(after: $0, using: client) }) { changed in
                for id in changed { history[id] = nil }
                return await refresh()
            }
        }
    }

    private var microphone: some View {
        WatchTalkButton(talk: talk, accent: Color(palette.accent), accentInk: Color(palette.accentInk),
                        dictate: { compose() }, release: {
            let identity = session.identity
            talk.release(bot: bot, threadId: activeThreadId, client: session.client,
                         sameSession: { session.identity == identity }) { await refresh() }
        })
    }

    private var header: some View {
        ZStack {
            Color.clear
                .frame(width: 60, height: 60)
            HStack {
                Button("Change bot", systemImage: "chevron.left") { navigate?(.changeBot) }
                    .labelStyle(.iconOnly)
                    .buttonStyle(.plain)
                    .frame(width: 34, height: 34)
                    .background(.white.opacity(0.15), in: Circle())
                Spacer()
            }
            .padding(.leading, 10)
            .offset(y: -9)
        }
        .padding(.top, 9)
    }

    private var transcript: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: WatchCardTokens.compactSpace) {
                    ForEach(messages) { line in
                        let message = line.message
                        if message.card != nil {
                            WatchMessageCard(bot: bot, threadId: line.threadId, message: message, session: session) {
                                history[line.threadId] = nil
                                await refresh()
                            }
                            .id(message.id)
                        } else if let text = message.text {
                            bubble(text, fromUser: message.role == .user)
                                .id(message.id)
                        }
                    }
                    if readFailed {
                        Text("Couldn’t load this conversation.")
                        Button("Retry") { Task { await refresh() } }
                    } else if messages.isEmpty {
                        if loaded { Text("Start the conversation.") } else { ProgressView() }
                    }
                    if let unsent {
                        Text(verbatim: unsent.text).foregroundStyle(.secondary)
                        Button("Retry sending") { Task { await send(unsent) } }
                    }
                    if let suggestion {
                        Button {
                            Task { await send(Draft(text: suggestion, threadId: activeThreadId)) }
                        } label: {
                            Text(verbatim: suggestion)
                                .font(WatchCardTokens.caption)
                                .foregroundStyle(WatchCardTokens.receivedInk)
                                .padding(.horizontal, WatchCardTokens.space)
                                .padding(.vertical, WatchCardTokens.compactSpace)
                                .background(WatchCardTokens.received, in: Capsule())
                                .frame(minHeight: WatchCardTokens.controlTarget)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                        .disabled(sending)
                    }
                    if talk.phase.showsTypingIndicator {
                        WatchTypingIndicator(accent: Color(palette.accent))
                    }
                    Color.clear.frame(height: 0).id("latest")
                    if dotAction == nil && (presence == nil || meeting.isLive(botId: bot.id)) {
                        conversationLinks.padding(.top, WatchCardTokens.inset)
                    }
                }
                .padding(.bottom, WatchCardTokens.space)
            }
            .onChange(of: messages.last?.id) {
                // The bot's last words open at their first line: on the
                // smallest watch the suggestion under them took all the
                // room below the owl. When what follows fits, the scroll
                // view stops at the end as before.
                guard !messages.isEmpty else { return }
                let shown = messages.last { $0.message.card != nil || $0.message.text != nil }
                if let shown, shown.message.role == .bot {
                    reader.scrollTo(shown.id, anchor: .top)
                } else {
                    reader.scrollTo("latest", anchor: .bottom)
                }
            }
            .onChange(of: talk.phase.showsTypingIndicator) { _, showing in
                if showing { reader.scrollTo("latest", anchor: .bottom) }
            }
        }
    }

    @ViewBuilder private var conversationLinks: some View {
        // Continuous call and Listen keep their existing entry points.
        if presence == nil, isLiveHome, call.offered || call.isActive {
            NavigationLink(value: WatchDestination.call(bot.id)) {
                Label(call.isActive ? "On a call" : "Call", systemImage: "phone.fill")
            }
        }
        if meeting.isLive(botId: bot.id) {
            NavigationLink {
                WatchMeetingView(bot: bot, threadId: meeting.queue?.threadId ?? activeThreadId, session: session)
            } label: {
                WatchMeetingPill(compact: true)
            }
            .buttonStyle(.plain)
        } else if isLiveHome, talk.available {
            NavigationLink {
                WatchMeetingView(bot: bot, threadId: activeThreadId, session: session)
            } label: {
                Label(WatchListen.Copy.title, systemImage: "record.circle")
            }
        }
    }

    private func bubble(_ text: String, fromUser: Bool) -> some View {
        let markdown = try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        return Text(markdown ?? AttributedString(text))
            .font(.footnote)
            .fontDesign(.rounded)
            .fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(fromUser ? WatchCardTokens.receivedInk : WatchCardTokens.ink)
            .padding(.horizontal, WatchCardTokens.space)
            .padding(.vertical, WatchCardTokens.compactSpace)
            .background(fromUser ? WatchCardTokens.received : WatchCardTokens.surface,
                        in: RoundedRectangle(cornerRadius: WatchCardTokens.radius))
            .padding(fromUser ? .leading : .trailing, WatchCardTokens.space)
            .frame(maxWidth: .infinity, alignment: fromUser ? .trailing : .leading)
    }

    @discardableResult
    @MainActor private func refresh() async -> Bool {
        guard let client = session.client else { return false }
        let request = UUID()
        refreshId = request
        let open = activeThreadId
        do {
            var rows = try await latest(in: open, client: client)
            guard !Task.isCancelled, refreshId == request else { return false }
            readFailed = false
            if !loaded && !rows.isEmpty {
                messages = rows
                loaded = true
            }
            // Live home: a fresh segment can be empty. Earlier segments are
            // history in this same chat, as on the phone. A past open from
            // History (#5651) stays that thread alone.
            var complete = true
            if isLiveHome {
                for segment in SingleStream.earlierSegments(bot.tasks, before: open).reversed() {
                    if rows.count >= 35 { break }
                    let previous: [Line]
                    if let cached = history[segment.threadId] {
                        previous = cached
                    } else {
                        guard let page = try? await latest(in: segment.threadId, client: client) else {
                            complete = false
                            break
                        }
                        guard !Task.isCancelled, refreshId == request else { return false }
                        previous = page
                        history[segment.threadId] = previous
                    }
                    rows.insert(contentsOf: previous.suffix(35 - rows.count), at: 0)
                }
            }
            guard !Task.isCancelled, refreshId == request else { return false }
            messages = rows
            loaded = true
            return complete
        } catch {
            guard !Task.isCancelled, refreshId == request else { return false }
            readFailed = true
            await session.recover(after: error, using: client)
            return false
        }
    }

    private func latest(in thread: String, client: CompanionClient) async throws -> [Line] {
        let page = try await client.messages(threadId: thread, limit: 35)
        var transcript = CompanionState()
        transcript.merge(page, intoThread: thread)
        return transcript.visibleTranscript(forThread: thread).compactMap { message in
            guard message.card != nil || (message.kind == .text && message.text?.isEmpty == false) else { return nil }
            return Line(message: message, threadId: thread)
        }
    }

    @MainActor private func compose() {
        guard let controller = WKApplication.shared().visibleInterfaceController else {
            showTextInput = true
            return
        }
        let identity = session.identity
        let destination = activeThreadId
        controller.presentTextInputController(withSuggestions: nil, allowedInputMode: .plain) { result in
            guard let text = (result?.first as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !text.isEmpty else { return }
            Task { @MainActor in
                guard identity == session.identity else { return }
                await send(Draft(text: text, threadId: destination, typed: true))
            }
        }
    }

    @MainActor private func submitInput(_ words: String) {
        let text = words.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        showTextInput = false
        let draft = Draft(text: text, threadId: activeThreadId, typed: true)
        let identity = session.identity
        Task { @MainActor in
            guard session.identity == identity else { return }
            await send(draft)
        }
    }

    @MainActor private func send(_ draft: Draft) async {
        guard !sending, let client = session.client else { return }
        let identity = session.identity
        sending = true
        defer { sending = false }
        do {
            _ = try await client.send(text: draft.text, to: .bot(id: bot.id, threadId: draft.threadId), sendId: draft.sendId, options: SendOptions(typed: draft.typed))
            guard session.identity == identity else { return }
            unsent = nil
            if dotAction != nil { readingDot = true }
            await refresh()
        } catch {
            guard session.identity == identity else { return }
            unsent = draft
            await session.recover(after: error, using: client)
        }
    }
}

/// The chat's mic (#5129): a tap is the system's dictation, as before; held
/// past VoiceNoteHold's threshold it records, and letting go sends the words
/// to the bot, whose answer is read aloud. Without speech to text for this
/// person and bot (WatchTalk.offersHold) it is the dictation button only.
private struct WatchTalkButton: View {
    @ObservedObject var talk: WatchTalkModel
    let accent: Color
    let accentInk: Color
    let dictate: () -> Void
    let release: () -> Void
    @State private var pressedAt: Date?
    @State private var hold: Task<Void, Never>?
    /// True while a finger is on the mic; false again when it lifts or when
    /// the system takes the touch (a scroll), so a recording never sticks.
    @GestureState private var touching = false

    var body: some View {
        Image(systemName: symbol)
            .font(.body.weight(.semibold))
            .foregroundStyle(accentInk)
            .frame(width: WatchCardTokens.controlTarget, height: WatchCardTokens.controlTarget)
            .background(accent, in: Capsule())
            .contentShape(Capsule())
            .gesture(DragGesture(minimumDistance: 0).updating($touching) { _, state, _ in state = true })
            .onChange(of: touching) { _, now in now ? pressed() : released() }
            .onDisappear {
                pressedAt = nil
                hold?.cancel()
                hold = nil
            }
            .accessibilityElement()
            .accessibilityLabel(talk.available ? Text("Hold to talk to my bot") : Text("Talk to my bot"))
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { dictate() }
    }

    private var symbol: String {
        switch talk.phase {
        case .listening: "waveform"
        case .speaking: "stop.fill"
        default: "mic.fill"
        }
    }

    private func pressed() {
        guard pressedAt == nil else { return }
        pressedAt = Date()
        guard talk.available, !talk.waitsForTap else { return }
        hold = Task { @MainActor in
            do { try await Task.sleep(for: .seconds(VoiceNoteHold.holdThreshold)) } catch { return }
            talk.press()
        }
    }

    private func released() {
        guard pressedAt != nil else { return }
        let held = pressedAt.map { Date().timeIntervalSince($0) } ?? 0
        pressedAt = nil
        hold?.cancel()
        hold = nil
        if talk.waitsForTap, held < VoiceNoteHold.holdThreshold { release(); return }
        if talk.phase == .speaking { talk.stopSpeaking(); return }
        switch VoiceNoteHold.outcome(heldFor: held, translationX: 0, recording: talk.phase == .listening) {
        case .tap:
            guard talk.phase == .idle else { return }
            dictate()
        case .send:
            // the first microphone prompt took the touch: a tap sends it later
            guard !talk.waitsForTap else { return }
            release()
        case .cancel:
            talk.cancel()
        }
    }
}

/// One line under the mic: where the spoken turn is, or why it stopped.
private struct WatchTalkStatus: View {
    @ObservedObject var talk: WatchTalkModel

    var body: some View {
        if let line {
            line
                .font(WatchCardTokens.caption)
                .foregroundStyle(talk.phase == .idle ? Color.red : WatchCardTokens.inkMuted)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
        }
    }

    private var line: Text? {
        switch talk.phase {
        case .listening:
            if talk.waitsForTap { return Text("Tap the mic to send") }
            return Text("Listening… let go to send") + Text(verbatim: " " + VoiceNoteRecording.clock(talk.recorder.seconds))
        case .hearing: return Text("Transcribing…")
        case .sending: return Text("Sending…")
        case .waiting: return nil
        case .speaking: return Text("Reading the answer. Tap to stop.")
        case .idle: return talk.problem.map { Text($0) }
        }
    }
}

private struct WatchTypingIndicator: View {
    let accent: Color
    @Environment(\.watchDimmed) private var dim
    @Environment(\.watchReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: WatchCardTokens.compactSpace) {
            ForEach(0..<3) { index in
                Image(systemName: "circle.fill")
                    .font(WatchCardTokens.indicator)
                    .foregroundStyle(index == 1 ? accent : WatchCardTokens.inkMuted)
                    .symbolEffect(.pulse, options: .repeating, isActive: index == 1 && !reduceMotion && !dim)
            }
        }
        .padding(.horizontal, WatchCardTokens.space)
        .padding(.vertical, WatchCardTokens.smallSpace)
        .background(WatchCardTokens.surface, in: Capsule())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Waiting for the answer…")
    }
}

private struct WatchListeningDisk: View {
    let accent: Color
    @Environment(\.watchDimmed) private var dim
    @Environment(\.watchReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Canvas { context, size in
                let center = CGPoint(x: size.width / 2, y: size.height / 2)
                for (ring, count) in [12, 18, 24].enumerated() {
                    let radius = size.width * (0.25 + Double(ring) * 0.105)
                    for dot in 0..<count {
                        let angle = 2 * Double.pi * Double(dot) / Double(count)
                        let x = center.x + cos(angle) * radius
                        let y = center.y + sin(angle) * radius
                        let dotShape = Path(ellipseIn: CGRect(x: x - 1, y: y - 1, width: 2, height: 2))
                        context.fill(dotShape, with: .color(dot.isMultiple(of: 3) ? accent : WatchCardTokens.inkMuted))
                    }
                }
            }
            Circle()
                .strokeBorder(accent.opacity(0.45), lineWidth: 2)
                .frame(width: 28, height: 28)
            Image(systemName: "circle.fill")
                .font(.system(size: 20))
                .foregroundStyle(accent)
                .symbolEffect(.pulse, options: .repeating, isActive: !reduceMotion && !dim)
        }
        .frame(width: 68, height: 68)
        .frame(maxWidth: .infinity)
        .accessibilityHidden(true)
    }
}

private struct WatchBarButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(.white)
            .frame(width: 34, height: 34)
            .background(.white.opacity(configuration.isPressed ? 0.3 : 0.15), in: Circle())
    }
}
