// A voice call as one realtime session (desktop src/lib/voice-mode/realtime-call.ts):
// the default call. A call on a provider the person chose is not one of these
// (VoiceCallRoute, D-20261130-012). The phone holds the microphone and
// the speaker; the server bridges them to xAI's Voice Agent API
// (GET /api/bots/<id>/voice/realtime). PCM16 at 24 kHz both ways, ~40 ms frames.
// The bot's work runs as its own turns on the thread.
import Foundation

/// PCM sample rate both ways (server REALTIME_SAMPLE_RATE).
public let REALTIME_RATE: Double = 24_000
/// 40 ms of audio per frame sent (960 samples at 24 kHz).
public let REALTIME_FRAME_SAMPLES = 960
private let REALTIME_PING_MS: UInt64 = 10_000

/// One JSON frame from the realtime socket (server/voice/realtime-call.ts).
public enum RealtimeFrame: Equatable, Sendable {
    case ready(sampleRate: Int?, key: VoiceKeyInfo?, skipped: [VoiceKeyRefusal])
    case hearing
    case thinking
    case clear
    case speaking
    case done
    case working(busy: Bool)
    case firstAudio(ms: Double)
    case transcript(id: String, who: String, text: String, interrupted: Bool)
    case error(String)
    /// `backupTakes`: the voice the person chose as backup may take the call.
    case refused(code: String?, error: String?, backupTakes: Bool = false)
    case ended(by: String, reason: String?)
    case unknown

    public static func parse(_ text: String) -> RealtimeFrame {
        guard let data = text.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = json["type"] as? String
        else { return .unknown }
        switch type {
        case "ready":
            let key: VoiceKeyInfo? = {
                guard let raw = json["key"] as? [String: Any], let source = raw["source"] as? String else { return nil }
                let last4 = raw["last4"] as? String
                return VoiceKeyInfo(source: source, last4: last4)
            }()
            let skipped: [VoiceKeyRefusal] = (json["skipped"] as? [[String: Any]] ?? []).compactMap { entry in
                guard let source = entry["source"] as? String, let failure = entry["failure"] as? String else { return nil }
                return VoiceKeyRefusal(source: source, last4: entry["last4"] as? String, failure: failure)
            }
            return .ready(sampleRate: json["sampleRate"] as? Int, key: key, skipped: skipped)
        case "hearing": return .hearing
        case "thinking": return .thinking
        case "clear": return .clear
        case "speaking": return .speaking
        case "done": return .done
        case "working": return .working(busy: json["busy"] as? Bool == true)
        case "first-audio":
            let ms = (json["ms"] as? Double) ?? (json["ms"] as? Int).map(Double.init) ?? 0
            return .firstAudio(ms: ms)
        case "transcript":
            return .transcript(
                id: String(describing: json["id"] ?? ""),
                who: (json["who"] as? String) ?? "",
                text: (json["text"] as? String) ?? "",
                interrupted: json["interrupted"] as? Bool == true
            )
        case "error": return .error((json["message"] as? String) ?? "")
        case "refused":
            return .refused(code: json["code"] as? String, error: json["error"] as? String, backupTakes: json["backupTakes"] as? Bool == true)
        case "ended":
            return .ended(by: String(describing: json["by"] ?? ""), reason: json["reason"] as? String)
        default: return .unknown
        }
    }
}

public enum RealtimeSocketEvent: Sendable {
    case opened
    case frame(RealtimeFrame)
    case binary(Data)
    case closed(code: Int?)
}

/// Duplex channel to `/voice/realtime`. Tests inject a fake; production opens
/// a `URLSessionWebSocketTask` (same pattern as LiveDictation).
public protocol RealtimeCallSocket: AnyObject {
    func sendBinary(_ data: Data)
    func sendText(_ text: String)
    func close(code: Int)
}

public typealias RealtimeCallOpener = () async -> (socket: RealtimeCallSocket, events: AsyncStream<RealtimeSocketEvent>)?

/// Why a call dropped when the server said nothing (desktop realtimeDrop).
public enum RealtimeDrop: String, Sendable, Equatable {
    case auth, key, network, server
}

/// A closed call socket as a drop reason (desktop realtimeDrop).
public func realtimeDrop(ended: String?, code: Int?, ready: Bool, status: Int?) -> RealtimeDrop {
    if ended == "key" || ended == "network" || ended == "server" { return RealtimeDrop(rawValue: ended!)! }
    if code == 1008 || code == 4001 || code == 4003 || code == 4401 || code == 4403 { return .auth }
    if let code, (1011...1014).contains(code) { return .server }
    if status == nil { return .network }
    if status == 401 || status == 403 { return .auth }
    if let status, status >= 500 { return .server }
    if !ready, status != nil { return .server }
    return .network
}

