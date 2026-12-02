import CarPlay
@testable import CompanionCore
import XCTest
@testable import Sagax

@MainActor
final class CarPlaySceneTests: XCTestCase {
    /// Only the head unit is doubled. The real delegate queues changes, builds
    /// CarPlay templates and handles callbacks independently of the visible stack.
    private final class Car: CarTemplateInterface {
        typealias Completion = @Sendable (Bool, Error?) -> Void
        var templates: [CPTemplate] = []
        var presentedTemplate: CPTemplate?
        var requests: [String] = []
        private var pending: [(CarTemplateChange, Completion)] = []

        func apply(_ change: CarTemplateChange, completion: @escaping Completion) {
            requests.append(change.name)
            pending.append((change, completion))
        }

        func take(_ expected: String, apply: Bool = true, file: StaticString = #filePath, line: UInt = #line) throws -> Completion {
            let (change, complete) = try XCTUnwrap(pending.first, file: file, line: line)
            pending.removeFirst()
            XCTAssertEqual(change.name, expected, file: file, line: line)
            if apply {
                switch change {
                case let .root(template): templates = [template]
                case let .push(template):
                    XCTAssertLessThan(templates.count, CarScreen.maximumDepth, file: file, line: line)
                    templates.append(template)
                case .popToRoot: templates = Array(templates.prefix(1))
                case let .present(template): presentedTemplate = template
                case .dismiss: presentedTemplate = nil
                }
            }
            return complete
        }
    }

    private let bot = CarContact(kind: .bot, id: "bot", name: "Scout", threadId: "thread", latestActivity: 0)
    private var call: CarPlaySceneDelegate.CallSnapshot = ("bot", .initial)

    private func connected() throws -> (CarPlaySceneDelegate, Car) {
        let car = Car()
        let scene = CarPlaySceneDelegate(currentCall: { [unowned self] in self.call })
        scene.installRoot(on: car)
        _ = try car.take("set root")
        scene.reconcilePendingChange()
        return (scene, car)
    }

