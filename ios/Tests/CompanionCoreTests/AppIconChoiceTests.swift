import XCTest

@testable import CompanionCore

final class AppIconChoiceTests: XCTestCase {
    private func ids(_ unlocks: MascotUnlocks, current: String = "sagax") -> Set<String> {
        Set(AppIconChoice.offered(unlocks, current: current).map(\.id))
    }

    func testTheSystemsIconNameReadsAsItsChoice() {
        XCTAssertEqual(AppIconChoice.shown(iconName: nil).id, "sagax")
        XCTAssertEqual(AppIconChoice.shown(iconName: "AppIcon-owl-snowy").id, "owl:snowy")
        XCTAssertEqual(AppIconChoice.shown(iconName: "AppIcon-gone").id, "sagax")
    }

    func testNothingLockedOffersEveryChoice() {
        XCTAssertEqual(ids(.nothingLocked).count, AppIconChoice.all.count)
    }

    func testALockedIconStaysOutUntilEarned() {
        let locked = ids(.lockedUntilLoaded)
        XCTAssertTrue(locked.isSuperset(of: ["sagax", "sagax-owl", "owl:none", "glyph:shape", "character:ghost"]))
        XCTAssertFalse(locked.contains("glyph:cube"))
        XCTAssertFalse(locked.contains("owl:gold"))
        XCTAssertFalse(locked.contains("shiba:plain"))

        let earned = ids(MascotUnlocks(enforced: true, keys: ["appIcon:glyph:cube", "skin:owl:gold", "character:shiba"]))
        XCTAssertTrue(earned.isSuperset(of: ["glyph:cube", "owl:gold", "shiba:plain"]))
        XCTAssertFalse(earned.contains("glyph:spark"))
    }

    func testTheIconInUseStaysListedWhileLocked() {
        XCTAssertTrue(ids(.lockedUntilLoaded, current: "owl:gold").contains("owl:gold"))
    }

    func testTheDemoOffersNoOtherMascot() {
        let demo = ids(.demo)
        XCTAssertTrue(demo.contains("owl:gold"))
        XCTAssertFalse(demo.contains("frog:plain"))
        XCTAssertFalse(demo.contains("shape:flower"))
    }
}
