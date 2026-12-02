import XCTest
@testable import CompanionCore

@MainActor
final class WatchChatUpdatesTests: XCTestCase {
    func testAnOpenChatReadsChangesImmediatelyAndIgnoresOtherConversations() async {
        let threads: Set<String> = ["home", "earlier"]
        let feed = WatchChatUpdates(threads: threads)
        let (frames, source) = AsyncThrowingStream<StreamFrame, Error>.makeStream()
        let closed = expectation(description: "leaving chat closes its stream")
        source.onTermination = { _ in closed.fulfill() }
        let reads = Reads()
        let initial = reads.expect("history loads before the stream connects")
        let task = Task {
            await feed.follow(events: { frames }, recover: { _ in XCTFail("unexpected stream failure") }, reload: reads.reload)
        }
        await fulfillment(of: [initial], timeout: 2)
        let hello = reads.expect("read across the handshake")
        source.yield(frame(.hello(cursor: "one", resumed: false)))
        await fulfillment(of: [hello], timeout: 2)
        XCTAssertEqual(reads.last, threads)

        let reply = Message(id: "reply", role: .bot, kind: .text, at: 1)
        let current = reads.expect("settled reply before the polling interval")
        source.yield(frame(.message(threadId: "another", message: reply)))
        source.yield(frame(.runtime(RuntimeEvent(type: "content.delta", threadId: "home", delta: "h", streamKind: "assistant_text"))))
        source.yield(frame(.message(threadId: "home", message: reply)))
        await fulfillment(of: [current], timeout: 1)
        XCTAssertEqual(reads.last, ["home"])

        for change in [Frame.messagePatch(threadId: "earlier", message: reply),
                       .messageRemoved(threadId: "earlier", messageId: reply.id),
                       .thread(threadId: "earlier", activeLeafId: nil)] {
            let past = reads.expect("the cached earlier segment is invalidated")
            source.yield(frame(change))
            await fulfillment(of: [past], timeout: 1)
            XCTAssertEqual(reads.last, ["earlier"])
        }
        task.cancel()
        await task.value
        await fulfillment(of: [closed], timeout: 2)
    }

    func testRefusedStreamKeepsHistoryReadableAndReconnectsAcrossAMissedChange() async {
        let feed = WatchChatUpdates(threads: ["past"], retryAfter: .milliseconds(40))
        let (frames, source) = AsyncThrowingStream<StreamFrame, Error>.makeStream()
        let failed = expectation(description: "failed route handed to session recovery")
        let reconnected = expectation(description: "replacement stream opened")
        let reads = Reads()
        var attempts = 0
        let task = Task {
            await feed.follow(events: {
                attempts += 1
                if attempts == 1 { throw URLError(.networkConnectionLost) }
                reconnected.fulfill()
                return frames
            }, recover: { _ in failed.fulfill() }, reload: reads.reload)
        }
        await fulfillment(of: [failed, reconnected], timeout: 2)
        XCTAssertFalse(reads.calls.isEmpty)
        let resumed = reads.expect("snapshot reconciled on the new connection")
        source.yield(frame(.hello(cursor: "two", resumed: false)))
        await fulfillment(of: [resumed], timeout: 2)
        XCTAssertEqual(reads.last, ["past"])
        task.cancel()
        await task.value
    }

    func testAQuietStreamRetriesAFailedHistoryReadAndStopsPollingAfterRecovery() async {
        let feed = WatchChatUpdates(threads: ["home"], retryAfter: .milliseconds(40))
        let (frames, source) = AsyncThrowingStream<StreamFrame, Error>.makeStream()
        source.yield(frame(.hello(cursor: "one", resumed: false)))
        let retried = expectation(description: "HTTP history recovers without another event")
        let extra = expectation(description: "healthy idle chat makes no periodic HTTP reads")
        extra.isInverted = true
        var reads = 0
        let task = Task {
            await feed.follow(events: { frames }, recover: { _ in }) { _ in
                reads += 1
                if reads == 1 { return false }
                if reads == 2 { retried.fulfill() } else { extra.fulfill() }
                return true
            }
        }
        await fulfillment(of: [retried], timeout: 2)
        await fulfillment(of: [extra], timeout: 0.18)
        task.cancel()
        await task.value
    }

    private func frame(_ body: Frame) -> StreamFrame { StreamFrame(frame: body, seq: nil) }

    @MainActor
    private final class Reads {
        var calls: [Set<String>] = []
        var last: Set<String>? { calls.last }
        private var next: XCTestExpectation?

        func expect(_ name: String) -> XCTestExpectation {
            let expectation = XCTestExpectation(description: name)
            next = expectation
            return expectation
        }

        func reload(_ changed: Set<String>) async -> Bool {
            calls.append(changed)
            next?.fulfill()
            next = nil
            return true
        }
    }
}
