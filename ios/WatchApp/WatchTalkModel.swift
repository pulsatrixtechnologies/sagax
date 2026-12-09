import Combine
import CompanionCore
import SwiftUI
import WatchKit

/// Push-to-talk in a bot's chat on the watch (#5129, D-20261120-004): hold
/// the mic, speak, let go. Every piece is the app's own: the voice notes'
/// recorder (VoiceNoteRecorder) and speech to text (`transcribeRecording`),
/// the call turn the phone's Push to Talk sends (`voiceCall`), Walkie's rule
/// for when the answer is complete, and the phone's read-aloud
/// (MessageSpeaker) in the bot's voice. The answer's text lands in the chat
/// like any reply.
@MainActor
final class WatchTalkModel: ObservableObject {
    @Published private(set) var phase = WatchTalk.Phase.idle
    @Published private(set) var transcribedWords: String?
    /// Holding to talk is offered: a speech to text engine of the person
    /// (xAI or OpenAI) hears them for this bot (WatchTalk.offersHold).
    /// Otherwise the mic is the system's dictation only.
    @Published private(set) var available = false
    /// Why the last try did not reach the bot, in a line under the mic.
    @Published private(set) var problem: LocalizedStringKey?

    let recorder = VoiceNoteRecorder()
    private var voices: WatchVoices?
    private var voicesClient: CompanionClient?
    private var visibleTurn: UUID?
    private var readback: Task<Void, Never>?
    private var forward: AnyCancellable?
    private var recordingError: AnyCancellable?

    init() {
        // the recorder's clock and phase redraw the chat's mic
        forward = recorder.objectWillChange.sink { [weak self] in self?.objectWillChange.send() }
        recordingError = recorder.$error.sink { [weak self] error in
            guard let self, self.phase == .listening, let error else { return }
            self.fail(error)
        }
    }

    /// Whether this bot can be talked to: asked when the chat opens.
    func check(bot: Bot, client: CompanionClient?) async {
        #if DEBUG
        if let shown = Self.demoPhase { available = true; phase = shown; return }
        #endif
        guard let client else { available = false; return }
        available = await voices(for: client).voiceMode(botId: bot.id)
    }

