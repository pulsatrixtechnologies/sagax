import XCTest
@testable import CompanionCore

final class DuetPlaceListsTests: XCTestCase {
    private func page(_ id: String, _ title: String, thread: String, at: Double) throws -> PublishedPageSummary {
        try JSONDecoder().decode(PublishedPageSummary.self, from: JSONSerialization.data(withJSONObject: [
            "id": id, "title": title, "threadId": thread, "updatedAt": at,
        ]))
    }

    private func bot(_ id: String, _ computer: String? = nil) -> Bot {
        var bot = Bot(id: id, threadId: "t-\(id)", name: id.capitalized, title: "", description: "", notifications: true, color: "cyan",
                      unread: false, modelSelection: ModelSelection(instanceId: "engine", model: "default"), createdAt: 0)
        bot.computer = computer
        return bot
    }

    private func bridge(_ rows: [[String: Any]]) throws -> PersonDesktopBridge {
        try JSONDecoder().decode(PersonDesktopBridge.self, from: JSONSerialization.data(withJSONObject: ["connected": true, "desktops": rows]))
    }

    // MARK: Pages

    func testPagesListsDeliveriesOfTheseConversationsNewestFirst() throws {
        let files = [
            ThreadFile(id: "a", source: .attachment, name: "Été.md", at: 10, threadId: "open"),
            ThreadFile(id: "a", source: .attachment, name: "Été.md", at: 10, threadId: "open"),
            ThreadFile(id: "b", source: .written, name: "draft.md", at: 90, threadId: "open"),
            ThreadFile(id: "c", source: .link, name: "plan.png", at: 30, threadId: "child"),
        ]
        let pages = [try page("page-one-1", "Board", thread: "child", at: 20), try page("page-two-2", "Elsewhere", thread: "other", at: 99)]
        let entries = DuetPageList.entries(files: files, pages: pages, threads: ["open", "child"])
        XCTAssertEqual(entries.map(\.orderName), ["plan.png", "Board", "Été.md"])
        XCTAssertEqual(DuetPageList.kinds(in: entries), [.page, .document, .image])
        XCTAssertEqual(DuetPageList.shown(entries, kind: .page, search: "", sort: .recent).map(\.orderName), ["Board"])
        XCTAssertEqual(DuetPageList.shown(entries, kind: nil, search: " ete ", sort: .recent).map(\.orderName), ["Été.md"])
        XCTAssertEqual(DuetPageList.shown(entries, kind: nil, search: "", sort: .name).map(\.orderName), ["Board", "Été.md", "plan.png"])
    }

    func testDeleteAndShareAreOfferedOnlyWhereTheServerAllowsThem() throws {
        func page(_ extra: [String: Any]) throws -> PublishedPageSummary {
            try JSONDecoder().decode(PublishedPageSummary.self, from: JSONSerialization.data(
                withJSONObject: ["id": "page-one-1", "title": "Board", "threadId": "open"].merging(extra) { _, new in new }))
        }
        let own = try page([:])
        XCTAssertTrue(PublishedPagesRules.isMine(own))
        XCTAssertTrue(PublishedPagesRules.canDelete(own))
        let shared = try page(["sharedBy": "Ada", "canRemove": false])
        XCTAssertFalse(PublishedPagesRules.isMine(shared), "someone else shared it")
        XCTAssertFalse(PublishedPagesRules.canDelete(shared), "a delete the server refuses is not offered")
        XCTAssertFalse(PublishedPagesRules.canDelete(try page(["sharedBy": "Ada"])), "an older server says nothing: not offered")
        XCTAssertTrue(PublishedPagesRules.canDelete(try page(["sharedBy": "Ada", "canRemove": true])), "the server lets this person remove it")
    }

    func testARefusedConversationDoesNotMakeTheListPartial() {
        XCTAssertFalse(DuetPageList.leavesListIncomplete(APIError.status(code: 403, message: nil)), "another person's conversation")
        XCTAssertFalse(DuetPageList.leavesListIncomplete(APIError.status(code: 404, message: "No such thread.")), "a deleted conversation")
        XCTAssertTrue(DuetPageList.leavesListIncomplete(APIError.status(code: 500, message: nil)))
        XCTAssertTrue(DuetPageList.leavesListIncomplete(APIError.transport("offline")))
        XCTAssertTrue(DuetPageList.leavesListIncomplete(CancellationError()))
    }

    // MARK: Computer

