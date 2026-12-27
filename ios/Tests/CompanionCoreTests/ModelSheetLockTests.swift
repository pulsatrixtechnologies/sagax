import XCTest
@testable import CompanionCore

/// While a bot works, the model sheet opened with every control off, Done
/// included, so the sheet could not be closed (#10680).
final class ModelSheetLockTests: XCTestCase {
    func testDoneClosesTheSheetWhileTheBotWorks() {
        XCTAssertTrue(ModelSheetLock.doneEnabled(saving: false, browsingCatalog: false, botBusy: true))
        XCTAssertFalse(ModelSheetLock.choicesEnabled(saving: false, browsingCatalog: false, botBusy: true))
    }

    func testSavingLocksTheChoicesAndTheWayOut() {
        XCTAssertFalse(ModelSheetLock.doneEnabled(saving: true, browsingCatalog: false, botBusy: false))
        XCTAssertFalse(ModelSheetLock.choicesEnabled(saving: true, browsingCatalog: true, botBusy: false))
    }

    func testTheCatalogStaysUsableWhileAnotherBotWorks() {
        XCTAssertTrue(ModelSheetLock.choicesEnabled(saving: false, browsingCatalog: true, botBusy: true))
        XCTAssertTrue(ModelSheetLock.doneEnabled(saving: false, browsingCatalog: true, botBusy: true))
    }
}
