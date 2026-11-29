import XCTest

/// [D-20261128-026]: Bot folder on iPad opens Instructions pills, not the Finder tree.
final class InstructionsPillsTests: XCTestCase {
    private func source(_ relative: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // CompanionCoreTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // ios
        return try String(contentsOf: root.appendingPathComponent(relative), encoding: .utf8)
    }

    func testPersonaBotFolderPageUsesInstructionsPills() throws {
        let folder = try source("App/Desktop/PersonaPagesFolder.swift")
        XCTAssertTrue(folder.contains("PersonaInstructionsPillsPage"), folder)
        XCTAssertTrue(folder.contains("usesInstructionsPills"), folder)
        XCTAssertTrue(folder.contains("D-20261128-026"), folder)
    }

    func testInstructionsPillsPageDeclaresTheFivePills() throws {
        let page = try source("App/Desktop/PersonaPagesInstructionsPills.swift")
        XCTAssertTrue(page.contains("persona-instructions.pill."), page)
        XCTAssertTrue(page.contains("case soul, rules, docs, skills, memory"), page)
        XCTAssertTrue(page.contains("BotDocsList"), "Docs keeps CRUD via BotDocsList")
        XCTAssertTrue(page.contains("PersonaPersonalityPage"), "Soul")
        XCTAssertTrue(page.contains("BotRuleSetsPage"), "Rules")
        XCTAssertTrue(page.contains("PersonaSkillsPage"), "Skills")
    }
}
