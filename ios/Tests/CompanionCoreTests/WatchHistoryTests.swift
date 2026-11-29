// The watch's past conversations (#5651): earlier stream segments of the
// chosen bot, never the live home. Pure rows before any view.
import XCTest
@testable import CompanionCore

final class WatchHistoryTests: XCTestCase {
    func testRowsAreEarlierSegmentsNewestFirstExcludingHome() {
        let tasks = [
            BotTask(threadId: "a", title: "First chat", createdAt: 1_000),
            BotTask(threadId: "b", title: "Second chat", createdAt: 2_000),
            BotTask(threadId: "c", title: "Live home", createdAt: 3_000),
        ]
        let rows = WatchHistory.rows(tasks: tasks, before: "c")
        XCTAssertEqual(rows.map(\.threadId), ["b", "a"])
        XCTAssertEqual(rows.map(\.title), ["Second chat", "First chat"])
        XCTAssertEqual(rows.map(\.createdAt), [2_000, 1_000])
        XCTAssertEqual(rows.map(\.id), ["b", "a"])
    }

    func testRowsAreEmptyWhenThereIsOnlyHome() {
        let tasks = [BotTask(threadId: "home", title: "Only", createdAt: 1)]
        XCTAssertTrue(WatchHistory.rows(tasks: tasks, before: "home").isEmpty)
        XCTAssertTrue(WatchHistory.rows(tasks: nil, before: "home").isEmpty)
        XCTAssertTrue(WatchHistory.rows(tasks: [], before: "home").isEmpty)
    }

    func testRowsSkipNonSegmentsBesideTheStream() {
        var run = BotTask(threadId: "run", title: "Routine", createdAt: 1_500)
        run.routineRunId = "r1"
        var hidden = BotTask(threadId: "hid", title: "Hidden", createdAt: 1_600)
        hidden.hidden = true
        let tasks = [
            BotTask(threadId: "a", title: "Past", createdAt: 1_000),
            run,
            hidden,
            BotTask(threadId: "home", title: "Now", createdAt: 2_000),
        ]
        XCTAssertEqual(WatchHistory.rows(tasks: tasks, before: "home").map(\.threadId), ["a"])
    }

    func testEmptyTitleUsesUntitledThread() {
        let tasks = [
            BotTask(threadId: "a", title: "  ", createdAt: 1),
            BotTask(threadId: "home", title: "Now", createdAt: 2),
        ]
        XCTAssertEqual(WatchHistory.rows(tasks: tasks, before: "home").first?.title, "Untitled thread")
    }

    func testRowsOfBotUsesSingleStreamHome() {
        var bot = Bot(
            id: "pixel", threadId: "c", name: "Pixel", title: "Designer",
            description: "", notifications: true, color: "purple", unread: false,
            modelSelection: ModelSelection(instanceId: "i", model: "m"), createdAt: 1,
            tasks: [
                BotTask(threadId: "a", title: "Welcome", createdAt: 1),
                BotTask(threadId: "b", title: "Icons", createdAt: 2),
                BotTask(threadId: "c", title: "Onboarding", createdAt: 3),
            ]
        )
        bot.mainThreadId = nil
        XCTAssertEqual(WatchHistory.rows(of: bot).map(\.threadId), ["b", "a"])
        // Server home wins when it is a segment: earlier than that home.
        bot.mainThreadId = "b"
        XCTAssertEqual(WatchHistory.rows(of: bot).map(\.threadId), ["a"])
    }

    /// The History fixtures stay capturable, in both screens: the demo Pixel
    /// keeps past conversations, and the one `-watch-demo history-open` opens
    /// is a past thread, never the live home (#5651).
    func testTheDemoPixelKeepsAPastConversationToOpen() async throws {
        let server = DemoServer(chunkDelay: 0)
        defer { server.stop() }
        let fleet = try await server.makeClient().fleet()
        guard let pixel = fleet.bots.first(where: { $0.id == "demo-pixel" }) else {
            return XCTFail("the demo fixture lost its Pixel bot")
        }
        let rows = WatchHistory.rows(of: pixel)
        XCTAssertEqual(rows.map(\.threadId), ["demo-thread-pixel-icons", "demo-thread-pixel-welcome"])
        XCTAssertEqual(rows.first?.threadId, "demo-thread-pixel-icons")
        XCTAssertNotEqual(rows.first?.threadId, SingleStream.home(of: pixel))
    }
}