    private func waitFor(_ predicate: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + .seconds(2)
        while !predicate() && ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(5))
        }
        XCTAssertTrue(predicate(), file: file, line: line)
    }

    func testRefusedPopAtDepthLimitNeverPushesAndNextTapCanRetry() async throws {
        let (scene, car) = try connected()
        car.templates += [CPListTemplate(title: "A", sections: []), CPListTemplate(title: "B", sections: [])]
        scene.follow()
        scene.alert("Next")
        let refuse = try car.take("pop to root", apply: false)
        refuse(false, nil)
        try await waitFor { car.requests.last == "present" }
        XCTAssertEqual(car.requests, ["set root", "pop to root", "present"])
        XCTAssertEqual(car.templates.count, 3)
        _ = try car.take("present")
        scene.reconcilePendingChange()
        scene.call(bot)
        _ = try car.take("pop to root")
        scene.reconcilePendingChange()
        _ = try car.take("push")
        scene.reconcilePendingChange()
        XCTAssertEqual(car.templates.count, 2)
        XCTAssertTrue(car.templates.last is CPVoiceControlTemplate)
    }

    func testPopAcknowledgedWithAStillFullStackDoesNotPush() async throws {
        let (scene, car) = try connected()
        car.templates += [CPListTemplate(title: "A", sections: []), CPListTemplate(title: "B", sections: [])]
        scene.follow()
        scene.alert("Next")
        let acknowledged = try car.take("pop to root", apply: false)
        acknowledged(true, nil)
        try await waitFor { car.requests.last == "present" }
        XCTAssertEqual(car.requests, ["set root", "pop to root", "present"])
    }

    func testBackThenRetapIsConsumedByAnAlreadyQueuedFollow() throws {
        let (scene, car) = try connected()
        scene.follow()
        _ = try car.take("push")
        scene.reconcilePendingChange()
        car.templates.removeLast() // The driver's Back.
        scene.alert("Waiting")
        scene.follow() // A call-state notification is waiting behind the alert.
        scene.call(bot)
        scene.call(bot)
        _ = try car.take("present")
        scene.reconcilePendingChange()
        XCTAssertEqual(car.requests, ["set root", "push", "present", "push"])
        _ = try car.take("push")
        scene.reconcilePendingChange()
        XCTAssertTrue(car.templates.last is CPVoiceControlTemplate)
    }

    func testSlowPushHoldsTheLineUntilVisibleAndLateRefusalIsIgnored() async throws {
        let (scene, car) = try connected()
        scene.follow()
        scene.call(bot)
        scene.call(bot)
        scene.alert("Next")
        // Fire the same check as the four-second watchdog, with no state change.
        scene.reconcilePendingChange()
        scene.reconcilePendingChange()
        XCTAssertEqual(car.requests, ["set root", "push"])
        let late = try car.take("push")
        scene.reconcilePendingChange() // The stack changed, the acknowledgment is still missing.
        XCTAssertEqual(car.requests, ["set root", "push", "present"])
        late(false, nil)
        let complete = try car.take("present")
        complete(true, nil)
        call = (nil, CallState(phase: .ended))
        scene.follow()
        try await waitFor { car.requests.last == "pop to root" }
        XCTAssertEqual(car.requests.filter { $0 == "push" }.count, 1)
    }

    func testCallEndingDuringPopDoesNotPushItsVoiceScreen() throws {
        let (scene, car) = try connected()
        car.templates += [CPListTemplate(title: "A", sections: []), CPListTemplate(title: "B", sections: [])]
        scene.follow()
        call = (nil, CallState(phase: .ended))
        scene.follow()
        _ = try car.take("pop to root")
        scene.reconcilePendingChange()
        XCTAssertEqual(car.requests, ["set root", "pop to root"])
        XCTAssertEqual(car.templates.count, 1)
    }

    func testCallEndingDuringPushClosesTheScreenWhenItLands() throws {
        let (scene, car) = try connected()
        scene.follow()
        call = (nil, CallState(phase: .ended))
        scene.follow()
        _ = try car.take("push")
        scene.reconcilePendingChange()
        _ = try car.take("pop to root")
        scene.reconcilePendingChange()
        XCTAssertEqual(car.requests, ["set root", "push", "pop to root"])
        XCTAssertEqual(car.templates.count, 1)
    }

    func testOldCarsPopCompletionCannotPushInEitherCarAfterReconnect() async throws {
        let (scene, old) = try connected()
        old.templates += [CPListTemplate(title: "A", sections: []), CPListTemplate(title: "B", sections: [])]
        scene.follow()
        let late = try old.take("pop to root")
        let fresh = Car()
        scene.installRoot(on: fresh)
        scene.follow()
        late(true, nil)
        let rootReady = try fresh.take("set root")
        rootReady(true, nil)
        try await waitFor { fresh.requests.last == "push" }
        XCTAssertEqual(old.requests, ["set root", "pop to root"])
        XCTAssertEqual(fresh.requests, ["set root", "push"])
    }

    func testReplacementConnectionReceivesOneAlertAfterTheOldCarDisconnects() async throws {
        let scene = CarPlaySceneDelegate(currentCall: { (nil, .initial) })
        let old = Car()
        let fresh = Car()
        scene.connect(to: old)
        CallController.shared.carCallEnded.send("Old call")
        scene.connect(to: fresh)
        defer { scene.disconnect(from: fresh) }
        _ = try fresh.take("set root")
        scene.reconcilePendingChange()
        scene.disconnect(from: old)
        XCTAssertTrue(CarRoute.carPlayConnected)

        CallController.shared.carCallEnded.send("Call ended")
        // All deliveries already scheduled by Combine precede this main-queue block.
        await withCheckedContinuation { resumed in DispatchQueue.main.async { resumed.resume() } }
        _ = try fresh.take("present")
        scene.reconcilePendingChange()

        XCTAssertEqual(old.requests, ["set root"])
        XCTAssertEqual(fresh.requests, ["set root", "present"])
        XCTAssertEqual((fresh.presentedTemplate as? CPAlertTemplate)?.titleVariants, ["Call ended"])
    }

    func testRepeatedAsksKeepOneScreenBelowTheCall() throws {
        let (scene, car) = try connected()
        let ask = CarApproval(requestId: "ask", threadId: "thread", botId: bot.id, botName: bot.name, title: "Continue?", detail: "", at: 0)
        scene.showAsk(ask)
        scene.showAsk(ask)
        scene.follow()
        for expected in ["push", "pop to root", "push", "push"] {
            _ = try car.take(expected)
            scene.reconcilePendingChange()
        }
        XCTAssertEqual(car.templates.count, 3)
        XCTAssertTrue(car.templates[1] is CPInformationTemplate)
        XCTAssertTrue(car.templates[2] is CPVoiceControlTemplate)
    }
}
