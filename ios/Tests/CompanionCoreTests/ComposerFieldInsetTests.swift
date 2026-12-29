import CoreGraphics
import XCTest
@testable import CompanionCore

/// With every button of the message bar hidden, the placeholder started on
/// the capsule's rounded edge (#10680).
final class ComposerFieldInsetTests: XCTestCase {
    func testABareFieldKeepsItsWordsOffTheCapsuleEdge() {
        XCTAssertEqual(ComposerFieldInset.leading(base: 0, buttonsBeforeField: 0), ComposerFieldInset.bareLeading)
        XCTAssertEqual(ComposerFieldInset.leading(base: 4, buttonsBeforeField: 0), ComposerFieldInset.bareLeading)
    }

    func testAButtonBeforeTheFieldKeepsTheFieldOwnInset() {
        XCTAssertEqual(ComposerFieldInset.leading(base: 0, buttonsBeforeField: 1), 0)
        XCTAssertEqual(ComposerFieldInset.leading(base: 8, buttonsBeforeField: 2), 8)
    }
}
