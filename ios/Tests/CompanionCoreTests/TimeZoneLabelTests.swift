import XCTest
@testable import CompanionCore

final class TimeZoneLabelTests: XCTestCase {
    private let english = Locale(identifier: "en_US")

    func testEasternHasAHumanName() {
        XCTAssertEqual(TimeZoneLabel.human("America/Toronto", locale: english), "Eastern Time")
        XCTAssertEqual(TimeZoneLabel.human("America/New_York", locale: english), "Eastern Time")
    }

    func testAFrenchReaderGetsTheFrenchName() {
        XCTAssertEqual(TimeZoneLabel.human("America/Toronto", locale: Locale(identifier: "fr_CA")), "Heure de l’Est")
    }

    func testUtcAndUnknown() {
        XCTAssertEqual(TimeZoneLabel.human("UTC", locale: english), "UTC")
        XCTAssertEqual(TimeZoneLabel.human("Nowhere/Land_X", locale: english), "Nowhere/Land X")
    }

    func testDetailedKeepsTheId() {
        XCTAssertEqual(TimeZoneLabel.detailed("America/Toronto", locale: english), "Eastern Time (America/Toronto)")
    }
}
