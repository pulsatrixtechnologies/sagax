// #5695: the phone divides a Heavy run's experts out of the bot's mascot like
// the desktop does (D-20261126-022 "La division remplace l'orbite",
// D-20261126-037). CompanionCore HeavyDivisionSim is the port of the desktop's
// src/lib/heavy-division.ts, so it must reach the same pile from the same
// script: the same waits, the same pinch, the same tight row of experts.
import Foundation
import XCTest
@testable import CompanionCore

final class HeavyDivisionSimTests: XCTestCase {
    /// The row's avatar size, the desktop's 22 px.
    private let size = 22.0

    private func repoFile(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
    }

    /// Step the sim as a 60 fps clock would, until the motion lands or time runs out.
    @discardableResult private func settle(_ sim: HeavyDivisionSim, seconds: Double = 12) -> Double {
        var elapsed = 0.0
        while sim.busy, elapsed < seconds {
            sim.advance(1 / 60)
            elapsed += 1 / 60
        }
        return elapsed
    }

    func testTheGeometryIsTheMockUpScaledToTheRow() {
        let geometry = divisionGeometry(size)
        XCTAssertEqual(geometry.radius, 11, accuracy: 0.0001)
        XCTAssertEqual(geometry.x0, 11, accuracy: 0.0001)
        // one unit of the mock-up: its cell radius of 10 at the row's radius of 11
        XCTAssertEqual(geometry.unit, 1.1, accuracy: 0.0001)
        // room for a whole daughter between two cells dividing (21 units)
        XCTAssertEqual(geometry.spread, 23.1, accuracy: 0.0001)
        // and the row's tight pile: the avatars overlap by 6 of their 22
        XCTAssertEqual(geometry.stack, size * 16 / 22, accuracy: 0.0001)
        XCTAssertEqual(divisionGeometry(20).radius, 10, accuracy: 0.0001, "the mock-up drew a cell of radius 10 in its 20 px avatar")
    }

    func testNoExpertIsTheBotAloneInItsOwnBody() {
        let sim = HeavyDivisionSim(size: size, rest: 0, random: { 0.5 })
        XCTAssertEqual(sim.cells.count, 1)
        XCTAssertEqual(sim.cells[0].x, 11, accuracy: 0.0001)
        XCTAssertEqual(sim.cells[0].r, 11, accuracy: 0.0001)
        XCTAssertEqual(sim.cells[0].expert, -1, "the bot is nobody's cell yet")
        XCTAssertEqual(sim.cells[0].tint, 0, accuracy: 0.0001, "it wears its own body")
        XCTAssertFalse(sim.busy)
        XCTAssertTrue(sim.untinted)
        XCTAssertEqual(sim.width(), size, accuracy: 0.0001)
    }

    func testThreeExpertsComeOutOfOneCellInTheirOwnPile() {
        let sim = HeavyDivisionSim(size: size, rest: 0, random: { 0.5 })
        sim.setCount(3)
        XCTAssertTrue(sim.busy, "the division is under way")
        // mid-division the row has made room: the drawing is wider than one avatar
        for _ in 0..<90 { sim.advance(1 / 60) }
        XCTAssertTrue(sim.melt > 0.5, "the cells have melted into one membrane")
        XCTAssertTrue(sim.width() > size + 10, "the row opened up for the daughters")
        settle(sim)
        XCTAssertFalse(sim.busy, "the division lands and its clock can stop")
        XCTAssertEqual(sim.cells.count, 3)
        let cells = sim.ordered()
        XCTAssertEqual(cells.map(\.expert), [0, 1, 2], "left to right is the order of the pile")
        for (index, cell) in cells.enumerated() {
            XCTAssertEqual(cell.x, 11 + Double(index) * size * 16 / 22, accuracy: 0.0001, "the pile sits tight")
            XCTAssertEqual(cell.r, 11, accuracy: 0.0001)
            XCTAssertEqual(cell.face, 1, accuracy: 0.0001, "each daughter got its eyes back")
            XCTAssertEqual(cell.tint, 1, accuracy: 0.0001, "each cell took its place")
        }
        XCTAssertFalse(sim.untinted, "no cell wears the bot's own body any more: the membrane is gone")
    }