/// The voice status route beside a call socket URL.
public func realtimeStatusPath(fromRealtimePath path: String) -> String? {
    guard path.hasSuffix("/voice/realtime") else { return nil }
    return String(path.dropLast("/realtime".count)) + "/status"
}

/// Float samples to little-endian PCM16 (desktop floatToPcm16).
public func floatToPcm16(_ samples: [Float]) -> Data {
    var pcm = Data(capacity: samples.count * 2)
    for sample in samples {
        let clamped = max(-1, min(1, sample))
        var value = Int16(clamped < 0 ? clamped * 32768 : clamped * 32767).littleEndian
        withUnsafeBytes(of: &value) { pcm.append(contentsOf: $0) }
    }
    return pcm
}

/// PCM16 little-endian to float samples (desktop pcm16ToFloat).
public func pcm16ToFloat(_ data: Data) -> [Float] {
    let count = data.count / 2
    guard count > 0 else { return [] }
    var out = [Float](repeating: 0, count: count)
    data.withUnsafeBytes { raw in
        for i in 0..<count {
            let value = Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))
            out[i] = Float(value) / 32768
        }
    }
    return out
}

/// Resample mono floats by simple nearest-neighbour (desktop frame resample).
public func resampleRealtime(_ samples: [Float], from rate: Double, to target: Double) -> [Float] {
    guard rate > 0, target > 0, abs(rate - target) > 0.5 else { return samples }
    let ratio = rate / target
    let length = Int(floor(Double(samples.count) / ratio))
    guard length > 0 else { return [] }
    var out = [Float](repeating: 0, count: length)
    for i in 0..<length {
        let at = Int(floor(Double(i) * ratio))
        out[i] = samples[min(at, samples.count - 1)]
    }
    return out
}

/// Whether a non-demo non-room bot call must refuse (never Apple to pretend).
public enum CallStartGate {
    /// True when the call may open `/voice/realtime`.
    public static func realtimeReady(status: VoiceModeStatus?, demo: Bool, room: Bool) -> Bool {
        !demo && !room && status?.callRoute?.isRealtime == true
    }

    /// True when start must set `unavailable` and not open devices or a TTS player.
    public static func mustRefuse(status: VoiceModeStatus?, demo: Bool, room: Bool) -> Bool {
        !demo && !room && status?.callRoute == nil
    }
}

public struct RealtimeTranscriptLine: Equatable, Sendable {
    public var id: String
    public var who: String
    public var text: String
    public var interrupted: Bool

    public init(id: String, who: String, text: String, interrupted: Bool = false) {
        self.id = id
        self.who = who
        self.text = text
        self.interrupted = interrupted
    }
}

/// Events the call UI listens to (desktop RealtimeCallEvents). Held on the
/// main actor with the engine; not Sendable.
public struct RealtimeCallCallbacks {
    public var onState: ((CallState) -> Void)?
    public var onTranscript: ((RealtimeTranscriptLine) -> Void)?
    public var onNote: ((String, String?) -> Void)?
    public var onKeyOutcome: ((VoiceKeyOutcome) -> Void)?
    public var onPlay: ((Data) -> Void)?
    public var onClear: (() -> Void)?
    public var onEnded: ((String) -> Void)?
    public var onFirstAudio: ((Double) -> Void)?
    /// The realtime voice refused a call another voice may take: true when the
    /// person's backup takes it, and this call then ends without a word.
    public var onBackup: (() -> Bool)?

    public init(
        onState: ((CallState) -> Void)? = nil,
        onTranscript: ((RealtimeTranscriptLine) -> Void)? = nil,
        onNote: ((String, String?) -> Void)? = nil,
        onKeyOutcome: ((VoiceKeyOutcome) -> Void)? = nil,
        onPlay: ((Data) -> Void)? = nil,
        onClear: (() -> Void)? = nil,
        onEnded: ((String) -> Void)? = nil,
        onFirstAudio: ((Double) -> Void)? = nil,
        onBackup: (() -> Bool)? = nil
    ) {
        self.onState = onState
        self.onTranscript = onTranscript
        self.onNote = onNote
        self.onKeyOutcome = onKeyOutcome
        self.onPlay = onPlay
        self.onClear = onClear
        self.onEnded = onEnded
        self.onFirstAudio = onFirstAudio
        self.onBackup = onBackup
    }
}

/// One realtime voice call over `/voice/realtime` (desktop RealtimeVoiceCall).
@MainActor
public final class RealtimeVoiceCall {
    private let openSocket: RealtimeCallOpener
    private let probeStatus: (() async -> Int?)?
    private var callbacks = RealtimeCallCallbacks()
    private var socket: RealtimeCallSocket?
    private var listenTask: Task<Void, Never>?
    private var pingTask: Task<Void, Never>?
    private var pending: [Float] = []
    private var closed = false
    private var ready = false
    public private(set) var refused = false
    private var endedReason: String?
    private var held = false
    private var pushing = false
    private var pushToTalk = false
    private var playbackLevel: Float = 0
    private let echo = EchoGuard()
    public private(set) var state = CallState(phase: .connecting, duplex: true)

