// Local measurements of one controlled Send. Identifiers correlate events in memory only.
import Foundation

/// The counters produced by the server's WireTurnTiming. An older engine can omit any field.
public struct ServerTurnTiming: Codable, Hashable, Sendable {
    public var queueMs, engineStartMs, firstResponseMs, firstWordMs, totalMs: Int?
    public var engineStart: String?

    var diagnostic: String {
        func ms(_ value: Int?) -> String { value.map(String.init) ?? "unknown" }
        let start = engineStart.flatMap { ["warm", "cold"].contains($0) ? $0 : nil } ?? "unknown"
        return "engine=\(start) queueMs=\(ms(queueMs)) engineStartMs=\(ms(engineStartMs)) firstResponseMs=\(ms(firstResponseMs)) firstWordMs=\(ms(firstWordMs)) totalMs=\(ms(totalMs))"
    }
}

extension Bot {
    public func timing(for thread: String) -> ServerTurnTiming? {
        tasks?.first { $0.threadId == thread }?.turnTiming
    }
}

extension Room {
    public func timing(for thread: String) -> ServerTurnTiming? {
        tasks?.first { $0.threadId == thread }?.turnTiming ?? (threadId == thread ? turnTiming : nil)
    }
}

public enum ChatLatencySource: String {
    case stream, replay, hydration, history

    public static func replayEnd(cursor: String, resumed: Bool) -> Int? {
        guard resumed, let suffix = cursor.split(separator: ":").last else { return nil }
        return Int(suffix)
    }

    public static func stream(seq: Int?, replayEnd: Int?) -> Self {
        if let seq, let replayEnd, seq <= replayEnd { return .replay }
        return .stream
    }
}

@MainActor
public final class ChatLatency {
    public enum Render { case busy, outgoing(String), live, settled(String) }
    public private(set) var thread: String
    private let originThread: String
    private let started: ContinuousClock.Instant
    private let now: () -> ContinuousClock.Instant
    private let write: (String) -> Void
    private var sendID: String?
    private var sawOutgoing = false
    private var needsNewTurn: Bool
    private var runtimeTurn: String?
    private var answerRows = Set<String>()
    private var server: ServerTurnTiming?
    private var acknowledged = false
    private var received = false
    private var liveText = false
    private var visible = false
    private var ended = false
    private var reportedFinalTiming = false
    private var cancelled = false

    public init(thread: String, started: ContinuousClock.Instant, loadedRows: Int, hasOlder: Bool, hasPriorTurn: Bool, busyAtSend: Bool = false,
                now: @escaping () -> ContinuousClock.Instant = { .now }, write: @escaping (String) -> Void) {
        self.thread = thread
        self.originThread = thread
        self.needsNewTurn = busyAtSend
        self.started = started
        self.now = now
        self.write = write
        write("send ms=0 turn=\(hasPriorTurn || hasOlder ? "next" : "first") loadedRows=\(loadedRows) hasOlder=\(hasOlder)")
    }

    public func bind(thread: String, sendID: String, baseline: ServerTurnTiming?) {
        self.thread = thread
        self.sendID = sendID
        server = baseline
    }

    public func cancel() { cancelled = true }

    public func streamOpened(resumed: Bool) {
        guard !cancelled, !ended else { return }
        mark(resumed ? "streamOpened recovery=replay" : "streamOpened recovery=hydration")
    }

    private func mark(_ label: String) {
        let duration = started.duration(to: now()).components
        let ms = duration.seconds * 1_000 + duration.attoseconds / 1_000_000_000_000_000
        write("\(label) ms=\(ms)")
    }

    public func matches(_ render: Render, thread: String) -> Bool {
        guard !cancelled else { return false }
        switch render {
        case .busy: return !acknowledged && (thread == self.thread || thread == originThread)
        case let .outgoing(id): return !acknowledged && thread == self.thread && id == sendID
        case .live: return !visible && thread == self.thread && liveText
        case let .settled(id): return !visible && thread == self.thread && answerRows.contains(id)
        }
    }

    public func presented(_ render: Render, thread: String) {
        guard matches(render, thread: thread) else { return }
        switch render {
        case .busy, .outgoing:
            acknowledged = true
            mark("uiAck")
        case .live, .settled:
            visible = true
            mark("firstVisible")
        }
    }

    public func observe(_ frame: Frame, source: ChatLatencySource) {
        guard !cancelled, sendID != nil else { return }
        switch frame {
        case let .runtime(event) where event.threadId == thread && sawOutgoing:
            if ended {
                if event.type == "turn.started" { cancel() }
                return
            }
            if let runtimeTurn, let turn = event.turnId, runtimeTurn != turn { return }
            switch event.type {
            case "turn.started":
                needsNewTurn = false
                runtimeTurn = event.turnId
            case "content.delta" where event.streamKind == "assistant_text":
                guard !needsNewTurn, Self.hasText(event.delta) else { return }
                runtimeTurn = runtimeTurn ?? event.turnId
                liveText = true
                firstText(source)
            case "turn.completed", "turn.aborted", "turn.failed":
                if !needsNewTurn { finish(source) }
            default: break
            }
        case let .message(id, message) where id == thread:
            observe(message, source: source)
        case let .bot(bot):
            if let rows = bot.messages { history(rows, thread: bot.threadId, source: source) }
            timing(bot.timing(for: thread), source)
        case let .room(room):
            if let rows = room.messages { history(rows, thread: room.threadId, source: source) }
            timing(room.timing(for: thread), source)
        default: break
        }
    }

    private static func hasText(_ value: String?) -> Bool {
        value?.contains { !$0.isWhitespace } == true
    }

    private func observe(_ message: Message, source: ChatLatencySource) {
        if message.role == .user {
            if message.sendId == sendID { sawOutgoing = true }
            else if sawOutgoing { cancel() }
            return
        }
        guard sawOutgoing, !needsNewTurn, !cancelled, message.kind == .text, Self.hasText(message.text),
              runtimeTurn == nil || message.turnId == nil || runtimeTurn == message.turnId else { return }
        runtimeTurn = runtimeTurn ?? message.turnId
        if !visible { answerRows.insert(message.id) }
        firstText(source)
    }

    public func history(_ messages: [Message], thread: String, source: ChatLatencySource) {
        guard !cancelled, self.thread == thread, let sendID,
              let anchor = messages.lastIndex(where: { $0.role == .user && $0.sendId == sendID }) else { return }
        for message in messages[anchor...] { observe(message, source: source) }
    }

    public func timing(_ next: ServerTurnTiming?, _ source: ChatLatencySource) {
        guard !cancelled, !needsNewTurn, sawOutgoing, let next, next != server else { return }
        guard !reportedFinalTiming else { return }
        reportedFinalTiming = next.totalMs != nil
        server = next
        write("server \(next.diagnostic)")
        if next.totalMs != nil { finish(source) }
    }

    private func firstText(_ source: ChatLatencySource) {
        guard !received else { return }
        received = true
        mark("firstReceived source=\(source.rawValue)")
    }

    private func finish(_ source: ChatLatencySource) {
        guard !ended else { return }
        ended = true
        mark("completion source=\(source.rawValue)")
    }
}
