import CompanionCore
import XCTest
@testable import Sagax

final class PhoneTimerPresentationTests: XCTestCase {
    // Silent timer actions must not be reported under the generic alarms name.
    @MainActor func testTimerNotificationAndCard() throws {
        let data = Data(#"{"id":"r","tool":"alarms","botId":"wren","access":"write"}"#.utf8)
        var row = try JSONDecoder().decode(PhoneToolRequest.self, from: data)
        row.args = ["action": .string("start_timer")]
        XCTAssertEqual(PhoneToolWords.runName(.alarms, request: row), String(localized: "Timer"))
        let id = UUID().uuidString
        row.args = ["action": .string("cancel_timer"), "timerId": .string(id), "label": .string("Tea")]
        XCTAssertEqual(PhoneToolWords.runName(.alarms, request: row), String(localized: "Timer"))
        XCTAssertTrue(PhoneToolWords.what(row).contains(String(id.prefix(8))))
        XCTAssertFalse(PhoneToolWords.what(row).contains(id))
        XCTAssertEqual(PhoneToolDetails.fields(row).first?.value, "Tea")
        row.args["isAlarm"] = .bool(true)
        XCTAssertEqual(PhoneToolWords.runName(.alarms, request: row), PhoneToolWords.name(.alarms))
    }
}
