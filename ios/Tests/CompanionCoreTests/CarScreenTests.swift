// The car's screen keeps to what CarPlay accepts (CarScreen). The fake car
// below holds CarPlay's rules as CarPlaySupport applies them: a pop with only
// the root on screen is refused, a present over a presented template is
// refused, a dismiss with nothing presented is refused, and past three
// templates the app is ended. CarPlaySceneDelegate gives every operation a
// completion block, but a refusal is still a step the car did not take: here
// it fails the test.
import XCTest
@testable import CompanionCore

final class CarScreenTests: XCTestCase {
    /// CarPlay's template stack for a voice-based conversation app.
    private final class FakeCar {
        enum Template: Equatable { case root, voice, ask }
        private(set) var templates: [Template] = [.root]
        private(set) var presented = false
        private(set) var refusals: [String] = []

        var stack: CarScreen.Stack {
            CarScreen.Stack(depth: templates.count, voiceShown: templates.contains(.voice), presented: presented)
        }

        func push(_ template: Template) {
            guard templates.count < CarScreen.maximumDepth else {
                refusals.append("Application exceeded the hierarchy depth limit")
                return
            }
            templates.append(template)
        }

        func popToRoot() {
            guard templates.count > 1 else {
                refusals.append("No templates were available to be popped.")
                return
            }
            templates = [.root]
        }

        func present() {
            guard !presented else {
                refusals.append("Presenting a template while a template is already presented is not supported.")
                return
            }
            presented = true
        }

        func dismiss() {
            guard presented else {
                refusals.append("No template was presented.")
                return
            }
            presented = false
        }

        /// The car's Back control: the top template closes, the app is not asked.
        func back() {
            if templates.count > 1 { templates.removeLast() }
        }
    }

    /// The call's screen as CarPlaySceneDelegate.follow drives it.
    private final class CallScreen {
        let car: FakeCar
        /// the app holds a voice screen for the running call
        var held = false

        init(car: FakeCar) { self.car = car }

        func follow(calling: Bool) {
            switch CarScreen.callStep(calling: calling, held: held, stack: car.stack) {
            case .none, .update:
                break
            case let .show(popToRootFirst):
                if popToRootFirst { car.popToRoot() }
                car.push(.voice)
                held = true
            case .close:
                held = false
                car.popToRoot()
            case .forget:
                held = false
            }
        }

        /// The bot whose call runs is opened again from the list.
        func reopen() {
            if !car.stack.voiceShown { held = false }
            follow(calling: true)
        }
    }

    func testOpeningAnotherBotAfterTheCarsBackNeverPopsAnEmptyStack() {
        let car = FakeCar()
        let screen = CallScreen(car: car)
        // bot A opened: its call shows the voice screen
        screen.follow(calling: true)
        XCTAssertEqual(car.templates, [.root, .voice])
        // the car's Back: the list again, the call goes on
        car.back()
        screen.follow(calling: true)
        XCTAssertEqual(car.templates, [.root], "the person's Back holds while the call runs")
        // bot B opened: A's call ends first, then B's starts
        screen.follow(calling: false)
        screen.follow(calling: true)
        XCTAssertEqual(car.refusals, [], "CarPlay refused a step (an exception without a completion block)")
        XCTAssertEqual(car.templates, [.root, .voice])
    }

    func testTheEndOfACallWithItsScreenOnTheStackGoesBackToTheList() {
        let car = FakeCar()
        let screen = CallScreen(car: car)
        screen.follow(calling: true)
        screen.follow(calling: true)
        screen.follow(calling: false)
        XCTAssertEqual(car.templates, [.root])
        XCTAssertFalse(screen.held)
        XCTAssertEqual(car.refusals, [])
    }

    func testReopeningTheBotOnTheCallShowsItsScreenAgain() {
        let car = FakeCar()
        let screen = CallScreen(car: car)
        screen.follow(calling: true)
        car.back()
        screen.reopen()
        XCTAssertEqual(car.templates, [.root, .voice])
        XCTAssertEqual(car.refusals, [])
    }

    func testTheVoiceScreenNeverGoesPastCarPlaysDepth() {
        let car = FakeCar()
        let screen = CallScreen(car: car)
        // an ask open, then another template over it: the stack is full
        car.push(.ask)
        car.push(.ask)
        XCTAssertFalse(CarScreen.canPush(car.stack))
        // a call starts from the phone or Siri
        screen.follow(calling: true)
        XCTAssertEqual(car.templates, [.root, .voice])
        XCTAssertEqual(car.refusals, [])
    }

    func testAPopToTheRootNeedsSomethingAboveIt() {
        XCTAssertFalse(CarScreen.canPopToRoot(CarScreen.Stack(depth: 1)))
        XCTAssertTrue(CarScreen.canPopToRoot(CarScreen.Stack(depth: 2)))
    }

    func testASecondAlertReplacesTheFirst() {
        let car = FakeCar()
        for _ in 0..<2 {
            switch CarScreen.alertStep(car.stack) {
            case .present:
                car.present()
            case .replace:
                car.dismiss()
                car.present()
            }
        }
        XCTAssertTrue(car.presented)
        XCTAssertEqual(car.refusals, [])
    }

    // MARK: - A car that applies an operation after the app asked for it (#5989)