    #if DEBUG
    /// `-watch-demo-talk listening|hearing|waiting|speaking`: the demo chat
    /// drawn in that step, for a capture (the demo has no voice).
    private static var demoPhase: WatchTalk.Phase? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let option = arguments.firstIndex(of: "-watch-demo-talk"), arguments.indices.contains(option + 1) else { return nil }
        switch arguments[option + 1] {
        case "idle": return .idle
        case "listening": return .listening
        case "hearing": return .hearing
        case "waiting": return .waiting
        case "speaking": return .speaking
        default: return nil
        }
    }
    #endif

    /// The mic was held past the hold threshold: record.
    func press() {
        guard available, phase == .idle || phase == .speaking else { return }
        readback?.cancel()
        MessageSpeaker.shared.stop()
        problem = nil
        transcribedWords = nil
        phase = .listening
        recorder.start(mode: .hold)
    }

    /// The first microphone prompt took the touch: the recording goes on
    /// until the next tap sends it.
    var waitsForTap: Bool { phase == .listening && recorder.isActive && recorder.mode == .toggle }

    /// Stop whatever the watch is saying.
    func stopSpeaking() {
        MessageSpeaker.shared.stop()
        if phase == .speaking { phase = .idle }
    }

    func cancel() {
        recorder.cancel()
        if phase == .listening { phase = .idle }
    }

    func leaveChat() {
        visibleTurn = nil
        readback?.cancel()
        readback = nil
        cancel()
        if phase == .speaking { stopSpeaking() }
        phase = .idle
    }

    /// The mic was let go: hear the words, send them as a call turn, wait for
    /// the answer, say it.
    func release(bot: Bot, threadId: String, client: CompanionClient?, sameSession: @escaping () -> Bool,
                 refresh: @escaping () async -> Void) {
        guard phase == .listening else { return }
        guard let clip = recorder.finish() else {
            phase = .idle
            problem = recorder.error
            return
        }
        guard let client else { phase = .idle; return }
        phase = .hearing
        let turn = UUID()
        visibleTurn = turn
        let voices = voices(for: client)
        // Releasing the mic commits this send to the originating conversation.
        // Navigation ends its local read-aloud, while a re-pair ends delivery.
        Task {
            let settings = await voices.voiceSettings()
            guard sameSession() else { return }
            do {
                let words = try await client.transcribeRecording(pcm: clip.pcm, sampleRate: clip.sampleRate, botId: bot.id, threadId: threadId, language: settings.language)
                guard sameSession() else { return }
                guard !words.isEmpty else {
                    if visibleTurn == turn { fail("I didn’t catch that. Hold the mic and speak again.") }
                    return
                }
                let baseline: Set<String>
                if visibleTurn == turn {
                    transcribedWords = words
                    phase = .sending
                    baseline = Set((try? await transcript(threadId, client: client))?.map(\.id) ?? [])
                } else {
                    baseline = []
                }
                guard sameSession() else { return }
                let meta = VoiceCallMeta(callId: WatchTalk.callId(), language: settings.language, utteranceId: WatchTalk.utteranceId())
                _ = try await client.send(text: words, toBot: bot.id, threadId: threadId, voiceCall: meta)
                guard visibleTurn == turn, sameSession() else { return }
                WKInterfaceDevice.current().play(.success)
                await refresh()
                guard visibleTurn == turn, sameSession() else { return }
                phase = .waiting
                readback = Task {
                    await answer(bot: bot, threadId: threadId, baseline: baseline, client: client, voices: voices,
                                 sameSession: sameSession, refresh: refresh)
                }
            } catch {
                if visibleTurn == turn, sameSession() { fail("Your words did not go through. Try again.") }
            }
        }
    }

    /// Wait for the bot's answer to settle, show it, say it in its voice.
    private func answer(bot: Bot, threadId: String, baseline: Set<String>, client: CompanionClient, voices: WatchVoices,
                        sameSession: () -> Bool, refresh: () async -> Void) async {
        let deadline = Date().addingTimeInterval(WatchTalk.answerWait)
        while Date() < deadline {
            do { try await Task.sleep(for: .seconds(WatchTalk.answerPoll)) } catch { return }
            guard sameSession() else { return }
            guard let messages = try? await transcript(threadId, client: client) else { continue }
            let fleet = try? await client.fleet(messages: 0)
            let runs = WatchTalk.turnRuns(fleet?.bots.first(where: { $0.id == bot.id }), threadId: threadId)
            guard let reply = Walkie.settledReply(transcript: messages, baseline: baseline, busy: runs) else { continue }
            guard !Task.isCancelled, sameSession() else { return }
            await refresh()
            guard !Task.isCancelled, sameSession() else { return }
            phase = .speaking
            WKInterfaceDevice.current().play(.notification)
            let speaker = MessageSpeaker.shared
            speaker.speak(reply, messageId: "watch-talk-" + UUID().uuidString, voiceId: bot.voice, botId: bot.id, session: voices)
            while speaker.status != .idle, !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(300))
            }
            if !Task.isCancelled, phase == .speaking { phase = .idle }
            return
        }
        // no answer in time: it still lands in the chat when it comes
        if phase == .waiting { phase = .idle }
    }

    private func transcript(_ threadId: String, client: CompanionClient) async throws -> [Message] {
        let page = try await client.messages(threadId: threadId, limit: 35)
        var state = CompanionState()
        state.merge(page, intoThread: threadId)
        return state.visibleTranscript(forThread: threadId)
    }

    private func fail(_ why: LocalizedStringKey) {
        problem = why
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
