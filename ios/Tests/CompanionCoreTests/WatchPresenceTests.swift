import XCTest
@testable import CompanionCore

final class WatchPresenceTests: XCTestCase {
    private func bot(_ id: String) -> Bot {
        Bot(id: id, threadId: id, name: id, title: "", description: "", notifications: true,
            color: "blue", unread: false, modelSelection: ModelSelection(instanceId: "i", model: "m"), createdAt: 1)
    }

    func testLiveStateTakesPrecedenceOverRestingExpression() {
        var owl = bot("Atlas")
        func pose(_ state: WatchBotState = .standingBy) -> OwlState {
            WatchBotRow(bot: owl, state: state, preview: "", lastAt: nil).pose
        }
        XCTAssertEqual(pose(), .idle)
        owl.mascotExpression = "sleeping"
        XCTAssertEqual(pose(), .sleepy)
        owl.unread = true
        XCTAssertEqual(pose(), .success)
        owl.waitingOnTeammate = true
        XCTAssertEqual(pose(), .thinking)
        owl.waitingOnTeammate = false
        XCTAssertEqual(pose(.working), .working)
        XCTAssertEqual(pose(.cardToAnswer), .alert)
    }

    func testPagesPreserveFleetOrderAndSelectionAcrossRefresh() {
        var hidden = bot("Hidden")
        hidden.hidden = true
        let rows = WatchRoster.rows(WatchRoster.listed([bot("Scout"), hidden, bot("Atlas")]),
                                    transcripts: CompanionState(), cardBots: [])
        XCTAssertEqual(rows.map(\.id), ["Scout", "Atlas"])
        XCTAssertEqual(WatchRoster.page(in: rows, current: "Scout", kept: "Atlas"), "Scout")
        XCTAssertEqual(WatchRoster.page(in: rows, current: nil, kept: "Atlas"), "Atlas")
        XCTAssertEqual(WatchRoster.page(in: rows, current: "Hidden", kept: ""), "Scout")
        XCTAssertNil(WatchRoster.page(in: [], current: "Scout", kept: "Atlas"))
    }

    func testLastWordsAndClockIgnoreLaterUserAndToolEvents() {
        var owl = bot("Scout")
        var answer = Message(id: "a", role: .bot, kind: .text, at: 1000)
        answer.text = "**Ready**"
        var question = Message(id: "b", role: .user, kind: .text, at: 2000)
        question.text = "Again?"
        owl.messages = [answer, question, Message(id: "c", role: .bot, kind: .activity, at: 3000)]
        var state = CompanionState()
        state.hydrate(Fleet(bots: [owl], groups: []))
        let row = WatchRoster.rows([owl], transcripts: state, cardBots: []).first
        XCTAssertEqual(row?.lastWords, "Ready")
        XCTAssertEqual(row?.spokenAt, 1000)
    }

    func testRiseOvershootsThenSettlesAtTheHeader() {
        XCTAssertEqual(WatchRise.progress(-0.1), 0)
        XCTAssertEqual(WatchRise.progress(0.271 * 0.62), 1.163, accuracy: 0.001)
        XCTAssertEqual(WatchRise.progress(0.538 * 0.62), 0.974, accuracy: 0.001)
        XCTAssertEqual(WatchRise.progress(0.62), 1)
        XCTAssertEqual(WatchRise.progress(1), 1)
    }

    func testMoreKeepsEveryActionAndRespectsCallAvailability() {
        XCTAssertEqual(WatchMore.actions(callAvailable: true), [.listen, .call, .history, .waiting, .changeBot])
        XCTAssertEqual(WatchMore.actions(callAvailable: false), [.listen, .history, .waiting, .changeBot])
    }
}
