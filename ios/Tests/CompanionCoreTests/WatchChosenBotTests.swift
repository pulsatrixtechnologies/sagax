// The watch's chosen bot (#5648, M-20261128-254): one kept selection; every
// later screen talks to that bot. Pure resolve rules before any view.
import XCTest
@testable import CompanionCore

final class WatchChosenBotTests: XCTestCase {
    func testStorageKeyIsStable() {
        XCTAssertEqual(WatchChosenBot.storageKey, "watch.chosenBotId")
    }

    func testResolveFindsTheStoredBotAmongRows() {
        let rows = [row("scout"), row("pixel"), row("ember")]
        XCTAssertEqual(WatchChosenBot.resolve(storedId: "pixel", rows: rows)?.id, "pixel")
        XCTAssertEqual(WatchChosenBot.resolve(storedId: "pixel", rows: rows)?.bot.name, "Pixel")
    }

    func testResolveIsNilWhenNothingIsStored() {
        XCTAssertNil(WatchChosenBot.resolve(storedId: nil, rows: [row("pixel")]))
        XCTAssertNil(WatchChosenBot.resolve(storedId: "", rows: [row("pixel")]))
    }

    func testResolveIsNilWhenTheStoredBotLeft() {
        let rows = [row("scout"), row("ember")]
        XCTAssertNil(WatchChosenBot.resolve(storedId: "pixel", rows: rows))
    }

    /// A missing bot clears the kept id so the picker shows again.
    func testRetainedIdClearsWhenTheBotIsGone() {
        XCTAssertEqual(WatchChosenBot.retainedId(storedId: "pixel", rows: [row("pixel"), row("scout")]), "pixel")
        XCTAssertNil(WatchChosenBot.retainedId(storedId: "pixel", rows: [row("scout")]))
        XCTAssertNil(WatchChosenBot.retainedId(storedId: nil, rows: [row("pixel")]))
        XCTAssertNil(WatchChosenBot.retainedId(storedId: "", rows: [row("pixel")]))
    }

    // MARK: - Helpers

    private func row(_ id: String) -> WatchBotRow {
        var bot = Bot(
            id: id, threadId: "\(id)-thread", name: id.capitalized, title: "Role",
            description: "", notifications: true, color: "blue", unread: false,
            modelSelection: ModelSelection(instanceId: "i", model: "m"), createdAt: 1
        )
        bot.mainThreadId = "\(id)-thread"
        return WatchBotRow(bot: bot, state: .standingBy, preview: "", lastAt: nil)
    }
}
