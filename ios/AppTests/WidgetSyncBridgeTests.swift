import CompanionCore
import XCTest
@testable import Sagax

/// What the bridge leaves in the widget file for a pinned widget, by session
/// status, by what the app holds in memory, and across an account switch.
@MainActor
final class WidgetSyncBridgeTests: XCTestCase {
    private var directory: URL!
    private var store: WidgetSnapshotStore!
    private let offline = Session.Status.offline("No answer")

    override func setUp() async throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        store = WidgetSnapshotStore(directory: directory)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: directory)
    }

    private func message(_ value: String, id: String = "pin") throws -> Message {
        let json = #"{"id":"\#(id)","role":"bot","kind":"widget","at":1000,"widget":{"v":1,"root":{"type":"ListView","children":[{"type":"ListViewItem","children":[{"type":"Text","value":"Wood"},{"type":"Text","value":"\#(value)"}]}]}}}"#
        return try JSONDecoder().decode(Message.self, from: Data(json.utf8))
    }

    /// One bot whose pinned widget shows `value`.
    private func state(_ value: String, onBot: Bool = true) throws -> CompanionState {
        let demo = DemoServer()
        defer { demo.stop() }
        var bot = try XCTUnwrap(demo.fleet.bots.first)
        bot.tasks = nil
        bot.pinnedMessageId = "pin"
        bot.pinnedWidget = onBot ? try message(value) : nil
        var state = CompanionState()
        state.bots = [bot]
        XCTAssertEqual(state.pinnedWidgets.first?.items.first?.value, onBot ? value : nil)
        return state
    }

    /// The file already holds 970 for the first account.
    private func bridgeOverHeldFile() throws -> WidgetSyncBridge {
        var held = WidgetSnapshot.empty(connectionID: "first")
        held.pins = try state("970").pinnedWidgets
        try store.write(held)
        return WidgetSyncBridge(store: store)
    }

    private func values() -> [String]? { store.read()?.pins?.compactMap { $0.items.first?.value } }

    func testOfflineLaunchWithEmptyMemoryKeepsTheFile() throws {
        try bridgeOverHeldFile().flush(CompanionState(), connectionID: "first", status: offline)
        XCTAssertEqual(values(), ["970"])
        XCTAssertEqual(store.read()?.pinRefreshFailed, true)
    }

    func testConnectingLaunchWithEmptyMemoryKeepsTheFile() throws {
        try bridgeOverHeldFile().flush(CompanionState(), connectionID: "first", status: .connecting)
        XCTAssertEqual(values(), ["970"])
    }

    func testOfflineLaunchWithAnOlderRosterKeepsTheFile() throws {
        try bridgeOverHeldFile().flush(state("840"), connectionID: "first", status: offline)
        XCTAssertEqual(values(), ["970"])
    }

    func testReconnectingWithOlderMemoryKeepsTheFile() throws {
        try bridgeOverHeldFile().flush(state("840"), connectionID: "first", status: .connecting)
        XCTAssertEqual(values(), ["970"])
    }

    /// The roster cache keeps the end of a transcript, so a pin further back
    /// that the bot does not carry itself is missing from the restored state.
    func testOfflineLaunchKeepsAPinTheRosterCacheDropped() throws {
        var live = try state("970", onBot: false)
        let thread = try XCTUnwrap(live.bots.first).threadId
        live.messages[thread] = try [message("970")] + (0..<RosterCache.keptMessages).map { try message("1", id: "later-\($0)") }
        XCTAssertEqual(live.pinnedWidgets.count, 1)
        let restored = RosterCache(state: live, token: "token").state()
        XCTAssertEqual(restored.bots.count, 1)
        XCTAssertTrue(restored.pinnedWidgets.isEmpty)
        try bridgeOverHeldFile().flush(restored, connectionID: "first", status: offline)
        XCTAssertEqual(values(), ["970"])
    }

    func testOfflineSwitchShowsTheNewAccountsHeldPins() throws {
        let bridge = try bridgeOverHeldFile()
        bridge.accountChanged(to: "second")
        XCTAssertNil(store.read())
        bridge.flush(try state("420"), connectionID: "second", status: offline)
        XCTAssertEqual(store.read()?.connectionID, "second")
        XCTAssertEqual(values(), ["420"])
        // from then on it is a file like any other
        bridge.flush(CompanionState(), connectionID: "second", status: .connecting)
        XCTAssertEqual(values(), ["420"])
    }

    func testSwitchNeverShowsThePreviousAccountsPins() throws {
        let bridge = try bridgeOverHeldFile()
        // even when the previous file is still there
        bridge.flush(CompanionState(), connectionID: "second", status: .connecting)
        XCTAssertEqual(store.read()?.connectionID, "second")
        XCTAssertNil(values())
        let switched = try bridgeOverHeldFile()
        switched.accountChanged(to: "second")
        switched.flush(CompanionState(), connectionID: "second", status: offline)
        XCTAssertEqual(store.read()?.connectionID, "second")
        XCTAssertEqual(values() ?? [], [])
    }

    func testLiveSessionReplacesAndClears() throws {
        let bridge = try bridgeOverHeldFile()
        bridge.flush(try state("980"), connectionID: "first", status: .live)
        XCTAssertEqual(values(), ["980"])
        bridge.flush(CompanionState(), connectionID: "first", status: .live)
        XCTAssertEqual(values() ?? [], [])
    }
}
