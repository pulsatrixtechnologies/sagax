// #5695, review of PR #5767 (D-20261129-061: the phone matches the desktop to
// the pixel): how the phone paints each cell of a Heavy run's division is the
// desktop's draw() in src/components/HeavyDivision.tsx, as numbers
// (CompanionCore HeavyDivisionPaint), which HeavyDivisionView.swift draws.
// These checks hold the three drawing faults the review found: the eyes thrown
// off their cell, the cells drawn whole over the membrane, and a black halo
// around each cell on the Black and Dim skins. HeavyDivisionSimTests holds the
// motion.
import CoreGraphics
import Foundation
import XCTest
@testable import CompanionCore

final class HeavyDivisionPaintTests: XCTestCase {
    /// The phone's row avatar, 22 pt (the desktop's 22 px).
    private let size = 22.0
    private let half = 11.0
    /// A body in the engine's 0..100 box, its eyes a little above its middle.
    private let body = DivisionBody(centre: CGPoint(x: 50, y: 50), span: 84, eyeCentre: CGPoint(x: 50, y: 45))

    private func repoFile(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
    }

    private func paint(x: Double = 11, r: Double = 11, face: Double = 1, tint: Double = 1, failed: Bool = false,
                       shaded: Bool = false, alive: Bool = false, seconds: Double = 0, phase: Double = 0,
                       hasMaterial: Bool = false, isExpert: Bool = false, melt: Double = 0) -> DivisionCellPaint {
        HeavyDivisionPaint.cell(x: x, r: r, face: face, tint: tint, phase: phase, failed: failed, shaded: shaded,
                                alive: alive, seconds: seconds, size: size, body: body,
                                hasMaterial: hasMaterial, isExpert: isExpert, melt: melt)
    }

    // MARK: - (1) the eyes stay in their cell

    func testTheEyesCloseTowardTheirMiddleInsideTheCell() {
        let cell = paint(face: 0.5)
        let k = (size / 84 * half) / half
        // an eye's point of the body's box, half closed toward the eyes' middle, then placed with the cell
        let eye = CGPoint(x: 40, y: 45).applying(cell.eyes)
        XCTAssertEqual(eye.x, half + (45 - 50) * k, accuracy: 0.0001)
        XCTAssertEqual(eye.y, half + (45 - 50) * k, accuracy: 0.0001)
        // the eyes' middle never moves as they close: it is where the cell puts it
        let middle = body.eyeCentre.applying(cell.eyes)
        let placed = body.eyeCentre.applying(cell.at)
        XCTAssertEqual(middle.x, placed.x, accuracy: 0.0001)
        XCTAssertEqual(middle.y, placed.y, accuracy: 0.0001)
        // the order the review found (the cell first, then the eyes' scale in the row's points) throws them out of the row
        let local = CGAffineTransform(translationX: -50, y: -45).concatenating(CGAffineTransform(scaleX: 0.5, y: 0.5))
            .concatenating(CGAffineTransform(translationX: 50, y: 45))
        let wrong = CGPoint(x: 40, y: 45).applying(cell.at.concatenating(local))
        XCTAssertTrue(wrong.y > size, "the old order is the one that put the eyes at the cats' feet, got \(wrong)")
    }

    func testNoEyeEverLeavesItsCellWhileItClosesOrBlinks() {
        // the eyes' corners in the body's box, around their middle
        let corners = [CGPoint(x: 34, y: 38), CGPoint(x: 66, y: 38), CGPoint(x: 34, y: 52), CGPoint(x: 66, y: 52)]
        // three cells of the pile, the eyes from closed to open, still and blinking (seconds where sin(0.9 t) > 0.985)
        for x in [half, half + size * 16 / 22, half + 2 * size * 16 / 22] {
            for face in stride(from: 0.05, through: 1.0, by: 0.05) {
                for (alive, seconds) in [(false, 0.0), (true, 1.9)] {
                    let cell = paint(x: x, face: face, alive: alive, seconds: seconds)
                    for corner in corners {
                        let point = corner.applying(cell.eyes)
                        XCTAssertTrue(point.x > x - half && point.x < x + half, "an eye left its cell sideways at face \(face): \(point)")
                        XCTAssertTrue(point.y > 0 && point.y < size, "an eye left the row at face \(face): \(point)")
                    }
                }
            }
        }
    }

    // MARK: - (2) one silhouette, then the cells

    func testTheMembraneAndTheCellCrossFadeByItsTint() {
        for tint in [0.0, 0.25, 0.5, 0.75, 1.0] {
            let cell = paint(tint: tint)
            XCTAssertEqual(cell.solid, tint, accuracy: 0.0001, "the ring and the body come in at the cell's tint")
            XCTAssertEqual(cell.membrane, 1 - tint, accuracy: 0.0001, "the bot's own body leaves at 1 - tint")
        }
    }

