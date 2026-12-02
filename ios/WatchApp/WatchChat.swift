import CompanionCore
import SwiftUI
import WatchKit

struct WatchChat: View {
    let bot: Bot
    /// Past conversation to open (#5651); nil opens the bot's live home.
    var threadId: String? = nil
    @ObservedObject var session: WatchSession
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
    @State private var fallbackSuggestions: [String] = []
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
    private var palette: SkinPalette {
        SkinID.black.palette.withBotAccent(MausColors.hex(for: bot.color).flatMap(SkinColor.init(css:)))
    }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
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
                    VStack(spacing: 4) {
                        HStack(spacing: 6) {
                            Button("Reply") { compose(suggestions: [
                                String(localized: "Thanks!"), String(localized: "Continue"), String(localized: "Tell me more")
                            ]) }
                            WatchTalkButton(talk: talk, dictate: { compose(suggestions: nil) }, release: {
                                let identity = session.identity
                                talk.release(bot: bot, threadId: activeThreadId, client: session.client,
                                             sameSession: { session.identity == identity }) { await refresh() }
                            })
                        }
                        WatchTalkStatus(talk: talk)
                        // #5649: continuous call beside hold-to-talk (live home)
                        if isLiveHome, call.offered || call.isActive {
                            NavigationLink(value: WatchDestination.call(bot.id)) {
                                Label(call.isActive ? "On a call" : "Call", systemImage: "phone.fill")
                            }
                        }
                        // #5650 / #5130: Listen. Start only on live home; a
                        // live meeting stays reachable from a past open.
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
                    .disabled(sending)
                    .id("composer")
                }
                .padding(.horizontal, 3)
            }
            .onChange(of: messages.last?.id) {
                if !messages.isEmpty { reader.scrollTo("composer", anchor: .bottom) }
            }
        }
        .sheet(isPresented: $showTextInput) {
            List {
                TextFieldLink("Reply") { text in submitInput(text) }
                ForEach(fallbackSuggestions, id: \.self) { text in
                    Button(text) { submitInput(text) }
                }
            }
        }
        .navigationTitle(bot.name)
        .tint(watchColor(palette.accentText))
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

    private func bubble(_ text: String, fromUser: Bool) -> some View {
        let markdown = try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        return Text(markdown ?? AttributedString(text))
            .font(.callout)
            .foregroundStyle(watchColor(fromUser ? palette.bubbleUserText : palette.bubbleAssistantText))
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(watchColor(fromUser ? palette.bubbleUser : palette.bubbleAssistant),
                        in: RoundedRectangle(cornerRadius: 12))
            .padding(fromUser ? .leading : .trailing, 10)
            .frame(maxWidth: .infinity, alignment: fromUser ? .trailing : .leading)
    }

    private func watchColor(_ token: SkinColor) -> Color {
        Color(.sRGB, red: token.red, green: token.green, blue: token.blue, opacity: token.alpha)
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

    @MainActor private func compose(suggestions: [String]?) {
        guard let controller = WKApplication.shared().visibleInterfaceController else {
            fallbackSuggestions = suggestions ?? []
            showTextInput = true
            return
        }
        let identity = session.identity
        let destination = activeThreadId
        controller.presentTextInputController(withSuggestions: suggestions, allowedInputMode: .plain) { result in
            guard let text = (result?.first as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !text.isEmpty else { return }
            Task { @MainActor in
                guard identity == session.identity else { return }
                await send(Draft(text: text, threadId: destination))
            }
        }
    }

    @MainActor private func submitInput(_ words: String) {
        let text = words.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        showTextInput = false
        let draft = Draft(text: text, threadId: activeThreadId)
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
            _ = try await client.send(text: draft.text, to: .bot(id: bot.id, threadId: draft.threadId), sendId: draft.sendId)
            guard session.identity == identity else { return }
            unsent = nil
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
            .foregroundStyle(listening ? Color.white : Color.primary)
            .frame(maxWidth: talk.available ? .infinity : 44, minHeight: 44)
            .background(Capsule().fill(listening ? Color.red : Color.gray.opacity(0.28)))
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

    private var listening: Bool { talk.phase == .listening }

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
                .font(.caption2)
                .foregroundStyle(talk.phase == .idle ? Color.orange : Color.secondary)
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
        case .waiting: return Text("Waiting for the answer…")
        case .speaking: return Text("Reading the answer. Tap to stop.")
        case .idle: return talk.problem.map { Text($0) }
        }
    }
}
