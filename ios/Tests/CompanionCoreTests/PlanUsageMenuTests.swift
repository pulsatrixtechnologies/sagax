import XCTest
@testable import CompanionCore

/// The figure beside Usage in the iPad's account menu: the HIGHEST plan, read
/// on its weekly window (src/lib/account-menu.ts `usagePercent`).
final class PlanUsageMenuTests: XCTestCase {
    private func provider(_ id: String, weekly: Double?, fiveHour: Double? = nil, state: String? = "windows") -> PlanUsageReport.Provider {
        func window(_ used: Double?) -> PlanUsageReport.Window {
            PlanUsageReport.Window(available: used != nil, remainingPercent: used.map { 100 - $0 }, usedPercent: used, resetsAt: nil)
        }
        return PlanUsageReport.Provider(id: id, name: id, plan: nil, ok: true, error: nil, fiveHour: window(fiveHour), weekly: window(weekly), extra: [], models: nil, state: state, access: nil, instanceId: nil)
    }

    func testTheHighestPlanWinsOnItsWeeklyWindow() {
        let report = PlanUsageReport(fetchedAt: nil, providers: [provider("a", weekly: 44.4), provider("b", weekly: 61.6, fiveHour: 90)])
        XCTAssertEqual(PlanUsageRules.accountMenuPercent(report), 62)
    }

    func testAPlanWithNoWeeklyWindowReadsItsFiveHourWindow() {
        XCTAssertEqual(PlanUsageRules.accountMenuPercent(PlanUsageReport(fetchedAt: nil, providers: [provider("a", weekly: nil, fiveHour: 12)])), 12)
    }

    func testNoPlanWithAWindowGivesNoFigure() {
        XCTAssertNil(PlanUsageRules.accountMenuPercent(nil))
        XCTAssertNil(PlanUsageRules.accountMenuPercent(PlanUsageReport(fetchedAt: nil, providers: [provider("a", weekly: 50, state: "signed-out")])))
    }

    func testTheFigureIsHeldBetween0And100() {
        XCTAssertEqual(PlanUsageRules.accountMenuPercent(PlanUsageReport(fetchedAt: nil, providers: [provider("a", weekly: 140)])), 100)
    }
}
