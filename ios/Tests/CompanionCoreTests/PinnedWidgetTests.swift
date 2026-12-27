import XCTest
@testable import CompanionCore

final class PinnedWidgetTests: XCTestCase {
    func testPinnedSnapshotsOnSeparateDevicesAndSharedDesktop() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let desktop = WidgetSnapshotStore(directory: directory.appendingPathComponent("desktop"))
        let phone = WidgetSnapshotStore(directory: directory.appendingPathComponent("phone"))
        func snapshot(_ account: String, value: String) throws -> WidgetSnapshot {
            let data = Data(#"{"id":"pin","role":"bot","kind":"widget","at":1000,"widget":{"v":1,"root":{"type":"ListView","children":[{"type":"ListViewItem","children":[{"type":"Text","value":"Wood"},{"type":"Text","value":"\#(value)"}]}]}}}"#.utf8)
            let message = try JSONDecoder().decode(Message.self, from: data)
            var result = WidgetSnapshot.empty(connectionID: account)
            result.pins = [try XCTUnwrap(PinnedWidgetContent(message: message, threadID: "shared", name: "Studio", color: "blue"))]
            return result
        }

        let second = try snapshot("second", value: "420")
        try phone.write(second)
        try desktop.write(snapshot("first", value: "840"))
        XCTAssertEqual(desktop.read()?.pins?.first?.items.first?.value, "840")
        try desktop.write(snapshot("first", value: "970"))
        XCTAssertEqual(desktop.read()?.pins?.first?.items.first?.value, "970")
        XCTAssertEqual(phone.read()?.pins, second.pins)
        try desktop.write(.empty(connectionID: "first"))
        XCTAssertNil(desktop.read()?.pins)
        XCTAssertEqual(phone.read()?.pins, second.pins)

        try desktop.write(snapshot("first", value: "970"))
        desktop.remove()
        XCTAssertNil(desktop.read())
        try desktop.write(second)
        XCTAssertEqual(desktop.read()?.connectionID, "second")
        XCTAssertEqual(desktop.read()?.pins, second.pins)
        XCTAssertNil(desktop.read()?.failedRefresh(for: "first"))
    }

    /// The desktop file is what a Mac widget reads. An update replaces it
    /// even before the session is live again, and a switch leaves only the
    /// account that is current. The phone's own file is never that write.
    func testMacDesktopReplacesContentOnUpdateAndAccountSwitch() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let desktop = WidgetSnapshotStore(directory: directory.appendingPathComponent("desktop"))
        let phone = WidgetSnapshotStore(directory: directory.appendingPathComponent("phone"))
        func pins(_ value: String) throws -> [PinnedWidgetContent] {
            let data = Data(#"{"id":"pin","role":"bot","kind":"widget","at":1000,"widget":{"v":1,"root":{"type":"ListView","children":[{"type":"ListViewItem","children":[{"type":"Text","value":"Wood"},{"type":"Text","value":"\#(value)"}]}]}}}"#.utf8)
            let message = try JSONDecoder().decode(Message.self, from: data)
            return [try XCTUnwrap(PinnedWidgetContent(message: message, threadID: "shared", name: "Studio", color: "blue"))]
        }

        let first = try pins("840")
        var held = WidgetSnapshot.empty(connectionID: "first")
        held.pins = first
        try desktop.write(held)
        let second = try pins("420")
        var phoneSnapshot = WidgetSnapshot.empty(connectionID: "second")
        phoneSnapshot.pins = second
        try phone.write(phoneSnapshot)

        let updated = try pins("970")
        held.pins = WidgetSnapshot.pinsShownOnDesktop(account: "first", current: updated, previous: desktop.read(), trustCurrent: false)
        try desktop.write(held)
        XCTAssertEqual(desktop.read()?.pins?.first?.items.first?.value, "970")
        XCTAssertEqual(phone.read()?.pins, second)

        // The file still belongs to the first account and memory still holds
        // its pins: the desktop must not publish them for the second account.
        XCTAssertNil(WidgetSnapshot.pinsShownOnDesktop(account: "second", current: first, previous: desktop.read(), trustCurrent: false))

        var switched = WidgetSnapshot.empty(connectionID: "second")
        switched.pins = WidgetSnapshot.pinsShownOnDesktop(account: "second", current: second, previous: nil, trustCurrent: false)
        try desktop.write(switched)
        XCTAssertEqual(desktop.read()?.connectionID, "second")
        XCTAssertEqual(desktop.read()?.pins, second)
        XCTAssertEqual(phone.read()?.connectionID, "second")
        XCTAssertEqual(phone.read()?.pins, second)

        switched.pins = WidgetSnapshot.pinsShownOnDesktop(account: "second", current: [], previous: desktop.read(), trustCurrent: false)
        try desktop.write(switched)
        XCTAssertNil(desktop.read()?.pins)
        XCTAssertEqual(desktop.read()?.connectionID, "second")
        XCTAssertEqual(phone.read()?.pins, second)

        // A live session publishes the account it is in, even over another file.
        XCTAssertEqual(
            WidgetSnapshot.pinsShownOnDesktop(account: "second", current: second, previous: held, trustCurrent: true),
            second
        )
    }

