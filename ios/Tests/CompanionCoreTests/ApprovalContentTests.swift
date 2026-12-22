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

    /// The line above the fold is left out where it repeats what runs, so the
    /// folded card writes it whole: not on one cut line, and without a tap.
    func testBothFoldsWriteWhatRunsWholeWhileClosed() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        for (file, name, block) in [
            ("App/Cards/ApprovalReceiptViews.swift", "struct PhoneApprovalFold", "Text(text)"),
            ("App/Desktop/DesktopTranscript.swift", "struct DesktopApprovalFold", "DesktopApprovalBlock(text: text"),
        ] {
            let source = try String(contentsOf: root.appendingPathComponent(file), encoding: .utf8)
            let start = try XCTUnwrap(source.range(of: name))
            let end = source.range(of: "\n}\n", range: start.upperBound..<source.endIndex)?.upperBound ?? source.endIndex
            let fold = String(source[start.lowerBound..<end])
            let written = try XCTUnwrap(fold.range(of: block), "\(name) writes the text")
            let opened = try XCTUnwrap(fold.range(of: "if open"), "\(name) still folds the rest")
            XCTAssertTrue(written.lowerBound < opened.lowerBound, "\(name) writes it outside the fold")
            XCTAssertFalse(fold.contains(".lineLimit(1)"), "\(name) never cuts it to one line")
        }
    }
}