    func testSeveralCellsDivideAtOnceWhenManyAreNeeded() {
        let sim = HeavyDivisionSim(size: size, rest: 0, random: { 0.5 })
        sim.setCount(4)
        // the rounds of division, each one watched: at some point two cells divide together
        var widest = 0.0
        for _ in 0..<240 { widest = max(widest, sim.width()); sim.advance(1 / 60) }
        settle(sim)
        XCTAssertEqual(sim.cells.count, 4)
        XCTAssertTrue(widest > 60, "the row opened up for more than one daughter at a time, got \(widest)")
        XCTAssertEqual(sim.ordered().last?.x ?? 0, 11 + 3 * size * 16 / 22, accuracy: 0.0001)
    }

    func testThePileClosesUpWhenAnExpertLeaves() {
        let sim = HeavyDivisionSim(size: size, rest: 3, random: { 0.5 })
        XCTAssertEqual(sim.cells.count, 3, "a run seen before starts as the pile")
        XCTAssertFalse(sim.busy)
        sim.setCount(2)
        settle(sim)
        XCTAssertEqual(sim.cells.count, 2, "the last cell left and the pile closed up")
        XCTAssertEqual(sim.ordered().map(\.expert), [0, 1])
        XCTAssertEqual(sim.ordered().last?.x ?? 0, 11 + size * 16 / 22, accuracy: 0.0001)
    }

    func testThePileDividesAgainWhenTheTeamGrows() {
        let sim = HeavyDivisionSim(size: size, rest: 2, random: { 0.5 })
        sim.setCount(3)
        for _ in 0..<40 { sim.advance(1 / 60) }
        XCTAssertTrue(sim.untinted, "the pile goes back to the bot's own body before it divides again")
        settle(sim)
        XCTAssertEqual(sim.cells.count, 3)
        XCTAssertEqual(sim.ordered().map(\.tint), [1, 1, 1])
    }

    func testReducedMotionLandsWhereItWasGoing() {
        let sim = HeavyDivisionSim(size: size, rest: 0, reduced: true, random: { 0.5 })
        sim.setCount(3)
        sim.advance(0)
        XCTAssertFalse(sim.busy, "nothing travels, so nothing keeps the clock running")
        XCTAssertEqual(sim.cells.count, 3, "the pile is there at once")
        XCTAssertEqual(sim.ordered().last?.x ?? 0, 11 + 2 * size * 16 / 22, accuracy: 0.0001)
        XCTAssertEqual(sim.melt, 0, accuracy: 0.0001, "no membrane to blur")
    }

    func testALateFrameNeverThrowsACell() {
        let sim = HeavyDivisionSim(size: size, rest: 0, random: { 0.5 })
        sim.setCount(8)
        // one long frame in the middle of a division: the springs take it in short steps
        for _ in 0..<30 { sim.advance(1 / 60) }
        sim.advance(4)
        settle(sim)
        XCTAssertEqual(sim.cells.count, 8)
        XCTAssertTrue(sim.ordered().allSatisfy { $0.r > 0 && $0.r < size }, "no cell was thrown out of its radius")
    }

    func testTheScriptAndThePinchAreTheDesktopsOwnNumbers() throws {
        let desktop = try repoFile("src/lib/heavy-division.ts")
        let phone = try repoFile("ios/Sources/CompanionCore/HeavyDivisionSim.swift")
        // the waits, in milliseconds, and the one speed that stretches them
        XCTAssertEqual(HeavyDivisionSim.speed, 1.25)
        XCTAssertTrue(desktop.contains("DIVISION_SPEED = 1.25"), "the desktop's speed moved")
        // the mock-up's lengths the daughters are pinched by
        for number in ["280", "220", "380", "420", "480"] {
            XCTAssertTrue(desktop.contains("yield \(number)"), "the desktop's script changed its \(number) ms wait")
            XCTAssertTrue(phone.contains(number), "the phone's port lost the \(number) ms wait")
        }
        for number in ["4 * unit", "3.4 * unit", "7.6 * unit", "9.2 * unit", "8.6 * unit", "21 * unit"] {
            let key = number == "21 * unit" ? number : number.replacingOccurrences(of: " unit", with: " geometry.unit")
            XCTAssertTrue(desktop.contains(number), "the desktop's \(number) changed")
            XCTAssertTrue(phone.contains(key), "the phone's port lost \(key)")
        }
        XCTAssertTrue(desktop.contains("16 / 22"), "the pile's overlap moved")
        XCTAssertTrue(phone.contains("16.0 / 22.0"), "the phone's port lost the pile's overlap")
    }
}