    func testAPairedComputerHoldsEveryBotButTheCloudOnes() {
        let bots = [bot("scout"), bot("forge", "local"), bot("nimbus", "cloud")]
        let idle = DuetComputerList.computers(.init(primary: "scout", bots: bots, working: [], serverName: "Studio", connected: true, organization: false))
        XCTAssertEqual(idle.map(\.id), ["server", "bot:nimbus"])
        XCTAssertEqual(idle.map(\.state), [.ready, .ready])
        XCTAssertEqual(idle[0].place, .bot("scout"))

        let busy = DuetComputerList.computers(.init(primary: "scout", bots: bots, working: ["forge"], serverName: "Studio", connected: true, organization: false))
        XCTAssertEqual(busy[0].place, .bot("forge"), "the screen of the bot at work there")
        XCTAssertEqual(busy[0].workers, ["Forge"])
        XCTAssertEqual(DuetComputerList.rows(busy, .working).map(\.id), ["server"])
    }

    func testALostServerPausesEveryRow() {
        let rows = DuetComputerList.computers(.init(primary: "scout", bots: [bot("scout")], working: ["scout"], serverName: "Studio", connected: false, organization: false))
        XCTAssertEqual(rows.map(\.state), [.paused])
        XCTAssertEqual(rows[0].workers, [])
    }

    func testAnOrganizationListsItsCloudAndThePersonsComputers() throws {
        let desks = try bridge([
            ["id": "old", "name": "Air", "online": false, "lastSeenAt": 1_700_000_000],
            ["id": "mini", "name": "Mini", "online": true, "lastSeenAt": 1_700_000_000_000, "capabilities": ["localVm": false]],
            ["id": "tower", "name": "Tower", "online": true, "lastSeenAt": 1_700_000_100_000, "capabilities": ["localVm": true]],
        ])
        let rows = DuetComputerList.computers(.init(primary: "scout", bots: [bot("scout"), bot("forge", "vm")], working: ["scout", "forge"],
                                                    serverName: "Org", connected: true, organization: true, bridge: desks))
        XCTAssertEqual(rows.map(\.id), ["cloud", "desktop:tower", "desktop:mini", "desktop:old"])
        XCTAssertEqual(rows.map(\.state), [.working, .working, .ready, .paused])
        XCTAssertEqual(rows.map(\.workers), [["Scout"], ["Forge"], [], []])
        XCTAssertEqual(rows.map(\.hasScreen), [true, true, false, false])
        XCTAssertEqual(rows[3].lastSeenAt, 1_700_000_000_000, "seconds read as milliseconds")
    }

    func testRemoteComputersKeepWhatTheServerSaysOfThem() {
        let host = RemoteHostPlace(hostId: "h_1", label: "Server room", state: "enrolled", attached: false)
        let open = RemoteSessionView(id: "s1", code: "123", state: "connected", hostname: "Reception")
        let rows = DuetComputerList.computers(.init(primary: "scout", bots: [], working: [], serverName: "Studio", connected: true, organization: false, hosts: [host], support: [open]))
        XCTAssertEqual(rows.map(\.place), [.host("h_1", attached: false), .support(open)])
        XCTAssertEqual(rows.map(\.state), [.ready, .working])
    }

    func testOnlyABotsUnansweredWorkAsks() {
        let scout = Chat.bot(bot("scout")), forge = Chat.bot(bot("forge"))
        let updates = [ChatUpdate(chat: scout, kind: .needsYou, line: "Publish?", card: nil), ChatUpdate(chat: forge, kind: .toReview, line: "Done", card: nil)]
        let asks = DuetComputerList.asks(updates)
        XCTAssertEqual(asks.map(\.botId), ["scout"])
        let aside = Set(asks.map(\.id))
        XCTAssertEqual(DuetComputerList.asks(updates, aside: aside), [])
        XCTAssertEqual(DuetComputerList.turns(updates).map(\.botId), ["forge"], "finished work waits to be read")
        let turns = DuetComputerList.turns(updates, aside: aside)
        XCTAssertEqual(turns.map(\.botId), ["scout", "forge"], "a question set aside stays on the page")
        XCTAssertEqual(turns.map(\.finished), [false, true])
    }

    // MARK: Customize

    func testEveryPartOfBothPlacesHidesAndMoves() {
        for zone in [UILayout.Zone.duetPages, .duetPagesTools, .duetComputer, .duetPlaceParts] {
            var layout = UILayout()
            for id in zone.items { layout.toggle(zone, id) }
            XCTAssertEqual(layout.visible(zone), [], zone.rawValue)
        }
        var layout = UILayout()
        layout.move(.duetPages, "pagesTemplates", beside: "pagesCreate")
        XCTAssertEqual(layout.visible(.duetPages).first, "pagesTemplates")
        XCTAssertFalse(UILayout.Zone.duetPlaceParts.ordered)
    }
}