    func testWhileTheCellsDivideNoRingCutsTheMembrane() {
        // a real division: while it runs every cell is still the bot's own body, so no ring is painted between them
        let sim = HeavyDivisionSim(size: size, rest: 0, random: { 0.5 })
        sim.setCount(3)
        var sawTwo = false
        for _ in 0..<120 {
            sim.advance(1 / 60)
            let cells = sim.ordered()
            if cells.count >= 2 { sawTwo = true }
            for cell in cells where cell.expert < 0 {
                let painted = paint(x: cell.x, r: cell.r, face: cell.face, tint: cell.tint)
                XCTAssertEqual(painted.solid, 0, accuracy: 0.0001, "a dividing cell draws no ring over its sister")
                XCTAssertEqual(painted.membrane, 1, accuracy: 0.0001, "it is the membrane alone")
            }
        }
        XCTAssertTrue(sawTwo, "the cell divided")
        while sim.busy { sim.advance(1 / 60) }
        for cell in sim.ordered() {
            let painted = paint(x: cell.x, r: cell.r, face: cell.face, tint: cell.tint)
            XCTAssertEqual(painted.solid, 1, accuracy: 0.0001, "each expert of the pile is its whole cell, ring and body")
            XCTAssertEqual(painted.membrane, 0, accuracy: 0.0001)
        }
    }

    func testAFailedExpertDimsItsBodyAndEyesNeverItsRing() {
        let cell = paint(face: 0.8, tint: 1, failed: true, shaded: true)
        XCTAssertEqual(cell.solid, 1, accuracy: 0.0001, "its ring still cuts it out of its neighbour")
        XCTAssertEqual(cell.fill, 0.45, accuracy: 0.0001, "the desktop's HEAVY_FAILED_OPACITY on its body")
        XCTAssertEqual(cell.eyesOpacity, 0.8 * 0.45, accuracy: 0.0001)
        XCTAssertEqual(cell.shade, 1 * 0.45, accuracy: 0.0001)
        XCTAssertEqual(paint(tint: 1).fill, 1, accuracy: 0.0001)
    }

    func testOnlyAMaterialShadesTheFlatCells() {
        XCTAssertEqual(paint(face: 1, tint: 0.3, shaded: false).shade, 0, "a flat bot, whatever its skin, has no volume in its cells")
        XCTAssertEqual(paint(face: 1, tint: 0.3, shaded: true).shade, 0.9, accuracy: 0.0001, "max(tint, face × 0.9)")
        XCTAssertEqual(paint(face: 0, tint: 0.6, shaded: true).shade, 0.6, accuracy: 0.0001)
    }

    func testMaterialStillYieldsToTheMembraneAsTheBotDivides() {
        let start = paint(tint: 0, shaded: true, hasMaterial: true)
        XCTAssertEqual(start.ownMaterial, 1)
        XCTAssertEqual(start.membrane, 0)
        XCTAssertEqual(start.shade, 0)
        XCTAssertEqual(start.eyesOpacity, 0)

        let merge = paint(tint: 0, shaded: true, hasMaterial: true, melt: 0.75)
        XCTAssertEqual(merge.ownMaterial, 0.25)
        XCTAssertEqual(merge.membrane, 0.75)
        XCTAssertFalse(merge.expertMaterial)
    }

    func testExpertMaterialFollowsTheRingTintAndKeepsFailureOpacity() {
        let expert = paint(tint: 0.75, failed: true, shaded: true, hasMaterial: true, isExpert: true)
        XCTAssertTrue(expert.expertMaterial)
        XCTAssertEqual(expert.ownMaterial, 0)
        XCTAssertEqual(expert.membrane, 0.25)
        XCTAssertEqual(expert.solid, 0.75)
        XCTAssertEqual(expert.fill, 0.45)
        XCTAssertEqual(expert.eyesOpacity, 0.25 * 0.45)
    }

    // MARK: - (3) the ring is the transcript's ground

    func testTheRingIsCutInTheTranscriptsGroundNotTheSystemBlack() throws {
        // the transcript draws on the skin's bg (ChatView's chatBackground); on Black and Dim that is not the system's #000
        XCTAssertEqual(SkinPalette.black.bg, SkinColor(0x141414))
        XCTAssertNotEqual(SkinPalette.black.bg, SkinColor(0x000000))
        XCTAssertEqual(SkinPalette.dim.bg, SkinColor(0x1C1C1E))
        let chat = try repoFile("ios/App/Desktop/DesktopChat.swift")
        XCTAssertTrue(chat.contains("Theme.bg.skinTexture("), "the phone's transcript ground moved: the ring must follow it")
        let view = try repoFile("ios/App/Features/Chat/HeavyDivisionView.swift")
        XCTAssertTrue(view.contains("static var surface: Color { Theme.bg }"), "the cells are cut out of the transcript's ground")
        XCTAssertFalse(view.contains("systemBackground"), "never the system's black: a halo around every cell on Black and Dim")
    }

