import XCTest
@testable import CompanionCore

final class ChatLatencyTests: XCTestCase {
    @MainActor
    func testFakeStreamSeparatesFirstAnswerFromReasoningAndDisplay() async {
        let start = ContinuousClock.now
        var ms = 0
        var lines = [String]()
        let sample = ChatLatency(thread: "topic", started: start, loadedRows: 0, hasOlder: false,
                                 hasPriorTurn: false, now: { start.advanced(by: .milliseconds(ms)) }) { lines.append($0) }
        sample.bind(thread: "topic", sendID: "delivery", baseline: nil)
        func frame(_ thread: String, _ type: String, _ kind: String? = nil, _ text: String? = nil) -> Frame {
            .runtime(RuntimeEvent(turnId: "run", type: type, threadId: thread, delta: text, streamKind: kind))
        }
        sample.observe(frame("topic", "content.delta", "assistant_text", "previous turn"), source: .stream)
        ms = 9
        sample.presented(.busy, thread: "topic")
        sample.observe(.message(threadId: "topic", message: outgoing), source: .stream)
        sample.observe(frame("topic", "turn.started"), source: .stream)
        sample.observe(frame("other", "content.delta", "assistant_text", "other answer"), source: .stream)
        sample.observe(frame("topic", "content.delta", "reasoning_text", "reasoning"), source: .stream)
        sample.observe(frame("topic", "content.delta", "assistant_text", " \n"), source: .stream)
        ms = 45
        sample.observe(frame("topic", "content.delta", "assistant_text", "private reply"), source: .stream)
        ms = 48
        sample.observe(frame("topic", "content.delta", "assistant_text", "more"), source: .stream)
        sample.presented(.settled("old"), thread: "topic")
        sample.presented(.live, thread: "topic")
        ms = 82
        sample.observe(frame("topic", "turn.completed"), source: .stream)
        sample.presented(.live, thread: "topic")
        XCTAssertEqual(lines, ["send ms=0 turn=first loadedRows=0 hasOlder=false", "uiAck ms=9",
                               "firstReceived source=stream ms=45", "firstVisible ms=48", "completion source=stream ms=82"])
    }

    @MainActor
    func testBusySendAndOtherSendCannotClaimThePreviousTurn() async {
        let start = ContinuousClock.now
        var lines = [String]()
        let sample = ChatLatency(thread: "draft", started: start, loadedRows: 12, hasOlder: false,
                                 hasPriorTurn: true, busyAtSend: true, now: { start }) { lines.append($0) }
        sample.bind(thread: "topic", sendID: "delivery", baseline: nil)
        sample.presented(.busy, thread: "draft")
        sample.observe(.message(threadId: "topic", message: outgoing), source: .replay)
        let previous = RuntimeEvent(turnId: "previous", type: "content.delta", threadId: "topic", delta: "old", streamKind: "assistant_text")
        sample.observe(.runtime(previous), source: .replay)
        sample.timing(ServerTurnTiming(totalMs: 5), .replay)
        sample.observe(.runtime(RuntimeEvent(turnId: "new", type: "turn.started", threadId: "topic")), source: .replay)
        sample.observe(.runtime(previous), source: .replay)
        sample.observe(.message(threadId: "topic", message: Message(id: "other", role: .user, kind: .text, at: 9)), source: .stream)
        sample.observe(.runtime(RuntimeEvent(turnId: "new", type: "content.delta", threadId: "topic",
                                             delta: "late", streamKind: "assistant_text")), source: .stream)
        XCTAssertEqual(lines, ["send ms=0 turn=next loadedRows=12 hasOlder=false", "uiAck ms=0"])
    }

    private var outgoing: Message {
        var message = Message(id: "own", role: .user, kind: .text, at: 1)
        message.sendId = "delivery"
        return message
    }

    @MainActor
    func testRecoveryAndServerTimingsWithASettledOnlyReply() async throws {
        let end = ChatLatencySource.replayEnd(cursor: "instance:27", resumed: true)
        XCTAssertEqual(ChatLatencySource.stream(seq: 27, replayEnd: end), .replay)
        XCTAssertEqual(ChatLatencySource.stream(seq: 28, replayEnd: end), .stream)
        XCTAssertNil(ChatLatencySource.replayEnd(cursor: "instance:27", resumed: false))
        for source in [ChatLatencySource.replay, .history, .hydration] {
            for engine in ["warm", "cold", "private-unrecognized-value"] {
                let start = ContinuousClock.now
                var lines = [String]()
                let sample = ChatLatency(thread: "topic", started: start, loadedRows: 500, hasOlder: true,
                                         hasPriorTurn: true, now: { start }) { lines.append($0) }
                let previous = ServerTurnTiming(totalMs: 91)
                sample.bind(thread: "topic", sendID: "delivery", baseline: previous)
                let old = Message(id: "old", role: .bot, kind: .text, at: 0, text: "old")
                let card = Message(id: "card", role: .bot, kind: .digest, at: 2, text: "tool report")
                let answer = Message(id: "reply", role: .bot, kind: .text, at: 3, text: "private reply")
                sample.history([old, outgoing, card, answer], thread: "topic", source: source)
                sample.timing(previous, source)
                XCTAssertFalse(sample.matches(.settled("old"), thread: "topic"))
                XCTAssertFalse(sample.matches(.settled("card"), thread: "topic"))
                sample.presented(.outgoing("delivery"), thread: "topic")
                let wire = #"{"queueMs":12,"engineStartMs":17,"firstResponseMs":23,"firstWordMs":35,"totalMs":90,"engineStart":"\#(engine)"}"#
                let timing = try JSONDecoder().decode(ServerTurnTiming.self, from: Data(wire.utf8))
                sample.timing(timing, source)
                sample.presented(.settled("reply"), thread: "topic")
                let label = engine.hasPrefix("private") ? "unknown" : engine
                XCTAssertEqual(lines, ["send ms=0 turn=next loadedRows=500 hasOlder=true", "firstReceived source=\(source.rawValue) ms=0",
                        "uiAck ms=0", "server engine=\(label) queueMs=12 engineStartMs=17 firstResponseMs=23 firstWordMs=35 totalMs=90",
                        "completion source=\(source.rawValue) ms=0", "firstVisible ms=0"])
            }
        }
    }
}