    public init(openSocket: @escaping RealtimeCallOpener, probeStatus: (() async -> Int?)? = nil) {
        self.openSocket = openSocket
        self.probeStatus = probeStatus
    }

    public func setCallbacks(_ callbacks: RealtimeCallCallbacks) {
        self.callbacks = callbacks
    }

    public func setPushToTalk(_ enabled: Bool) {
        pushToTalk = enabled
    }

    /// Open the socket. False when the handshake cannot start.
    @discardableResult
    public func connect() async -> Bool {
        guard !closed else { return false }
        guard let opened = await openSocket() else {
            guard !closed else { return false }
            callbacks.onNote?(dropLine(.server), "dropped_server")
            set(CallState(phase: .ended, duplex: true))
            return false
        }
        // The person may have hung up while the socket was opening.
        guard !closed else {
            opened.socket.close(code: 1000)
            return false
        }
        socket = opened.socket
        listenTask = Task { @MainActor [weak self] in
            for await event in opened.events {
                guard let self, !self.closed else { break }
                self.handle(event)
            }
        }
        pingTask = Task { @MainActor [weak self] in
            while let self, !self.closed, !Task.isCancelled {
                try? await Task.sleep(nanoseconds: REALTIME_PING_MS * 1_000_000)
                self.sendJson(["type": "ping"])
            }
        }
        return true
    }

    /// One microphone frame at `rate` Hz (resampled to 24 kHz when needed).
    public func push(_ samples: [Float], rate: Double) {
        guard !closed, socket != nil else { return }
        let frame = resampleRealtime(samples, from: rate, to: REALTIME_RATE)
        guard !frame.isEmpty else { return }
        pending.append(contentsOf: frame)
        flush()
    }

    public func interrupt() {
        clearPlayback()
        sendJson(["type": "interrupt"])
    }

    public func setMuted(_ muted: Bool) {
        set(patched(muted: muted))
    }

    public func hold() {
        held = true
        clearPlayback()
        set(patched(phase: .held))
    }

    public func resume() {
        held = false
        set(patched(phase: .listening))
    }

    public func pushToTalkDown(_ down: Bool) {
        pushing = down
        if down, state.botAudible { interrupt() }
    }

    public func hangUp() {
        guard !closed else { return }
        closed = true
        sendJson(["type": "hangup"])
        socket?.close(code: 1000)
        release()
        set(patched(phase: .ended))
    }

    // MARK: - Internals

    private func handle(_ event: RealtimeSocketEvent) {
        switch event {
        case .opened:
            break
        case let .closed(code):
            if closed || refused { return }
            Task { @MainActor in await self.dropped(code: code) }
        case let .binary(data):
            playbackLevel = max(playbackLevel * 0.5, CallAudio.rms(pcm16ToFloat(data)))
            callbacks.onPlay?(data)
            if !state.botAudible { set(patched(botAudible: true)) }
        case let .frame(frame):
            onFrame(frame)
        }
    }

    private func onFrame(_ frame: RealtimeFrame) {
        switch frame {
        case let .ready(_, key, skipped):
            ready = true
            set(patched(phase: .listening))
            if let key {
                callbacks.onKeyOutcome?(VoiceKeyOutcome(used: key, skipped: skipped))
            }
        case .hearing:
            set(patched(phase: .hearing))
        case .thinking:
            set(patched(phase: .thinking))
        case .clear:
            clearPlayback()
        case .speaking:
            set(patched(botAudible: true))
        case .done:
            playbackLevel = 0
            set(patched(botAudible: false))
        case let .working(busy):
            set(patched(botBusy: busy))
        case let .firstAudio(ms):
            callbacks.onFirstAudio?(ms)
        case let .transcript(id, who, text, interrupted):
            guard who == "you" || who == "bot", !text.isEmpty else { return }
            callbacks.onTranscript?(RealtimeTranscriptLine(id: id, who: who, text: text, interrupted: interrupted))
        case let .error(message):
            if !message.isEmpty { callbacks.onNote?(message, "voice") }
        case let .refused(code, error, backupTakes):
            if backupTakes, callbacks.onBackup?() == true { return }
            let words = error?.isEmpty == false ? error! : String(localized: "The call could not start on the realtime voice.")
            callbacks.onNote?(words, code)
            refused = true
            set(patched(phase: .ended))
        case let .ended(by, reason):
            if by == "upstream" {
                endedReason = reason
                let drop = realtimeDrop(ended: reason, code: nil, ready: ready, status: nil)
                callbacks.onNote?(dropLine(drop), "dropped_\(drop.rawValue)")
            }
            callbacks.onEnded?(by)
            hangUp()
        case .unknown:
            break
        }
    }

