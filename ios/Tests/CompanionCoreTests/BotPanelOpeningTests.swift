// #6357 (the native half of #6319, D-20261204-019): opening the bot panel
// and the bot page plays the opening motion (the spring slide, the page's
// fade from a 98 % zoom, the cascade), and only on the opening. The slots
// and the timings are the behaviour; the views are drawn in the app target,
// so this reads their sources the way PhoneBotPanelLayoutTests does.
import XCTest

final class BotPanelOpeningTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        let ios = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: ios.appendingPathComponent(path), encoding: .utf8)
    }

    /// The opening's timings are the web's (src/lib/open-motion.ts and the
    /// `open-motion` rules of src/styles.css), so the two read as one motion.
    func testTheOpenMotionTimingsMatchTheWeb() throws {
        let compat = try source("App/BackDeployCompat.swift")
        XCTAssertTrue(compat.contains("static let pageZoom: CGFloat = 0.98"), "the page fades in from a 98 % zoom (pop-in)")
        XCTAssertTrue(compat.contains("static let rise: CGFloat = 10"), "the cascade rises 10 pt (rise)")
        XCTAssertTrue(compat.contains("static let cascadeStart: Double = 0.03"), "the first block waits the web's 30 ms")
        XCTAssertTrue(compat.contains("static let cascadeStep: Double = 0.02"), "the blocks are 20 ms apart (the web's 20ms)")
        XCTAssertTrue(compat.contains("static let cascadeCap = 6"), "the count stops at 6, like the web's min(i, 6)")
    }

    /// The iPad's panel: its slot is claimed once per opening (#5228), its
    /// content cascades, and the shell animates the opening on the spring.
    func testTheIPadPanelPlaysTheOpeningOnlyOnItsOpening() throws {
        let shell = try source("App/Desktop/DesktopShell.swift")
        XCTAssertTrue(shell.contains("enum BotPanelOpening"), "the entrance slots")
        XCTAssertTrue(shell.contains("case botPanel, roomPanel, phonePanel"), "a slot per kind of panel")
        // opening animates on the spring, closing keeps the plain ease
        XCTAssertTrue(shell.contains("withAnimation(OpenMotion.panelTravel(reduce: false)) { panelOpen = true }"))
        XCTAssertTrue(shell.contains("withAnimation(.easeOut(duration: 0.2)) { panelOpen = false }"))
        // the panel's transition slides and fades on that spring
        XCTAssertTrue(shell.contains(".transition(panelOpening(OpenMotion.panelTravel(reduce: UIAccessibility.isReduceMotionEnabled), edge: .trailing))"))

        let panel = try source("App/Desktop/BotPanel.swift")
        XCTAssertTrue(panel.contains("@State private var opening = BotPanelOpening.entrance(.botPanel)"),
                      "the panel claims its slot at its first render")
        XCTAssertTrue(panel.contains("@StateObject private var cascade = CascadeStep()"), "the column owns one counter")
        XCTAssertEqual(panel.components(separatedBy: ".openMotionCascade(opening: opening, counter: cascade)").count - 1, 3,
                       "the identity, the tabs and the tab body each rise")
    }

    /// The iPhone's panel: the same slot claim, freed when the panel closes.
    func testThePhonePanelPlaysTheOpeningOnlyOnItsOpening() throws {
        let panel = try source("App/Profile/BotPanelPhone.swift")
        XCTAssertTrue(panel.contains("@State private var opening = BotPanelOpening.entrance(.phonePanel)"),
                      "the panel claims its slot at its first render")
        XCTAssertTrue(panel.contains("BotPanelOpening.release(.phonePanel)"), "closing frees the slot")
        XCTAssertEqual(panel.components(separatedBy: ".openMotionCascade(opening: opening, counter: cascade)").count - 1, 2,
                       "the mascot and the name rise, then each card")
    }

    /// The bot page: a fade from a 98 % zoom, then the cascade; the banner
    /// stays in place. The hosts key the page per bot, so a tab switch never
    /// replays it.
    func testTheBotPageFadesInFromAZoomThenCascades() throws {
        let page = try source("App/Profile/BotProfilePage.swift")
        XCTAssertTrue(page.contains(".scaleEffect(opened ? 1 : OpenMotion.pageZoom)"), "the page's 98 % zoom")
        XCTAssertTrue(page.contains("OpenMotion.pageZoomDuration"), "the fade's length")
        XCTAssertTrue(page.contains("Motion.animation(.easeOut(duration: OpenMotion.pageZoomDuration), reduce: reduceMotion)"),
                      "Reduce Motion plays nothing")
        // hero, tab row, tab body each rise; the banner is not wrapped
        XCTAssertEqual(page.components(separatedBy: ".openMotionCascade(opening: opening, counter: cascade)").count - 1, 3,
                       "the hero, the tabs and the tab body each rise")
        let bannerBlock = page.components(separatedBy: "hero\n").first ?? ""
        XCTAssertFalse(bannerBlock.contains("openMotionCascade"), "the banner stays in place")
    }

    /// Reduce Motion plays nothing: the cascade and the spring both go
    /// through the system setting, and the page's fade through Motion.
    func testReduceMotionPlaysNothing() throws {
        let compat = try source("App/BackDeployCompat.swift")
        XCTAssertTrue(compat.contains("if opening && !reduceMotion {"), "the cascade skips its rise")
        XCTAssertTrue(compat.contains("guard !reduce else { return nil }"), "the spring's travel is nil under Reduce Motion")
        let page = try source("App/Profile/BotProfilePage.swift")
        XCTAssertTrue(page.contains(".animation(Motion.animation(.easeOut(duration: OpenMotion.pageZoomDuration), reduce: reduceMotion), value: opened)"),
                      "the page's fade is nil under Reduce Motion")
    }
}