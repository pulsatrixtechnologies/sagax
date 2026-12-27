import CoreGraphics
import XCTest
@testable import CompanionCore

/// A short conversation on a tall phone opened with its last rows under the
/// message bar. The reference layout and Duet already lay the thread at the
/// foot of its room. The ordinary layouts did not (#10908).
final class ShortTranscriptRoomTests: XCTestCase {
    func testEveryPhoneLayoutPinsAShortTranscriptToTheFootOfItsRoom() {
        for layout in PhoneLayout.allCases {
            XCTAssertTrue(
                ShortTranscriptRoom.pinsToFoot(layout: layout, onPhone: true, viewportHeight: 700),
                layout.rawValue
            )
        }
    }

    func testADesktopColumnAndAnUnmeasuredRoomStayWithTheScrollView() {
        XCTAssertFalse(ShortTranscriptRoom.pinsToFoot(layout: .ordinary, onPhone: false, viewportHeight: 700))
        XCTAssertFalse(ShortTranscriptRoom.pinsToFoot(layout: .duet, onPhone: true, viewportHeight: 0))
    }

    func testTheRoomIsWhatTheScrollViewKeepsUnderTheHeader() {
        XCTAssertEqual(
            ShortTranscriptRoom.height(viewport: 800, header: 56, confidentialBand: 20, underHeader: 8),
            716
        )
        XCTAssertEqual(
            ShortTranscriptRoom.height(viewport: 40, header: 56, confidentialBand: 0, underHeader: 0),
            0
        )
    }
}
