import XCTest
@testable import Sagax

final class HeavyDivisionMaterialTests: XCTestCase {
    @MainActor
    func testOffscreenPainterRendersBothMaterials() async throws {
        let renderer = HeavyDivisionMaterialRenderer.shared
        let glass = HeavyDivisionMaterial(shape: .cat, avatarDef: nil, material: "glass",
                                          color: "#a37452", ink: "#151515", depth: nil, mood: nil)
        let fluffy = HeavyDivisionMaterial(shape: .cat, avatarDef: nil, material: "fluffy",
                                           color: "#a37452", ink: "#151515", depth: nil, mood: nil)
        let glassStill = await renderer.still(glass, px: 30)
        let fluffyStill = await renderer.still(fluffy, px: 30)
        let glassImage = try XCTUnwrap(glassStill?.image.pngData())
        let fluffyImage = try XCTUnwrap(fluffyStill?.image.pngData())
        XCTAssertNotEqual(glassImage, fluffyImage)
        let cached = await renderer.still(glass, px: 30)
        XCTAssertTrue(glassStill?.image === cached?.image)
    }
}
