// #3415, #3471 on the phone and the tablet: the card pinned over the
// composer holds every item waiting on the person, of every kind and from
// every topic of the bot, read from the server's one list
// (`GET /api/approvals?waiting=1&botId=`). Answering or skipping an item
// moves the pinned card to the next one.
import Foundation
import XCTest
@testable import CompanionCore

private final class WaitingListStub: URLProtocol {
    static var asked: [URL] = []
    static var body = Data()
    static var status = 200

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        if let url = request.url { Self.asked.append(url) }
        let response = HTTPURLResponse(url: request.url!, statusCode: Self.status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

final class PinnedWaitingTests: XCTestCase {
    // One item of each kind, in two topics of the bot `b1`, as the server
    // serves them (the `pending` rows carry each item's message).
    private let payloadJSON = #"""
    {
      "pending": [
        {"key":"main:r1","threadId":"main","requestId":"r1","message":{"id":"m1","role":"bot","kind":"options","at":2000,"card":{"title":"t","subtitle":"ls","options":["Allow","Deny"],"requestId":"r1","tool":"Bash"}}},
        {"key":"old:q1","threadId":"old","requestId":"q1","message":{"id":"m2","role":"bot","kind":"options","at":1000,"card":{"title":"Which build?","subtitle":"","options":["A","B"],"requestId":"q1"}}},
        {"key":"main:attention:m4","threadId":"main","requestId":"attention:m4","message":{"id":"m4","role":"bot","kind":"text","at":4000,"text":"","attention":{"kind":"question","items":[{"text":"Which account?"}],"botId":"b2","botName":"Wren","threadId":"work-1","sourceMessageId":"s1"}}},
        {"key":"main:proactive:p1","threadId":"main","requestId":"proactive:p1","message":{"id":"m3","role":"bot","kind":"options","at":3000,"card":{"title":"Receive alerts?","subtitle":"","options":["Yes","Not now"],"proactiveProposal":{"id":"p1"}}}},
        {"key":"main:attention:m5","threadId":"main","requestId":"attention:m5","message":{"id":"m5","role":"bot","kind":"activity","at":5000,"tool":{"name":"Wren needs your input: Which group?","ok":true},"inputRequest":{"botId":"b2","threadId":"work-2","botName":"Wren","question":"Which group?"},"attention":{"kind":"question","items":[{"text":"Which group?"}],"botId":"b2","botName":"Wren","threadId":"work-2","sourceMessageId":"m5"}}},
        {"key":"main:broken","threadId":"main","requestId":"broken","message":{"nonsense":true}}
      ],
      "history": [],
      "scopes": {"org": false, "team": false},
      "waiting": [
        {"id":"r1","kind":"approval","botId":"b1","botName":"Ara","threadId":"main","messageId":"m1","at":2000,"ageMs":5,"title":"ls","text":"ls","options":["Allow","Deny"],"answerWith":"decision","freeText":false,"skippable":true},
        {"id":"attention:m4","kind":"request","botId":"b1","botName":"Ara","threadId":"main","messageId":"m4","at":4000,"ageMs":5,"title":"Which account?","text":"Which account?","options":[],"answerWith":"text","freeText":true,"skippable":true,"workThreadId":"work-1","workBotId":"b2"},
        {"id":"q1","kind":"question","botId":"b1","botName":"Ara","threadId":"old","messageId":"m2","at":1000,"ageMs":5,"title":"Which build?","text":"Which build?","options":["A","B"],"answerWith":"option","freeText":true,"skippable":true},
        {"id":"proactive:p1","kind":"proposal","botId":"b1","botName":"Ara","threadId":"main","messageId":"m3","at":3000,"ageMs":5,"title":"Receive alerts?","text":"Receive alerts?","options":["Yes","Not now"],"answerWith":"option","freeText":false,"skippable":true,"proactiveId":"p1"},
        {"id":"attention:m5","kind":"request","botId":"b1","botName":"Ara","threadId":"main","messageId":"m5","at":5000,"ageMs":5,"title":"Which group?","text":"Which group?","options":[],"answerWith":"text","freeText":true,"skippable":true},
        {"id":"broken","kind":"approval","botId":"b1","botName":"Ara","threadId":"main","at":6000,"ageMs":5,"title":"","text":"","options":[],"answerWith":"decision","freeText":false,"skippable":true}
      ]
    }
    """#

    private func payload() throws -> WaitingPayload {
        try JSONDecoder().decode(WaitingPayload.self, from: Data(payloadJSON.utf8))
    }

    func testWatchStackBrowsesInOrderAndKeepsTheSelectedCardAcrossRefreshes() throws {
        let entries = PinnedWaiting.entries(try payload()) { _ in nil }
        let first = try XCTUnwrap(entries.first)
        let last = try XCTUnwrap(entries.last)
        let stack = WatchWaitingStack(entries: entries, selected: nil)

        XCTAssertEqual(stack.current, first)
        XCTAssertEqual(stack.adjacentID(goingForward: true), entries[1].id)
        XCTAssertEqual(stack.adjacentID(goingForward: false), last.id)

        let refreshed = WatchWaitingStack(entries: Array(entries.dropFirst()), selected: last.id)
        XCTAssertEqual(refreshed.current, last)
        XCTAssertEqual(refreshed.adjacentID(goingForward: true), entries[1].id)
        XCTAssertEqual(refreshed.entries, Array(entries.dropFirst()))
    }

    func testWatchStackFindsNotificationTargetAndFallsBackWhenItLeaves() throws {
        let entries = PinnedWaiting.entries(try payload()) { _ in nil }
        let target = try XCTUnwrap(entries.first { $0.item.messageId == "m2" })
        XCTAssertEqual(WatchWaitingStack.focusedEntry(in: entries, matching: "q1"), target)
        XCTAssertEqual(WatchWaitingStack.focusedEntry(in: entries, matching: "m2"), target)
        XCTAssertNil(WatchWaitingStack.focusedEntry(in: entries, matching: "missing"))

        let remaining = entries.filter { $0.id != target.id }
        let refreshed = WatchWaitingStack(entries: remaining, selected: target.id)
        XCTAssertEqual(refreshed.current, remaining.first)
        XCTAssertNil(WatchWaitingStack(entries: [target], selected: nil).adjacentID(goingForward: true))
        XCTAssertNil(WatchWaitingStack(entries: [], selected: target.id).current)
    }

    func testEveryKindFromEveryTopicIsPinnedOldestFirst() throws {
        let entries = PinnedWaiting.entries(try payload()) { _ in nil }
        // the question of an earlier topic first; the row the phone cannot read is left out
        XCTAssertEqual(entries.map(\.message.id), ["m2", "m1", "m3", "m4", "m5"])
        XCTAssertEqual(entries.map(\.item.kind), ["question", "approval", "proposal", "request", "request"])
        XCTAssertEqual(entries.first?.threadId, "old")
        // only the approval is drawn by the approval dock, on its own thread
        XCTAssertEqual(entries.compactMap(\.approval).map(\.requestId), ["r1"])
        XCTAssertEqual(entries.compactMap(\.approval).first?.threadId, "main")
    }

    func testEachItemIsSkippedOnTheRouteOfItsCard() throws {
        let entries = PinnedWaiting.entries(try payload()) { _ in nil }
        XCTAssertEqual(entries.map { PinnedWaiting.skipRoute($0, botId: "b1") }, [
            .respond(threadId: "old", requestId: "q1", behavior: "answer"),
            .respond(threadId: "main", requestId: "r1", behavior: "deny"),
            .proposal(botId: "b1", proposalId: "p1"),
            .handled(botId: "b1", threadId: "main", messageId: "m4"),
            .handled(botId: "b1", threadId: "main", messageId: "m5"),
        ])
    }

    /// A skip moves the pinned card to the next item, for each kind: the
    /// skipped item's card folds where the phone holds it, it leaves the
    /// pinned list at once, and the item after it moves into its place.
    func testASkipMovesThePinnedCardToTheNextItemForEachKind() throws {
        let list = try payload()
        let all = PinnedWaiting.entries(list) { _ in nil }
        for (position, entry) in all.enumerated() {
            var transcripts: [String: [Message]] = ["main": [], "old": []]
            transcripts[entry.threadId] = [WaitingCardSkip.skipped(entry.message)]
            let after = PinnedWaiting.entries(list) { transcripts[$0] }
            XCTAssertFalse(after.contains { $0.id == entry.id }, "\(entry.item.kind) still pinned after its skip")
            XCTAssertEqual(after.count, all.count - 1)
            let index = PinnedWaiting.index(after, key: entry.id, at: position)
            let expected = position + 1 < all.count ? all[position + 1].id : all[position - 1].id
            XCTAssertEqual(after[index].id, expected, "after a skip of the \(entry.item.kind)")
        }
    }

    func testAnItemAnsweredInTheTranscriptIsSettledOnThePinnedCard() throws {
        let list = try payload()
        var answered = try XCTUnwrap(PinnedWaiting.entries(list) { _ in nil }.first { $0.item.kind == "approval" }).message
        answered.card?.answered = "allow"
        let entries = PinnedWaiting.entries(list) { $0 == "main" ? [answered] : nil }
        XCTAssertFalse(entries.contains { $0.message.id == "m1" })
        // the transcript's open copy is the one drawn
        let open = try XCTUnwrap(PinnedWaiting.entries(list) { _ in nil }.first { $0.message.id == "m2" }).message
        XCTAssertEqual(PinnedWaiting.entries(list) { $0 == "old" ? [open] : nil }.first?.message, open)
    }

    func testThePlaceStaysOnTheSameItemWhenAnotherLeaves() throws {
        let all = PinnedWaiting.entries(try payload()) { _ in nil }
        let rest = Array(all.dropFirst())
        XCTAssertEqual(rest[PinnedWaiting.index(rest, key: all[2].id, at: 2)].id, all[2].id)
        XCTAssertEqual(PinnedWaiting.index([], key: nil, at: 3), 0)
        XCTAssertEqual(PinnedWaiting.index(all, key: nil, at: 99), all.count - 1)
    }

    func testARoomTakesTheItemsOfItsOwnThread() throws {
        let scoped = PinnedWaiting.inThread(try payload(), threadId: "old")
        XCTAssertEqual(PinnedWaiting.entries(scoped) { _ in nil }.map(\.message.id), ["m2"])
    }

    func testOnlyFramesThatMayOpenOrCloseAnItemReadTheListAgain() throws {
        let card = try JSONDecoder().decode(Message.self, from: Data(#"{"id":"x","role":"bot","kind":"options","at":1,"card":{"title":"t","subtitle":"","options":[],"requestId":"r9"}}"#.utf8))
        let words = try JSONDecoder().decode(Message.self, from: Data(#"{"id":"y","role":"user","kind":"text","at":1,"text":"done"}"#.utf8))
        let reply = try JSONDecoder().decode(Message.self, from: Data(#"{"id":"z","role":"bot","kind":"text","at":1,"text":"ok"}"#.utf8))
        let threads: Set<String> = ["main", "task"]
        XCTAssertTrue(PinnedWaiting.changes(.message(threadId: "task", message: card), threads: threads, waiting: []))
        XCTAssertTrue(PinnedWaiting.changes(.messagePatch(threadId: "main", message: card), threads: threads, waiting: []))
        XCTAssertFalse(PinnedWaiting.changes(.message(threadId: "elsewhere", message: card), threads: threads, waiting: []))
        XCTAssertTrue(PinnedWaiting.changes(.message(threadId: "main", message: words), threads: threads, waiting: ["main"]))
        XCTAssertFalse(PinnedWaiting.changes(.message(threadId: "main", message: words), threads: threads, waiting: []))
        XCTAssertFalse(PinnedWaiting.changes(.message(threadId: "main", message: reply), threads: threads, waiting: ["main"]))
    }

    func testTheListIsAskedForOneBot() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [WaitingListStub.self]
        WaitingListStub.asked = []
        WaitingListStub.body = Data(payloadJSON.utf8)
        let client = CompanionClient(connection: Connection(name: "Test", host: "127.0.0.1", port: 8810), token: "t", session: URLSession(configuration: config))
        let read = try await client.waitingItems(botId: "b1")
        XCTAssertEqual(read.waiting.count, 6)
        XCTAssertEqual(PinnedWaiting.entries(read) { _ in nil }.count, 5)
        let url = try XCTUnwrap(WaitingListStub.asked.first)
        XCTAssertEqual(url.path, "/api/approvals")
        let query = Set(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? [])
        XCTAssertEqual(query, [URLQueryItem(name: "waiting", value: "1"), URLQueryItem(name: "botId", value: "b1")])
    }

    /// An older server or desktop relay: the route answers with no
    /// `waiting` key, or refuses the read. The pinned card keeps the
    /// approvals the phone already has, so one can still be answered.
    func testWithNoListTheTranscriptsPendingApprovalStaysPinned() async throws {
        let ask = try JSONDecoder().decode(Message.self, from: Data(#"{"id":"a1","role":"bot","kind":"options","at":7,"card":{"title":"t","subtitle":"ls","options":["Allow","Deny"],"requestId":"ra","tool":"Bash"}}"#.utf8))
        let fallback = ApprovalDockRules.pendingApprovals([ask])
        func pinned(_ payload: WaitingPayload?) -> [PinnedWaitingEntry] {
            PinnedWaiting.pinned(payload, fallback: fallback, botId: "b1", botName: "Ara", conversation: "main") { _ in nil }
        }

        // an answer with no `waiting` key (its Today rows only)
        let old = try JSONDecoder().decode(WaitingPayload.self, from: Data(#"{"pending":[],"history":[]}"#.utf8))
        XCTAssertFalse(old.served)
        XCTAssertEqual(pinned(old).compactMap(\.approval).map(\.requestId), ["ra"])
        XCTAssertEqual(pinned(old).first?.threadId, "main")

        // a refused read: nothing kept for the chat
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [WaitingListStub.self]
        WaitingListStub.status = 403
        WaitingListStub.body = Data(#"{"error":"not allowed"}"#.utf8)
        defer { WaitingListStub.status = 200 }
        let client = CompanionClient(connection: Connection(name: "Test", host: "127.0.0.1", port: 8810), token: "t", session: URLSession(configuration: config))
        do {
            _ = try await client.waitingItems(botId: "b1")
            XCTFail("a refused read must throw")
        } catch let APIError.status(code, _) {
            XCTAssertEqual(code, 403)
        }
        XCTAssertEqual(pinned(nil).compactMap(\.approval).map(\.requestId), ["ra"])

        // the server's list wins whenever it answers, even empty; a live
        // approval it does not carry yet is pinned after its items (#3615,
        // #3689: the conversation leaves it to the pinned card at once)
        let served = try JSONDecoder().decode(WaitingPayload.self, from: Data(#"{"pending":[],"waiting":[]}"#.utf8))
        XCTAssertTrue(served.served)
        XCTAssertEqual(pinned(served).compactMap(\.approval).map(\.requestId), ["ra"])
        XCTAssertEqual(pinned(try payload()).map(\.message.id), ["m2", "m1", "m3", "m4", "m5", "a1"])
        XCTAssertTrue(PinnedWaiting.pinned(served, fallback: [], botId: "b1", botName: "Ara", conversation: "main") { _ in nil }.isEmpty)
    }

    /// Each served item carries its own message: it is the one drawn.
    func testAServedItemsOwnMessageIsRead() throws {
        let json = #"{"pending":[],"waiting":[{"id":"q9","kind":"question","botId":"b1","botName":"Ara","threadId":"main","messageId":"m9","at":1,"title":"Pick","text":"Pick","options":["A"],"message":{"id":"m9","role":"bot","kind":"options","at":1,"card":{"title":"Pick","subtitle":"","options":["A"],"requestId":"q9"}}}]}"#
        let list = try JSONDecoder().decode(WaitingPayload.self, from: Data(json.utf8))
        XCTAssertEqual(PinnedWaiting.entries(list) { _ in nil }.map(\.message.id), ["m9"])
    }

    /// #4440: a routine run's form stayed pinned eleven hours with its text
    /// and no control. On the phone it is pinned as the standard question in
    /// words (the field and the skip the server allows), skipped on the route
    /// a question in words takes, and leaves once its widget is answered.
    func testARoutineFormIsPinnedAsAQuestionInWordsWithItsSkip() throws {
        let json = #"{"pending":[],"waiting":[{"id":"form:m7","kind":"form","botId":"b1","botName":"Ara","threadId":"main","messageId":"m7","at":1,"title":"Tonight's drafts","text":"Tonight's drafts\n\nPost selected or Skip tonight","options":[],"answerWith":"text","freeText":true,"skippable":true,"routineName":"Evening drafts","message":{"id":"m7","role":"bot","kind":"widget","at":1,"text":"Tonight's drafts","widget":{"v":1,"root":{"type":"Card","id":"n1","children":[]}}}}]}"#
        let list = try JSONDecoder().decode(WaitingPayload.self, from: Data(json.utf8))
        let entries = PinnedWaiting.entries(list) { _ in nil }
        XCTAssertEqual(entries.map(\.message.id), ["m7"])
        let card = try XCTUnwrap(entries.first?.wordsCard)
        XCTAssertEqual(card.items.map(\.text), ["Tonight's drafts\n\nPost selected or Skip tonight"])
        XCTAssertEqual(card.threadId, "main")
        XCTAssertEqual(card.routineName, "Evening drafts")
        XCTAssertTrue(card.isWaiting)
        XCTAssertEqual(PinnedWaiting.skipRoute(entries[0]), .handled(botId: "b1", threadId: "main", messageId: "m7"))
        // still not held: the form itself stays drawn at the run's row
        XCTAssertTrue(PinnedWaiting.heldIds(entries).isEmpty)
        // answered in its conversation: it leaves the pinned card
        let answered = #"{"id":"m7","role":"bot","kind":"widget","at":1,"text":"Tonight's drafts","widget":{"v":1,"root":{"type":"Card","id":"n1","children":[]},"settled":{"ref":"","label":"Post","tone":"submit","at":2}}}"#
        let settled = try JSONDecoder().decode(Message.self, from: Data(answered.utf8))
        XCTAssertTrue(PinnedWaiting.entries(list) { _ in [settled] }.isEmpty)
    }

    func testParallelLiveApprovalCanReuseAServedRequestAndMessageId() throws {
        let list = try payload()
        let main = try XCTUnwrap(PinnedWaiting.entries(list) { _ in nil }.compactMap(\.approval).first)
        var parallel = main
        parallel.threadId = "parallel"
        let extras = PinnedWaiting.unlisted(list, live: [main, parallel], conversation: "main") { _ in nil }
        XCTAssertEqual(extras.map(\.id), ["parallel:\(main.requestId)"])
    }

    func testGroupHeadsAreLocalToTheThread() throws {
        let sample = try XCTUnwrap(PinnedWaiting.entries(try payload()) { _ in nil }.first)
        func entry(_ thread: String, _ id: String, _ head: String? = nil) -> PinnedWaitingEntry {
            var item = sample.item
            item.threadId = thread
            item.id = id
            item.groupHead = head
            return PinnedWaitingEntry(item: item, message: sample.message)
        }
        let older = entry("A", "1", "2")
        let other = entry("B", "2")
        let groups = PinnedWaiting.grouped([older, entry("A", "2"), entry("B", "1"), other])
        XCTAssertEqual(groups.map(\.id), ["A:2", "B:1", "B:2"])
        XCTAssertEqual(groups.map { $0.folded.map(\.id) }, [["A:1"], [], []])
        XCTAssertEqual(PinnedWaiting.stillWaiting(groups, shown: ["A:2"]).map(\.id), ["A:1", "B:1", "B:2"])
        XCTAssertEqual(PinnedWaiting.grouped([older, other]).map(\.id), ["A:1", "B:2"])
    }

    /// The server's group mark folds the older card under the newer one.
    /// Opening the group shows it again. A mark that names nothing leaves the card listed.
    func testAGroupMarkFoldsTheOlderCardAndKeepsItReachable() throws {
        let json = #"""
        {"pending":[],"waiting":[
          {"id":"old","kind":"question","botId":"b1","botName":"Ara","threadId":"main","messageId":"m-old","at":1,"title":"Approve the invoice?","text":"Invoice 46","options":["Approve","Skip"],"groupHead":"new","message":{"id":"m-old","role":"bot","kind":"options","at":1,"card":{"title":"Question","subtitle":"Invoice 46","options":["Approve","Skip"],"requestId":"old"}}},
          {"id":"new","kind":"question","botId":"b1","botName":"Ara","threadId":"main","messageId":"m-new","at":2,"title":"Please approve the invoice?","text":"Invoice 46","options":["Approve","Skip"],"message":{"id":"m-new","role":"bot","kind":"options","at":2,"card":{"title":"Question","subtitle":"Invoice 46","options":["Approve","Skip"],"requestId":"new"}}},
          {"id":"lost","kind":"question","botId":"b1","botName":"Ara","threadId":"main","messageId":"m-lost","at":3,"title":"Other","text":"Other question","options":["Approve","Skip"],"groupHead":"missing","message":{"id":"m-lost","role":"bot","kind":"options","at":3,"card":{"title":"Question","subtitle":"","options":["Approve","Skip"],"requestId":"lost"}}}
        ]}
        """#
        let entries = PinnedWaiting.entries(try JSONDecoder().decode(WaitingPayload.self, from: Data(json.utf8))) { _ in nil }
        XCTAssertEqual(entries.map(\.item.id), ["new", "lost"])
        let head = try XCTUnwrap(entries.first { $0.item.id == "new" })
        XCTAssertEqual(head.folded.map(\.item.id), ["old"])
        XCTAssertEqual(PinnedWaiting.listed(entries, open: []).map(\.item.id), ["new", "lost"])
        XCTAssertEqual(PinnedWaiting.listed(entries, open: [head.id]).map(\.item.id), ["new", "old", "lost"])
        XCTAssertEqual(PinnedWaiting.reachable(entries).map(\.item.id), ["new", "old", "lost"])
        XCTAssertTrue(PinnedWaiting.heldIds(entries).contains("m-old"))
        XCTAssertTrue(PinnedWaiting.heldIds(entries).contains("m-new"))
        // The newer card is already on screen. The older one stays listed, on its own.
        // Visibility follows the thread and request, since ids repeat across topics.
        let aside = PinnedWaiting.stillWaiting(entries, shown: [head.id])
        XCTAssertEqual(aside.map(\.item.id), ["old", "lost"])
        XCTAssertTrue(aside.allSatisfy { $0.folded.isEmpty })
        // Neither card is on screen: they fold again, and a shown older card is not repeated under the newer one.
        let folded = PinnedWaiting.stillWaiting(entries, shown: [])
        XCTAssertEqual(folded.map(\.item.id), ["new", "lost"])
        XCTAssertEqual(folded.first { $0.item.id == "new" }?.folded.map(\.item.id), ["old"])
        let newerAlone = PinnedWaiting.stillWaiting(entries, shown: ["main:old"])
        XCTAssertEqual(newerAlone.map(\.item.id), ["new", "lost"])
        XCTAssertTrue(newerAlone.allSatisfy { $0.folded.isEmpty })
    }

    func testAToolNamedAfterAProductReadsAsASentence() {
        XCTAssertEqual(ApprovalToolAction.of(tool: "App Store Connect"), .useNamed("App Store Connect"))
        XCTAssertEqual(ApprovalToolAction.of(tool: "mcp__srv__list_sites"), .named("list sites"))
    }
}
