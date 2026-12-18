// #8178 on the iPad (DesktopDecisionModelSettings in DesktopSettingsSections.swift):
// the three "Coming soon" rows drew outside the card's rules: their own top
// hairline (theme.hairline at 0.4) and .padding(.vertical, 8), while the job
// rows above them draw no rule and .padding(.bottom, 8). The Coming soon rows
// are rows of the card now: the same rules and spacing as the job switches
// beside them, on iPad as on the web.
import Foundation
import XCTest
@testable import CompanionCore

final class FastDecisionsCardIPadTests: XCTestCase {
    private let root = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private func source(_ path: String) throws -> String {
        try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
    }

    private func slice(_ text: String, from start: String, to end: String) throws -> String {
        let from = try XCTUnwrap(text.range(of: start), "\(start) is in the file")
        let rest = text[from.upperBound...]
        let to = rest.range(of: end)?.lowerBound ?? rest.endIndex
        return String(text[from.lowerBound..<to])
    }

    /// The Coming soon rows of the iPad card share the job rows' rules and
    /// spacing: no top hairline of their own, .padding(.bottom, 8) like the
    /// rows above them.
    func testTheComingSoonRowsShareTheJobRowsRulesAndSpacing() throws {
        let card = try source("App/Desktop/DesktopSettingsSections.swift")
        let jobs = try slice(card, from: "DesktopSwitch(isOn: enabled && routing", to: "ForEach([Text(\"Browser clicks\")")
        let comingSoon = try slice(card, from: "ForEach([Text(\"Browser clicks\")", to: ".opacity(0.5)")

        XCTAssertTrue(jobs.contains(".padding(.bottom, 8)"), "the job rows above space .padding(.bottom, 8)")
        XCTAssertFalse(comingSoon.contains("theme.hairline"), "the Coming soon rows draw no top hairline of their own")
        XCTAssertFalse(comingSoon.contains(".padding(.vertical, 8)"), "the rows do not space wider than the job rows")
        XCTAssertTrue(comingSoon.contains(".padding(.bottom, 8)"), "the Coming soon rows carry the job rows' spacing")
        XCTAssertTrue(comingSoon.contains("DesktopBadge(text: Text(\"Coming soon\"))"), "the rows still say Coming soon")
    }
}