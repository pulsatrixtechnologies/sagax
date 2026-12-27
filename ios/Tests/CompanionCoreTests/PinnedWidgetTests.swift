import XCTest
@testable import CompanionCore

final class PinnedWidgetTests: XCTestCase {
    func testReplaceRemoveSwitchAndFailure() throws {
        let data = Data(#"{"id":"pin","role":"bot","kind":"widget","at":1000,"widget":{"v":1,"root":{"type":"ListView","children":[{"type":"ListViewItem","children":[{"type":"Text","value":"Wood"},{"type":"Text","value":"840"}]}]}}}"#.utf8)
        let message = try JSONDecoder().decode(Message.self, from: data)
        let card = try XCTUnwrap(PinnedWidgetContent(message: message, threadID: "thread", name: "Studio", color: "blue"))
        XCTAssertEqual(card.items.first?.label, "Wood")
        XCTAssertEqual(card.items.first?.value, "840")
        var snapshot = WidgetSnapshot.empty(connectionID: "first")
        snapshot.pins = [card]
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
