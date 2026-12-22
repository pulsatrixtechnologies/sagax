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
        XCTAssertFalse(ApprovalContent.saysAgain("git push", "git push --force"), "a start not marked as cut")
    }

    /// The line above the fold is left out where it repeats what runs, so the
    /// folded card writes it whole: not on one cut line, and without a tap.
    func testBothFoldsWriteWhatRunsWholeWhileClosed() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        for (file, name, block) in [
            ("App/Cards/ApprovalReceiptViews.swift", "struct PhoneApprovalFold", "ApprovalTextScroll("),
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

    /// Twelve lines on a block that draws eight: the card says the text goes
    /// on until its last line is in view.
    func testTheTextGoesOnUntilItsEndIsInView() {
        XCTAssertTrue(ApprovalContent.goesOn(height: 234, shown: 138, scrolled: 0))
        XCTAssertTrue(ApprovalContent.goesOn(height: 234, shown: 138, scrolled: 80))
        XCTAssertFalse(ApprovalContent.goesOn(height: 234, shown: 138, scrolled: 96))
        XCTAssertFalse(ApprovalContent.goesOn(height: 138, shown: 138, scrolled: 0))
        XCTAssertFalse(ApprovalContent.goesOn(height: 0, shown: 0, scrolled: 0), "not measured yet")
    }

    /// Each tap moves one view down, a line kept in sight, and stops at the end.
    func testTheNextPartReachesTheEndWithoutSkipping() {
        var scrolled: CGFloat = 0
        var taps = 0
        while ApprovalContent.goesOn(height: 1000, shown: 100, scrolled: scrolled), taps < 50 {
            let next = ApprovalContent.nextPart(height: 1000, shown: 100, scrolled: scrolled) * 900
            XCTAssertGreaterThan(next, scrolled)
            XCTAssertLessThanOrEqual(next - scrolled, 80.001, "no line is jumped over")
            scrolled = next
            taps += 1
        }
        XCTAssertEqual(scrolled, 900, accuracy: 1)
        XCTAssertEqual(ApprovalContent.nextPart(height: 80, shown: 100, scrolled: 0), 1)
    }

    /// Both closed cards write what runs on the scroll that says it goes on,
    /// in words, on screen and to VoiceOver; the other cards keep their block.
    func testBothFoldsSayThatALongTextGoesOn() throws {
        let app = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("App")
        func source(_ file: String) throws -> String { try String(contentsOf: app.appendingPathComponent(file), encoding: .utf8) }
        let scroll = try source("Cards/ApprovalTextScroll.swift")
        XCTAssertTrue(scroll.contains("Text(\"Text continues below\")"))
        XCTAssertTrue(scroll.contains(".accessibilityHint("), "the text itself says it to VoiceOver")
        XCTAssertTrue(scroll.contains("ApprovalContent.goesOn("))
        let desktop = try source("Desktop/DesktopTranscript.swift")
        XCTAssertTrue(desktop.contains("DesktopApprovalBlock(text: text, size: 12, theme: theme, saysMore: true)"))
        XCTAssertTrue(desktop.contains("DesktopApprovalBlock(text: detail, size: 12.5, theme: theme)"))
        let catalog = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(try source("Localizable.xcstrings").utf8)) as? [String: Any])
        let entry = (catalog["strings"] as? [String: Any])?["Text continues below"] as? [String: Any]
        XCTAssertNotNil((entry?["localizations"] as? [String: Any])?["fr"])
    }
}
