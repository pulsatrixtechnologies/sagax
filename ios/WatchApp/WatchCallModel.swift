import Combine
import CompanionCore
import SwiftUI
import WatchKit

/// Continuous voice call on the watch (#5649, D-20261128-031): Call button.
/// Prefer the paired iPhone (WCSession → CallController). Alone, reuse the
/// WatchTalk path: silence-gated or max-length chunks, transcribeRecording,
/// voiceCall with one call id, MessageSpeaker for the reply. Hang up anytime.
@MainActor
final class WatchCallModel: ObservableObject {
    static let shared = WatchCallModel()

    enum Phase: Equatable {
        case idle
        case connecting
        case phoneConnected
        case listening
        case hearing
        case waiting
        case speaking
    }

    enum Path: Equatable { case phone, local }

    @Published private(set) var phase = Phase.idle
    @Published private(set) var path: Path?
    @Published private(set) var offered = false
    @Published private(set) var problem: LocalizedStringKey?
    @Published private(set) var callId: String?
    /// Bot the active call is with (hub / Talk / Call screen share this).
    @Published private(set) var botId: String?

    let recorder = VoiceNoteRecorder()
    private var voices: WatchVoices?
    private var voicesClient: CompanionClient?
    private var work: Task<Void, Never>?
    private var forward: AnyCancellable?
    private var phoneSignals = Set<AnyCancellable>()
    private var phoneExpiry: Task<Void, Never>?
    /// Last time the phone showed the relayed call was still up.
    private var lastPhoneSignal = Date.distantPast
    private var turnContinues = false
    private weak var session: WatchSession?

    var isActive: Bool { phase != .idle }

    private init() {
        forward = recorder.objectWillChange.sink { [weak self] in self?.objectWillChange.send() }
    }

    func check(bot: Bot, client: CompanionClient?) async {
        #if DEBUG
        if Self.demoShouldConnect || ["rise", "dim-more"].contains(WatchDemo.screen ?? "") { offered = true; return }
        #endif
        guard let client else { offered = false; return }
        offered = await voices(for: client).continuousCall(botId: bot.id)
    }

    #if DEBUG
    /// `-watch-demo call`: in-call UI drawn as connected (no mic, no phone).
    static var demoShouldConnect: Bool {
        let arguments = ProcessInfo.processInfo.arguments
        guard let option = arguments.firstIndex(of: "-watch-demo"),
              arguments.indices.contains(option + 1) else { return false }
        return arguments[option + 1] == "call"
    }

    func demoConnected() {
        offered = true
        path = .phone
        phase = .phoneConnected
        callId = WatchCall.callPrefix + "demo"
        botId = "demo-pixel"
    }
    #endif

    /// Start a continuous call with this bot. Phone when reachable; else local.
    func start(bot: Bot, threadId: String, session: WatchSession, refresh: @escaping () async -> Void) {
        guard !isActive else { return }
        guard offered || session.client != nil else { return }
        self.session = session
        stopPhoneWatch()
        botId = bot.id
        problem = nil
        MessageSpeaker.shared.stop()
        let id = WatchCall.callId()
        callId = id
        turnContinues = false
        phase = .connecting
        work?.cancel()
        work = Task { [weak self] in
            guard let self else { return }
            if session.phoneReachable, await session.startPhoneCall(botId: bot.id, threadId: threadId) {
                guard !Task.isCancelled else { return }
                self.path = .phone
                self.phase = .phoneConnected
                self.lastPhoneSignal = Date()
                self.watchPhoneSignals()
                self.armPhoneExpiry()
                WKInterfaceDevice.current().play(.start)
                return
            }
            guard let client = session.client else {
                self.fail("Open Sagax on your paired iPhone, or join a network that reaches your server.")
                return
            }
            self.path = .local
            WKInterfaceDevice.current().play(.start)
            await self.localLoop(bot: bot, threadId: threadId, callId: id, client: client, refresh: refresh)
        }
    }

    func hangUp() {
        work?.cancel()
        work = nil
        stopPhoneWatch()
        recorder.cancel()
        MessageSpeaker.shared.stop()
        if path == .phone {
            Task { await session?.endPhoneCall() }
        }
        path = nil
        callId = nil
        botId = nil
        turnContinues = false
        phase = .idle
        WKInterfaceDevice.current().play(.stop)
    }

    /// The phone hung up on its side, or the connected call went stale
    /// (no heartbeat / ended notice within `WatchCall.phoneConnectedStaleSeconds`).
    /// Does not ask the phone to hang up: a lost radio must not end a live call.
    func phoneEnded() {
        guard path == .phone, isActive else { return }
        work?.cancel()
        work = nil
        stopPhoneWatch()
        path = nil
        callId = nil
        botId = nil
        phase = .idle
        WKInterfaceDevice.current().play(.stop)
    }

    /// While "Connected", leave the call if the phone stays silent past the
    /// stale window. Heartbeats and an ended notice cancel or replace this.
    private func armPhoneExpiry() {
        phoneExpiry?.cancel()
        let heard = lastPhoneSignal
        phoneExpiry = Task { [weak self] in
            let wait = heard.addingTimeInterval(WatchCall.phoneConnectedStaleSeconds).timeIntervalSinceNow
            if wait > 0 {
                do { try await Task.sleep(for: .seconds(wait)) } catch { return }
            }
            guard !Task.isCancelled, let self else { return }
            guard self.phase == .phoneConnected, self.path == .phone else { return }
            guard WatchCall.phoneConnectedExpired(lastHeard: self.lastPhoneSignal, now: Date()) else { return }
            self.phoneEnded()
        }
    }

