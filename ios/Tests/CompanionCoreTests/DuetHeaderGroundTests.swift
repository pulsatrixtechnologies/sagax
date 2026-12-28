import XCTest
@testable import CompanionCore

/// The ground over the top of Duet's conversation [D-20261222-032]: no word
/// of the thread shows behind the bot's round nor between the header's
/// controls, and the thread comes back right under them.
final class DuetHeaderGroundTests: XCTestCase {
    /// Duet's own header: 70 points, the bot's round stands down to 68, the
    /// menu and the capsule down to 58.
    private let header: CGFloat = 70
    private let roundEnd: CGFloat = 68

    func testTheGroundIsWholeBehindTheRoundAndTheControls() {
        for y in stride(from: CGFloat(-62), through: roundEnd, by: 1) {
            XCTAssertEqual(DuetHeaderGround.ground(at: y, header: header), 1, "\(y) points under the safe area")
        }
        XCTAssertEqual(DuetHeaderGround.ground(at: header, header: header), 1, "whole down to the header's lower edge")
    }

    func testTheThreadComesBackUnderTheHeader() {
        var last = 1.0
        for y in stride(from: header, through: header + DuetHeaderGround.tail, by: 0.5) {
            let ground = DuetHeaderGround.ground(at: y, header: header)
            XCTAssertLessThanOrEqual(ground, last, "the ground only thins on the way down (\(y))")
            last = ground
        }
        XCTAssertEqual(DuetHeaderGround.ground(at: header + DuetHeaderGround.tail, header: header), 0)
        // a row at rest starts 12 points under the header: a light wash, as before
        XCTAssertLessThan(DuetHeaderGround.ground(at: header + 12, header: header), 0.3)
        XCTAssertEqual(DuetHeaderGround.ground(at: header + 40, header: header), 0)
    }

    func testTheStopsAreWholeDownToTheHeaderOnEveryPhone() {
        // the safe area's top: a phone with a home button, one with a notch, one with an island
        for top in [CGFloat(20), 47, 59, 62] {
            let stops = DuetHeaderGround.stops(top: top, header: header)
            let height = top + header + DuetHeaderGround.tail
            XCTAssertEqual(stops.first?.location, 0)
            XCTAssertEqual(stops.first?.ground, 1)
            XCTAssertEqual(stops[1].ground, 1)
            XCTAssertEqual(stops[1].location * height, top + header, accuracy: 0.001, "whole down to the header's lower edge")
            XCTAssertGreaterThanOrEqual(stops[1].location * height, top + roundEnd, "the round stands on whole ground")
            XCTAssertEqual(stops.last?.location ?? 0, 1, accuracy: 0.0001)
            XCTAssertEqual(stops.last?.ground, 0)
            let places = stops.map { $0.location }
            XCTAssertEqual(places, places.sorted(), "the stops go down the screen")
        }
    }

    func testAPushedConversationKeepsItsOwnHeaderOnWholeGround() {
        // the ordinary header of a conversation pushed over Duet: 56 points, its controls end at 50
        XCTAssertEqual(DuetHeaderGround.ground(at: 50, header: 56), 1)
        XCTAssertEqual(DuetHeaderGround.ground(at: 56, header: 56), 1)
        XCTAssertLessThan(DuetHeaderGround.ground(at: 60, header: 56), 1)
    }
}