    /// CarPlay as it is on a head unit: an operation is applied later, and
    /// the app hears of it in the completion block. A stack read in between
    /// does not hold a template still on its way.
    private final class SlowCar {
        private let car = FakeCar()
        private var onTheirWay: [() -> Void] = []

        var stack: CarScreen.Stack { car.stack }
        var templates: [FakeCar.Template] { car.templates }
        var refusals: [String] { car.refusals }

        func push(_ template: FakeCar.Template, completion: @escaping () -> Void = {}) {
            onTheirWay.append { [car] in
                car.push(template)
                completion()
            }
        }

        func popToRoot(completion: @escaping () -> Void = {}) {
            onTheirWay.append { [car] in
                car.popToRoot()
                completion()
            }
        }

        /// The car applies what it was asked, in order, the operations asked
        /// from a completion block included.
        func settle() {
            while !onTheirWay.isEmpty { onTheirWay.removeFirst()() }
        }
    }

    /// The call's screen on a slow car, one operation at a time
    /// (CarPlaySceneDelegate.run): each step is decided when it starts.
    private final class LinedScreen {
        typealias Work = (@escaping () -> Void) -> Void
        let car: SlowCar
        var held = false
        var calling = false
        private var line = CarScreen.Line<Work>()

        init(car: SlowCar) { self.car = car }

        private func run(_ work: @escaping Work) {
            if let start = line.add(work) { begin(start) }
        }

        private func begin(_ start: CarScreen.Line<Work>.Started) {
            start.work { [weak self] in
                guard let self, let next = self.line.finish(start.id) else { return }
                self.begin(next)
            }
        }

        func follow() {
            run { [self] finish in
                switch CarScreen.callStep(calling: calling, held: held, stack: car.stack) {
                case .none, .update:
                    finish()
                case let .show(popToRootFirst):
                    held = true
                    if popToRootFirst {
                        car.popToRoot { [self] in car.push(.voice, completion: finish) }
                    } else {
                        car.push(.voice, completion: finish)
                    }
                case .close:
                    held = false
                    car.popToRoot(completion: finish)
                case .forget:
                    held = false
                    finish()
                }
            }
        }

        func reopen() {
            run { [self] finish in
                if !car.stack.voiceShown { held = false }
                finish()
            }
            follow()
        }

        func openAsk() {
            run { [self] finish in
                switch CarScreen.askStep(car.stack) {
                case .push: finish()
                case .popToRootThenPush: car.popToRoot(completion: finish)
                }
            }
            run { [self] finish in
                guard CarScreen.canPush(car.stack) else { return finish() }
                car.push(.ask, completion: finish)
            }
        }
    }

    /// The defect: the steps of the scene before #5989, decided on a stack
    /// read while a push is still on its way. Three taps on the bot whose
    /// call is connecting ask for three voice screens, and the car ends the
    /// app at the fourth template.
    func testStepsDecidedBeforeTheCarAppliedThemGoPastItsDepth() {
        let car = SlowCar()
        var held = false
        func reopen() {
            if !car.stack.voiceShown { held = false }
            if case .show = CarScreen.callStep(calling: true, held: held, stack: car.stack) {
                car.push(.voice)
                held = true
            }
        }
        reopen()
        reopen()
        reopen()
        car.settle()
        XCTAssertEqual(car.refusals, ["Application exceeded the hierarchy depth limit"])
    }

    func testTheSameTapsOneOperationAtATimeShowOneVoiceScreen() {
        let car = SlowCar()
        let screen = LinedScreen(car: car)
        screen.calling = true
        screen.follow()
        screen.reopen()
        screen.reopen()
        screen.reopen()
        car.settle()
        XCTAssertEqual(car.templates, [.root, .voice])
        XCTAssertEqual(car.refusals, [])
    }

    func testACallThatEndsBeforeItsScreenWasShownLeavesNoScreenBehind() {
        let car = SlowCar()
        let screen = LinedScreen(car: car)
        screen.calling = true
        screen.follow()
        // the call cannot start: it is over before the car showed its screen
        screen.calling = false
        screen.follow()
        car.settle()
        XCTAssertEqual(car.templates, [.root], "a voice screen with no call stays on the car")
        XCTAssertFalse(screen.held)
        XCTAssertEqual(car.refusals, [])
    }

    func testAnAskTappedSeveralTimesOpensOnceAndLeavesRoomForTheCall() {
        let car = SlowCar()
        let screen = LinedScreen(car: car)
        screen.openAsk()
        screen.openAsk()
        screen.openAsk()
        car.settle()
        XCTAssertEqual(car.templates, [.root, .ask])
        // a call starts from Siri with the ask open: its screen is the third template
        screen.calling = true
        screen.follow()
        car.settle()
        XCTAssertEqual(car.templates, [.root, .ask, .voice])
        XCTAssertEqual(car.refusals, [])
    }

    func testAnAskSitsRightAboveTheList() {
        XCTAssertEqual(CarScreen.askStep(CarScreen.Stack(depth: 1)), .push)
        XCTAssertEqual(CarScreen.askStep(CarScreen.Stack(depth: 2)), .popToRootThenPush)
        XCTAssertEqual(CarScreen.askStep(CarScreen.Stack(depth: 3, voiceShown: true)), .popToRootThenPush)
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
        XCTAssertNil(line.finish(first!.id), "an operation that answers twice (its completion, then the timeout) starts nothing")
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
