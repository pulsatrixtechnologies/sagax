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

    // The first chat frame used to remove the whole page. Both layers must
    // overlap, including on the way back, even after a delayed first frame.
    func testFlightSharesTheSpringAndCrossfadeInBothDirections() {
        for frame in 0...40 {
            let elapsed = Double(frame) / 60
            let rise = WatchFlight(elapsed: elapsed, returning: false)
            let fall = WatchFlight(elapsed: elapsed, returning: true)
            XCTAssertEqual(rise.travel, WatchRise.progress(elapsed))
            XCTAssertEqual(fall.travel, 1 - rise.travel, accuracy: 0.0001)
            XCTAssertEqual(fall.chat, rise.page, accuracy: 0.0001)
            if frame > 0 && elapsed < 0.26 {
                XCTAssertGreaterThan(rise.chat, 0)
                XCTAssertGreaterThan(rise.page, 0)
            } else if elapsed >= 0.26 {
                XCTAssertEqual(rise.chat, 1)
            }
        }
        XCTAssertEqual(WatchFlight(elapsed: -1, returning: false), .resting)
        XCTAssertEqual(WatchFlight(elapsed: 1, returning: true), .resting)
    }

    // A time alone makes yesterday's last words look like today's.
    func testReplyTimeIncludesTheDayAcrossLocalMidnight() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let row = WatchBotRow(bot: bot("Scout"), state: .standingBy, preview: "", lastAt: nil,
                              spokenAt: 86_399_000)
        let today = row.replyTime(now: Date(timeIntervalSince1970: 86_399), calendar: calendar)
        let older = row.replyTime(now: Date(timeIntervalSince1970: 86_400), calendar: calendar)
        XCTAssertNotNil(today)
        XCTAssertNotEqual(today, older)
    }
}
