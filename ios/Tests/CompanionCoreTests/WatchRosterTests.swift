// The watch's bot list (#5128): the state and the last message of each row
// come from the phone's roster rules, never from a rule of the watch's own.
import XCTest
@testable import CompanionCore

final class WatchRosterTests: XCTestCase {
    func testStateFollowsThePhoneRowMark() {
        XCTAssertEqual(row(bot()).state, .standingBy)

        var working = bot()
        working.busy = true
        XCTAssertEqual(row(working).state, .working)

        var asks = bot()
        asks.activity = "waiting-on-you"
        XCTAssertEqual(row(asks).state, .cardToAnswer)
    }

    /// A card listed for the bot outranks its work, as on the phone.
    func testAPendingCardOutranksWork() {
        var working = bot()
        working.busy = true
        XCTAssertEqual(row(working, cardBots: ["pixel"]).state, .cardToAnswer)
        XCTAssertEqual(row(working, cardBots: ["someone-else"]).state, .working)
    }

    /// A teammate wait is painted busy on the wire; the phone shows it as a
    /// quiet wait, so the watch says the bot stands by.
    func testATeammateWaitIsNotWork() {
        var waits = bot()
        waits.busy = true
        waits.waitingOnTeammate = true
        XCTAssertEqual(row(waits).state, .standingBy)
    }

    func testPreviewIsTheBotsLastWordsNotAToolStep() {
        var question = Message(id: "1", role: .user, kind: .text, at: 1_000)
        question.text = "Status of the release?"
        var answer = Message(id: "2", role: .bot, kind: .text, at: 2_000)
        answer.text = "**Ready**: notes are written."
        var tool = Message(id: "3", role: .bot, kind: .activity, at: 3_000)
        tool.tool = ToolActivity(name: "read_file", ok: true)
        let rows = rows([bot()], messages: ["pixel-thread": [question, answer, tool]])
        XCTAssertEqual(rows.first?.preview, "Ready: notes are written.")
        XCTAssertEqual(rows.first?.lastAt, 3_000)
    }

    func testABotThatNeverSpokeHasNoPreviewNorTime() {
        let rows = rows([bot()], messages: [:])
        XCTAssertEqual(rows.first?.preview, "")
        XCTAssertNil(rows.first?.lastAt)
    }

    func testRowsKeepTheGivenOrder() {
        var other = bot()
        other.id = "scout"
        other.threadId = "scout-thread"
        XCTAssertEqual(rows([other, bot()], messages: [:]).map(\.id), ["scout", "pixel"])
    }

    /// A personal computer records a principal as the owner and the watch
    /// session does not repeat that id. Those bots stay on the list. A
    /// hidden bot stays out, as on the phone. This is the regression where
    /// the home showed only the waiting inbox (#6474).
    func testAPrincipalOwnedBotStaysOnTheList() {
        var owned = bot()
        owned.ownerUserId = "pr_00000000-0000-4000-8000-0000000000aa"
        var hidden = bot()
        hidden.id = "quiet"
        hidden.threadId = "quiet-thread"
        hidden.hidden = true
        hidden.ownerUserId = "pr_00000000-0000-4000-8000-0000000000aa"
        var legacy = bot()
        legacy.id = "legacy"
        legacy.threadId = "legacy-thread"
        legacy.ownerUserId = "local-owner"
        XCTAssertEqual(WatchRoster.listed([owned, hidden, legacy]).map(\.id), ["pixel", "legacy"])
    }

    /// No session, a fleet that never answers, or an empty answer is a
    /// reason and a retry, not the waiting inbox. A list already shown
    /// stays up when a later refresh fails.
    func testAMissingRosterIsNotTheWaitingInbox() {
        XCTAssertEqual(WatchRoster.home(hasClient: false, loaded: false, failed: false, unreachable: false, count: 0), .notConnected)
        XCTAssertEqual(WatchRoster.home(hasClient: true, loaded: false, failed: false, unreachable: false, count: 0), .loading)
        XCTAssertEqual(WatchRoster.home(hasClient: true, loaded: false, failed: true, unreachable: true, count: 0), .serverUnreachable)
        XCTAssertEqual(WatchRoster.home(hasClient: true, loaded: false, failed: true, unreachable: false, count: 0), .couldNotLoad)
        XCTAssertEqual(WatchRoster.home(hasClient: true, loaded: true, failed: false, unreachable: false, count: 0), .noBot)
        XCTAssertEqual(WatchRoster.home(hasClient: true, loaded: true, failed: true, unreachable: true, count: 2), .roster)
        XCTAssertTrue(WatchRoster.serverUnreachable(APIError.transport("The network connection was lost.")))
        XCTAssertFalse(WatchRoster.serverUnreachable(APIError.transport("The computer sent something this app couldn't read.")))
        XCTAssertFalse(WatchRoster.serverUnreachable(APIError.status(code: 500, message: nil)))
    }

    /// #6827: a deck with a live page is the home while no bot is kept, and
    /// an empty deck (or a card whose sender is gone) leaves every other gate.
    func testALiveDeckIsTheHomeWithNoKeptBot() throws {
        XCTAssertEqual(WatchRoster.home(hasClient: true, loaded: true, failed: false, unreachable: false, count: 0, activeCards: 1), .roster)
        XCTAssertEqual(WatchRoster.home(hasClient: true, loaded: true, failed: false, unreachable: false, count: 0, activeCards: 0), .noBot)
        // Gates before the deck: a stack cannot answer for a missing session.
        XCTAssertEqual(WatchRoster.home(hasClient: false, loaded: false, failed: false, unreachable: false, count: 0, activeCards: 1), .notConnected)
        XCTAssertEqual(WatchRoster.home(hasClient: true, loaded: false, failed: false, unreachable: false, count: 0, activeCards: 1), .loading)

        let card = try XCTUnwrap(WatchDisplayCard(id: "c1", botId: "gone", template: .hero, title: "Kept card"))
        let hidden = try XCTUnwrap(WatchDisplayCard(id: "c2", botId: bot().id, template: .hero, title: "Hidden sender"))
        var bots = [bot()]
        bots[0].hidden = true
        let live = WatchDisplayPage.active(cards: [card, hidden], bots: bots, at: Date())
        XCTAssertEqual(live.count, 0)
        XCTAssertEqual(WatchRoster.home(hasClient: true, loaded: true, failed: false, unreachable: false, count: 0, activeCards: live.count), .noBot)
    }

    // MARK: - Helpers

    private func row(_ bot: Bot, cardBots: Set<String> = []) -> WatchBotRow {
        rows([bot], messages: [:], cardBots: cardBots)[0]
    }

    private func rows(_ bots: [Bot], messages: [String: [Message]], cardBots: Set<String> = []) -> [WatchBotRow] {
        var fleetBots = bots
        for index in fleetBots.indices { fleetBots[index].messages = messages[fleetBots[index].threadId] ?? [] }
        var state = CompanionState()
        state.hydrate(Fleet(bots: fleetBots, groups: []))
        return WatchRoster.rows(bots, transcripts: state, cardBots: cardBots)
    }

    private func bot() -> Bot {
        Bot(
            id: "pixel", threadId: "pixel-thread", name: "Pixel", title: "Designer",
            description: "", notifications: true, color: "blue", unread: false,
            modelSelection: ModelSelection(instanceId: "i", model: "m"), createdAt: 1
        )
    }
}