    // MARK: - the view draws these numbers, and they are the desktop's

    func testTheViewPaintsEveryCellFromThesePaints() throws {
        let view = try repoFile("ios/App/Features/Chat/HeavyDivisionView.swift")
        XCTAssertTrue(view.contains("HeavyDivisionPaint.cell("), "the view reads each cell's paint")
        XCTAssertTrue(view.contains("eyes.transform = paint.eyes"), "the eyes are placed by the paint")
        XCTAssertTrue(view.contains("paint.eyes = paint.eyes.concatenating(origin)"),
                      "the padded Canvas translates the existing eye transform as a whole")
        XCTAssertTrue(view.contains("solid.opacity = paint.solid"), "the ring and the body come in at the tint, as one group")
        XCTAssertTrue(view.contains("paint.membrane"), "the membrane leaves at 1 - tint")
        XCTAssertTrue(view.contains(#"shaded: material != "flat","#), "only a material shades the cells, as on the desktop")
        XCTAssertFalse(view.contains("ShapeSkinLayers"), "a skin's layers never turn the volume on")
        // the body and the eyes are placed by the engine's matrices, the slice's first then the root's (ShapeEngineRenderer),
        // and a Path is moved by `applying`: `transform(_:)` returns a new shape and leaves the path where it was
        XCTAssertTrue(view.contains("path.applying(transform)"), "the division's paths are really moved")
        XCTAssertFalse(view.contains("moved.transform("), "a transform whose result is dropped draws the raw outline")
        XCTAssertTrue(view.contains("matrix.concatenating(frame.root)"), "the slice's matrix first, then the root's")
        XCTAssertFalse(view.contains("frame.root.concatenating(matrix)"), "never the root first")
    }

    func testTheNumbersAreTheDesktopsOwn() throws {
        let desktop = try repoFile("src/components/HeavyDivision.tsx")
        XCTAssertTrue(desktop.contains("const RING = 2;"))
        XCTAssertEqual(HeavyDivisionPaint.ring, 2)
        XCTAssertTrue(desktop.contains("const GOO = 0.21;"))
        XCTAssertEqual(HeavyDivisionPaint.goo, 0.21)
        // Both surfaces preserve fractional alpha across the merge edge.
        XCTAssertTrue(desktop.contains("0 0 0 24 -10"))
        XCTAssertEqual(HeavyDivisionPaint.membraneAlphaScale, 24)
        XCTAssertEqual(HeavyDivisionPaint.membraneAlphaBias, -10)
        // the solid group at the tint, the membrane at 1 - tint, the eyes inside the cell
        XCTAssertTrue(desktop.contains(#"made.solid.setAttribute("opacity", f2(cell.tint));"#))
        XCTAssertTrue(desktop.contains("(1 - cell.tint) * (1 - own)"))
        XCTAssertTrue(desktop.contains("`${at} translate(${f2(eyes.cx)} ${f2(eyes.cy)}) scale("))
        XCTAssertTrue(desktop.contains(#"const shaded = settings.material !== "flat";"#))
        XCTAssertTrue(desktop.contains(#"cx="34%" cy="26%" r="82%""#))
        XCTAssertTrue(desktop.contains("const sigma = sim.melt < 0.004 ? 0 : Math.round(sim.melt * GOO * (size / 2) * 100) / 100;"))
        XCTAssertEqual(HeavyDivisionPaint.blur(melt: 1, size: size), 0.21 * half, accuracy: 0.0001)
        XCTAssertEqual(HeavyDivisionPaint.blur(melt: 0.003, size: size), 0)
        // the ring: two points each side of the outline at the row's scale
        XCTAssertEqual(HeavyDivisionPaint.ringWidth(size: size, span: 84), 4 / (size / 84), accuracy: 0.0001)
    }

    // MARK: - (6) the clock

    func testTheClockRunsUntilTheCellsLandEvenOnceTheRunHasEnded() {
        let sim = HeavyDivisionSim(size: size, rest: 0, random: { 0.5 })
        sim.setCount(3)
        for _ in 0..<30 { sim.advance(1 / 60) }
        XCTAssertTrue(sim.busy)
        // the run ended mid-division (the desktop's `sim.busy || (running && !reduced)`): the cells still land
        XCTAssertTrue(HeavyDivisionPaint.clock(busy: sim.busy, running: false, reduced: false))
        while sim.busy { sim.advance(1 / 60) }
        XCTAssertFalse(HeavyDivisionPaint.clock(busy: sim.busy, running: false, reduced: false), "landed and over: the clock stops")
        XCTAssertTrue(HeavyDivisionPaint.clock(busy: false, running: true, reduced: false), "a live pile breathes")
        XCTAssertFalse(HeavyDivisionPaint.clock(busy: false, running: true, reduced: true), "reduced motion: nothing to draw again")
    }
}