    func testReplaceRemoveSwitchAndFailure() throws {
        let data = Data(#"{"id":"pin","role":"bot","kind":"widget","at":1000,"text":"Wood 840","widget":{"v":1,"root":{"type":"ListView","children":[{"type":"ListViewItem","children":[{"type":"Text","value":"Wood"},{"type":"Text","value":"840"}]}]}}}"#.utf8)
        let message = try JSONDecoder().decode(Message.self, from: data)
        XCTAssertTrue(MessageActionRules.canPinList(message))
        XCTAssertFalse(MessageActionRules.canQuote(message))
        XCTAssertEqual(PinnedPreview.resolve("pin", in: [message], fallbackName: nil)?.text, "Wood 840")
        let card = try XCTUnwrap(PinnedWidgetContent(message: message, threadID: "thread", name: "Studio", color: "blue"))
        XCTAssertEqual(card.items.first?.label, "Wood")
        XCTAssertEqual(card.items.first?.value, "840")
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        XCTAssertEqual(card.timeLabel(locale: Locale(identifier: "fr_CA"), calendar: calendar), "0 h 00")
        var snapshot = WidgetSnapshot.empty(connectionID: "first")
        snapshot.pins = [card]
        let url = try XCTUnwrap(Bundle.module.url(forResource: "updates-fleet", withExtension: "json", subdirectory: "Fixtures")
            ?? Bundle.module.url(forResource: "updates-fleet", withExtension: "json"))
        let fleet = try JSONDecoder().decode(Fleet.self, from: Data(contentsOf: url))
        var state = CompanionState()
        var bot = try XCTUnwrap(fleet.bots.first)
        bot.tasks = nil
        bot.pinnedMessageId = message.id
        bot.pinnedWidget = message
        // The pin is still a message on the wire, including in older caches
        // that have no pin at all. Changing a copy must leave the pin intact.
        let encoded = try JSONEncoder().encode(bot)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        XCTAssertEqual((object["pinnedWidget"] as? [String: Any])?["id"] as? String, message.id)
        var copy = try JSONDecoder().decode(Bot.self, from: encoded)
        XCTAssertEqual(copy.pinnedWidget, message)
        copy.pinnedWidget = nil
        XCTAssertEqual(bot.pinnedWidget, message)
        let cleared = try JSONEncoder().encode(copy)
        let unpinned = try XCTUnwrap(JSONSerialization.jsonObject(with: cleared) as? [String: Any])
        XCTAssertNil(unpinned["pinnedWidget"])
        XCTAssertNil(try JSONDecoder().decode(Bot.self, from: cleared).pinnedWidget)
        state.bots = [bot]
        XCTAssertEqual(state.pinnedWidgets.first?.items.first?.value, "840")
        let replacement = String(decoding: data, as: UTF8.self)
            .replacingOccurrences(of: "840", with: "970")
            .replacingOccurrences(of: #""v":1"#, with: #""v":1,"updatedAt":3000"#)
        let next = try JSONDecoder().decode(Message.self, from: Data(replacement.utf8))
        state.apply(.messagePatch(threadId: bot.threadId, message: next))
        XCTAssertEqual(state.pinnedWidgets.first?.items.first?.value, "970")
        XCTAssertEqual(state.pinnedWidgets.first?.date, Date(timeIntervalSince1970: 3))
        state.apply(.messageRemoved(threadId: bot.threadId, messageId: message.id))
        XCTAssertTrue(state.pinnedWidgets.isEmpty)
        state.hydrate(fleet)
        XCTAssertTrue(state.pinnedWidgets.isEmpty)
        XCTAssertEqual(snapshot.removingRow(answeredInThread: "other").pins, [card])
        XCTAssertEqual(snapshot.failedRefresh(for: "first")?.pins, [card])
        XCTAssertEqual(snapshot.failedRefresh(for: "first")?.pins?.first?.date, Date(timeIntervalSince1970: 1))
        XCTAssertNil(snapshot.failedRefresh(for: "second"))
        XCTAssertNil(WidgetSnapshot.empty(connectionID: "second").pins)
        var layout = UILayout()
        layout.toggle(.pinnedWidget, "pinHeader")
        layout.move(.pinnedWidget, "pinSecond", beside: "pinFirst")
        XCTAssertEqual(layout.visible(.pinnedWidget), ["pinSecond", "pinFirst", "pinRetry"])
    }
}
