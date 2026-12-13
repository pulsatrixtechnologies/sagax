// CarPlay's stack rules, independent of the framework. The scene, the actual
// templates and delayed head-unit completions are exercised by CarPlaySceneTests.
import XCTest
@testable import CompanionCore

final class CarScreenTests: XCTestCase {
    func testStartingACallPresentsTheVoiceScreenAndNeverPushesForRoom() {
        XCTAssertEqual(CarScreen.callStep(calling: true, held: false, stack: CarScreen.Stack(depth: 0)), .none)
        for depth in 1...3 {
            let stack = CarScreen.Stack(depth: depth)
            XCTAssertEqual(CarScreen.callStep(calling: true, held: false, stack: stack), .show(dismissPresentedFirst: false))
            XCTAssertEqual(CarScreen.canPush(stack), depth == 1 || depth == 2)
            XCTAssertEqual(CarScreen.canPopToRoot(stack), depth > 1)
        }
        let alertUp = CarScreen.Stack(depth: 1, presented: true)
        XCTAssertEqual(CarScreen.callStep(calling: true, held: false, stack: alertUp), .show(dismissPresentedFirst: true))
        XCTAssertEqual(CarScreen.callStep(calling: true, held: true, stack: alertUp), .none, "a voice screen the person put away stays down under an alert")
    }

    func testTabsStayInsideTheEntitlementLimit() {
        XCTAssertEqual(CarScreen.tabs(maximum: 4), [.bots, .recent, .toAnswer])
        XCTAssertEqual(CarScreen.tabs(maximum: 3), [.bots, .recent, .toAnswer])
        XCTAssertEqual(CarScreen.tabs(maximum: 2), [.bots, .toAnswer])
        XCTAssertEqual(CarScreen.tabs(maximum: 1), [.bots])
        XCTAssertEqual(CarScreen.tabs(maximum: 0), [.bots])
    }

    func testBackClosesTheVoiceScreenUntilTheDriverOpensTheBot() {
        let root = CarScreen.Stack(depth: 1)
        XCTAssertEqual(CarScreen.callStep(calling: true, held: true, stack: root), .none)
        XCTAssertEqual(CarScreen.callStep(calling: true, held: false, stack: root), .show(dismissPresentedFirst: false))
        XCTAssertEqual(CarScreen.callStep(calling: false, held: true, stack: root), .forget)
        XCTAssertEqual(CarScreen.callStep(calling: false, held: false, stack: root), .none)
    }

    func testAnActiveVoiceScreenUpdatesAndAnEndedCallClosesIt() {
        let shown = CarScreen.Stack(depth: 2, voiceShown: true)
        XCTAssertEqual(CarScreen.callStep(calling: true, held: true, stack: shown), .update)
        XCTAssertEqual(CarScreen.callStep(calling: false, held: true, stack: shown), .close)
    }

    func testAPresentedAlertIsReplaced() {
        XCTAssertEqual(CarScreen.alertStep(CarScreen.Stack(depth: 1)), .present)
        XCTAssertEqual(CarScreen.alertStep(CarScreen.Stack(depth: 1, presented: true)), .replace)
    }

    func testAnAskSitsRightAboveTheList() {
        XCTAssertEqual(CarScreen.askStep(CarScreen.Stack(depth: 1)), .push)
        XCTAssertEqual(CarScreen.askStep(CarScreen.Stack(depth: 2)), .popToRootThenPush)
        XCTAssertEqual(CarScreen.askStep(CarScreen.Stack(depth: 2, voiceShown: true, presented: true)), .popToRootThenPush)
    }

    func testTheLineStartsOneOperationAtATimeInOrder() {
        var line = CarScreen.Line<String>()
        let first = line.add("push the voice screen")
        XCTAssertEqual(first?.work, "push the voice screen")
        XCTAssertNil(line.add("pop to the root"), "an operation runs: this one waits")
        XCTAssertNil(line.add("present an alert"))
        XCTAssertEqual(line.waitingCount, 2)
        XCTAssertEqual(line.finish(first!.id)?.work, "pop to the root")
        let second = line.running!
        XCTAssertNil(line.finish(first!.id), "an operation that answers twice (its completion, after the change was observed) starts nothing")
        XCTAssertEqual(line.running, second)
        XCTAssertEqual(line.finish(second)?.work, "present an alert")
        XCTAssertNil(line.finish(line.running!))
        XCTAssertNil(line.running)
    }

    func testAnOperationOfACarThatLeftFinishesNothingInTheNextCar() {
        var line = CarScreen.Line<String>()
        let old = line.add("push an ask")!
        _ = line.add("push the voice screen")
        line.reset()
        XCTAssertNil(line.running)
        XCTAssertEqual(line.waitingCount, 0)
        let fresh = line.add("push the voice screen")!
        XCTAssertNotEqual(fresh.id, old.id)
        XCTAssertNil(line.finish(old.id))
        XCTAssertEqual(line.running, fresh.id)
    }

    func testACallThatDroppedIsEndedInTheCarOnly() {
        XCTAssertTrue(CarScreen.endsDroppedCall(ended: true, onCall: true, ending: false, carConnected: true))
        XCTAssertFalse(CarScreen.endsDroppedCall(ended: true, onCall: true, ending: false, carConnected: false), "on the phone the call stays open with its reason")
        XCTAssertFalse(CarScreen.endsDroppedCall(ended: true, onCall: true, ending: true, carConnected: true), "the app is ending it")
        XCTAssertFalse(CarScreen.endsDroppedCall(ended: true, onCall: false, ending: false, carConnected: true))
        XCTAssertFalse(CarScreen.endsDroppedCall(ended: false, onCall: true, ending: false, carConnected: true))
    }
}