    private func flush() {
        guard let socket, !closed else { return }
        while pending.count >= REALTIME_FRAME_SAMPLES {
            let chunk = Array(pending.prefix(REALTIME_FRAME_SAMPLES))
            pending.removeFirst(REALTIME_FRAME_SAMPLES)
            let level = CallAudio.rms(chunk)
            let silent = state.muted || held || (pushToTalk && !pushing) || echo.update(micLevel: level, playbackLevel: playbackLevel)
            let pcm = floatToPcm16(silent ? [Float](repeating: 0, count: chunk.count) : chunk)
            socket.sendBinary(pcm)
        }
    }

    private func clearPlayback() {
        playbackLevel = 0
        callbacks.onClear?()
        set(patched(phase: .hearing, botAudible: false))
    }

    private func dropped(code: Int?) async {
        let known = realtimeDrop(ended: endedReason, code: code, ready: ready, status: nil)
        var drop = known
        if !ready, known == .network, endedReason == nil, let probeStatus {
            drop = realtimeDrop(ended: nil, code: code, ready: ready, status: await probeStatus())
        }
        callbacks.onNote?(dropLine(drop), "dropped_\(drop.rawValue)")
        set(patched(phase: .ended))
    }

    private func dropLine(_ drop: RealtimeDrop) -> String {
        switch drop {
        case .auth: return String(localized: "The call could not sign in. Open the app and try again.")
        case .key: return String(localized: "The realtime voice refused the key. Check your xAI key in Settings > Providers.")
        case .network: return String(localized: "The call lost the network. Try again in a moment.")
        case .server: return String(localized: "The realtime voice could not start. Try again in a moment.")
        }
    }

    private func sendJson(_ frame: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: frame),
              let text = String(data: data, encoding: .utf8) else { return }
        socket?.sendText(text)
    }

    private func set(_ next: CallState) {
        var next = next
        if next.phase != .held, next.phase != .ended {
            next.phase = next.botAudible ? .speaking : next.botBusy ? .thinking : next.phase == .connecting ? .connecting : next.phase == .hearing ? .hearing : .listening
        }
        state = next
        callbacks.onState?(next)
    }

    private func patched(
        phase: CallPhase? = nil,
        muted: Bool? = nil,
        botBusy: Bool? = nil,
        botAudible: Bool? = nil
    ) -> CallState {
        CallState(
            phase: phase ?? state.phase,
            muted: muted ?? state.muted,
            botBusy: botBusy ?? state.botBusy,
            botAudible: botAudible ?? state.botAudible,
            ducked: state.ducked,
            duplex: true,
            backgroundWork: state.backgroundWork
        )
    }

    private func release() {
        pingTask?.cancel()
        pingTask = nil
        listenTask?.cancel()
        listenTask = nil
        socket = nil
        pending = []
    }
}

// MARK: - Production socket

/// `URLSessionWebSocketTask` as a `RealtimeCallSocket` (LiveDictation pattern).
public final class URLSessionRealtimeSocket: NSObject, RealtimeCallSocket, URLSessionWebSocketDelegate, @unchecked Sendable {
    private var task: URLSessionWebSocketTask?
    private var session: URLSession?
    private let continuation: AsyncStream<RealtimeSocketEvent>.Continuation
    public let events: AsyncStream<RealtimeSocketEvent>

    public init(request: URLRequest) {
        var cont: AsyncStream<RealtimeSocketEvent>.Continuation!
        events = AsyncStream { cont = $0 }
        continuation = cont
        super.init()
        let session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
        self.session = session
        let task = session.webSocketTask(with: request)
        self.task = task
        task.resume()
        listen()
    }

    public func sendBinary(_ data: Data) {
        task?.send(.data(data)) { _ in }
    }

    public func sendText(_ text: String) {
        task?.send(.string(text)) { _ in }
    }

    public func close(code: Int) {
        let closeCode = URLSessionWebSocketTask.CloseCode(rawValue: code) ?? .goingAway
        task?.cancel(with: closeCode, reason: nil)
        task = nil
        session?.invalidateAndCancel()
        session = nil
        continuation.yield(.closed(code: code))
        continuation.finish()
    }

    public func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        continuation.yield(.opened)
    }

    public func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        continuation.yield(.closed(code: Int(closeCode.rawValue)))
        continuation.finish()
    }

    private func listen() {
        task?.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .failure:
                self.continuation.yield(.closed(code: nil))
                self.continuation.finish()
            case let .success(message):
                switch message {
                case let .string(text):
                    self.continuation.yield(.frame(RealtimeFrame.parse(text)))
                case let .data(data):
                    self.continuation.yield(.binary(data))
                @unknown default:
                    break
                }
                self.listen()
            }
        }
    }
}
