import XCTest
@testable import CompanionCore

final class DeliveredFilesTests: XCTestCase {
    func testOnlyAvailableDeliveriesNewestFirstAcrossThreads() {
        let older = ThreadFile(id: "same", source: .attachment, name: "note.md", at: 1, pinned: true, threadId: "open")
        let newer = ThreadFile(id: "same", source: .link, name: "chart.pdf", at: 2, threadId: "child")
        let files = [
            older, newer,
            ThreadFile(id: "upload", source: .upload, name: "input.txt", at: 3),
            ThreadFile(id: "write", source: .written, name: "draft.txt", at: 4),
            ThreadFile(id: "missing", source: .attachment, name: "gone.md", at: 5, available: false),
            ThreadFile(id: "other", source: .unknown, name: "other", at: 6),
        ]
        XCTAssertEqual(ThreadFileRules.delivered(files), [newer, older])
        XCTAssertTrue(ThreadFileRules.canEditCopy(older))
        XCTAssertFalse(ThreadFileRules.canEditCopy(newer))
    }

    func testOnlyTasksBelongingToThisJobJoinTheList() {
        var receipt = Message(id: "receipt", role: .bot, kind: .activity, at: 1)
        receipt.roomRequest = RoomRequestRef(id: "job", phase: "result")
        var delegated = BotTask(threadId: "delegate", title: "Review", createdAt: 1)
        delegated.openedBy = ThreadOpener(botId: "bot", name: "Nimbus", delegationId: "job", at: 1)
        var parallel = BotTask(threadId: "parallel", title: "Report", createdAt: 2)
        parallel.parallelOf = TaskParallelOf(threadId: "open", messageId: "request", at: 2, reportedAt: 3)
        var unrelated = delegated
        unrelated.threadId = "other"
        unrelated.openedBy?.delegationId = "different"
        XCTAssertEqual(ThreadFileRules.deliveryThreads(open: "open", messages: [receipt], tasks: [parallel, unrelated, delegated]),
                       ["open", "delegate", "parallel"])
    }

    func testLinksAreUniqueAndExcludeRemovedThreads() {
        var task = Message(id: "1", role: .bot, kind: .activity, at: 1)
        task.parallelTask = ParallelTaskRef(threadId: "parallel", title: "Report", requestMessageId: "a", role: "result")
        var handoff = Message(id: "2", role: .bot, kind: .activity, at: 2)
        handoff.threadRef = ThreadRef(botId: "bot", threadId: "delegate", title: "Review")
        var removed = handoff
        removed.threadRef?.threadId = "gone"
        removed.threadRef?.gone = true
        XCTAssertEqual(ThreadFileRules.deliveryThreads(open: "open", messages: [task, task, handoff, removed], tasks: []),
                       ["open", "delegate", "parallel"])
    }
}
