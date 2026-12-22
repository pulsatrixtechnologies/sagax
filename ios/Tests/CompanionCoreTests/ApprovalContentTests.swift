import XCTest
@testable import CompanionCore

final class ApprovalContentTests: XCTestCase {
    private let en = Locale(identifier: "en_US")
    private let fr = Locale(identifier: "fr_CA")

    func testTheClockOnlyUnderAnHour() {
        XCTAssertEqual(ApprovalContent.timeLeft(seconds: 65, locale: en), "1:05")
        XCTAssertEqual(ApprovalContent.timeLeft(seconds: 3599, locale: en), "59:59")
    }

    func testALongerDelayIsSaidInWords() {
        XCTAssertEqual(ApprovalContent.timeLeft(seconds: 3600, locale: en), "1 hour")
        XCTAssertEqual(ApprovalContent.timeLeft(seconds: 47 * 3600, locale: en), "47 hours")
        XCTAssertEqual(ApprovalContent.timeLeft(seconds: 7 * 86_400 - 1, locale: en), "7 days")
        XCTAssertEqual(ApprovalContent.timeLeft(seconds: 2 * 86_400 + 20 * 3600, locale: en), "2 days")
        XCTAssertTrue(ApprovalContent.timeLeft(seconds: 7 * 86_400, locale: fr).hasSuffix("jours"))
    }

    func testALineIsLeftOutOnlyWhereItRepeats() {
        XCTAssertTrue(ApprovalContent.saysAgain("ls -la", "ls -la"))
        XCTAssertTrue(ApprovalContent.saysAgain("echo aaa…", "echo aaaaaaaa"))
        XCTAssertTrue(ApprovalContent.saysAgain("printf one printf two", "printf one\nprintf  two"))
        XCTAssertFalse(ApprovalContent.saysAgain("Runs an action.", "ls -la"))
        XCTAssertFalse(ApprovalContent.saysAgain("ls -la", nil))
    }
}