    private func watchPhoneSignals() {
        phoneSignals.removeAll()
        guard let session else { return }
        session.$phoneCallAliveAt
            .sink { [weak self] at in
                guard let self else { return }
                guard self.path == .phone, self.phase == .phoneConnected else { return }
                guard at > self.lastPhoneSignal else { return }
                self.lastPhoneSignal = at
                self.armPhoneExpiry()
            }
            .store(in: &phoneSignals)
    }

    private func stopPhoneWatch() {
        phoneExpiry?.cancel()
        phoneExpiry = nil
        phoneSignals.removeAll()
    }

    // MARK: - Watch-alone continuous turns

    private func localLoop(bot: Bot, threadId: String, callId: String, client: CompanionClient, refresh: @escaping () async -> Void) async {
        let voices = voices(for: client)
        while !Task.isCancelled, phase != .idle, path == .local {
            await oneTurn(bot: bot, threadId: threadId, callId: callId, client: client, voices: voices, refresh: refresh)
            if phase == .idle || Task.isCancelled { break }
        }
    }

    private func oneTurn(bot: Bot, threadId: String, callId: String, client: CompanionClient, voices: WatchVoices, refresh: @escaping () async -> Void) async {
        phase = .listening
        recorder.start(mode: .toggle)
        while !Task.isCancelled, phase == .listening, path == .local {
            let step = WatchCall.turnStep(
                micStarting: recorder.phase == .starting, micRecording: recorder.isRecording,
                levels: recorder.levels, elapsedSeconds: recorder.seconds
            )
            if step == .micStopped {
                // the microphone was refused or could not start: said, never
                // "Listening…" for good
                fail(recorder.error ?? "Couldn't start the microphone.")
                return
            }
            if step == .end { break }
            if recorder.seconds >= VoiceNoteRecording.maxSeconds { break }
            do { try await Task.sleep(for: .milliseconds(80)) } catch { return }
        }
        guard !Task.isCancelled, path == .local else {
            recorder.cancel()
            return
        }
        guard let clip = recorder.finish() else {
            if phase == .listening { /* keep looping for another try */ }
            return
        }
        phase = .hearing
        let settings = await voices.voiceSettings()
        let words: String
        do {
            words = try await client.transcribeRecording(
                pcm: clip.pcm, sampleRate: clip.sampleRate, botId: bot.id, threadId: threadId, language: settings.language
            )
        } catch {
            guard !Task.isCancelled else { return }
            fail("Your words did not go through. Try again.")
            return
        }
        guard !Task.isCancelled, path == .local else { return }
        guard !words.isEmpty else {
            // silence with no words: keep listening
            return
        }
        phase = .waiting
        let baseline = Set((try? await transcript(threadId, client: client))?.map(\.id) ?? [])
        let meta = VoiceCallMeta(
            callId: callId,
            language: settings.language,
            utteranceId: WatchTalk.utteranceId(),
            continues: turnContinues
        )
        turnContinues = true
        do {
            _ = try await client.send(text: words, toBot: bot.id, threadId: threadId, voiceCall: meta)
        } catch {
            guard !Task.isCancelled else { return }
            fail("Your words did not go through. Try again.")
            return
        }
        await refresh()
        await answer(bot: bot, threadId: threadId, baseline: baseline, client: client, voices: voices, refresh: refresh)
    }

    private func answer(bot: Bot, threadId: String, baseline: Set<String>, client: CompanionClient, voices: WatchVoices, refresh: () async -> Void) async {
        let deadline = Date().addingTimeInterval(WatchTalk.answerWait)
        while Date() < deadline, !Task.isCancelled, path == .local {
            do { try await Task.sleep(for: .seconds(WatchTalk.answerPoll)) } catch { return }
            guard let messages = try? await transcript(threadId, client: client) else { continue }
            let fleet = try? await client.fleet(messages: 0)
            let runs = WatchTalk.turnRuns(fleet?.bots.first(where: { $0.id == bot.id }), threadId: threadId)
            guard let reply = Walkie.settledReply(transcript: messages, baseline: baseline, busy: runs) else { continue }
            await refresh()
            phase = .speaking
            WKInterfaceDevice.current().play(.notification)
            let speaker = MessageSpeaker.shared
            speaker.speak(reply, messageId: "watch-call-" + UUID().uuidString, voiceId: bot.voice, botId: bot.id, session: voices)
            while speaker.status != .idle, !Task.isCancelled, path == .local {
                try? await Task.sleep(for: .milliseconds(300))
            }
            if phase == .speaking { phase = .listening }
            return
        }
    }

    private func transcript(_ threadId: String, client: CompanionClient) async throws -> [Message] {
        let page = try await client.messages(threadId: threadId, limit: 35)
        var state = CompanionState()
        state.merge(page, intoThread: threadId)
        return state.visibleTranscript(forThread: threadId)
    }

    private func fail(_ why: LocalizedStringKey) {
        stopPhoneWatch()
        problem = why
        path = nil
        callId = nil
        botId = nil
        turnContinues = false
        phase = .idle
        WKInterfaceDevice.current().play(.failure)
    }

    private func voices(for client: CompanionClient) -> WatchVoices {
        if let voices, voicesClient?.connection == client.connection { return voices }
        let made = WatchVoices(client: client)
        voices = made
        voicesClient = client
        return made
    }
}
