// The car's screen (CarPlaySceneDelegate, docs/ios-carplay.md), step by step.
// CarPlay refuses a pop with nothing above the root, a present over a
// presented template and a dismiss with nothing presented, and a refusal
// without a completion block is an NSGenericException: the app quits
// ("An error was encountered during a template operation, but no completion
// block was specified"). It also ends a voice-based conversation or driving
// task app past three templates, the root included, and that one is an
// exception no completion block catches. Each step here is one the car
// accepts, read from the car's own stack.
//
// The car applies an operation after the app asked for it (it tells the app in
// the completion block), so a stack read between the two does not hold the
// template still on its way: two steps decided on that read can add up to a
// fourth template. `Line` runs one operation at a time, each decided when it
// starts, on the stack the car has then (#5989).
import Foundation

public enum CarScreen {
    /// CarPlay's depth for a voice-based conversation or driving task app,
    /// the root included (CarPlaySupport's maximumClientHierarchyDepth).
    public static let maximumDepth = 3

    /// What the car's stack holds now (CPInterfaceController.templates and
    /// presentedTemplate).
    public struct Stack: Equatable, Sendable {
        /// templates on the stack, the root included
        public var depth: Int
        /// the call's voice screen is one of them
        public var voiceShown: Bool
        /// a template (an alert) is presented over the stack
        public var presented: Bool

        public init(depth: Int, voiceShown: Bool = false, presented: Bool = false) {
            self.depth = depth
            self.voiceShown = voiceShown
            self.presented = presented
        }
    }

    public enum CallStep: Equatable, Sendable {
        /// nothing to change
        case none
        /// push the voice screen, after a pop to the root when the stack is full
        case show(popToRootFirst: Bool)
        /// the voice screen is on the stack: show the call's state on it
        case update
        /// the call ended with its voice screen on the stack: back to the root
        case close
        /// the voice screen is no longer on the stack: forget it, pop nothing
        case forget
    }

    /// The call's screen. `calling`: a call runs and has a screen state;
    /// `held`: the app holds a voice screen for this call. The stack is the
    /// car's, never what the app remembers pushing: the car's Back control
    /// closes the voice screen without asking the app.
    public static func callStep(calling: Bool, held: Bool, stack: Stack) -> CallStep {
        guard calling else {
            if stack.voiceShown { return canPopToRoot(stack) ? .close : .forget }
            return held ? .forget : .none
        }
        guard stack.depth > 0 else { return .none }
        if stack.voiceShown { return .update }
        // closed by the person during this call: it stays closed until the
        // bot is opened again from the list (CarPlaySceneDelegate.call)
        if held { return .none }
        return .show(popToRootFirst: !canPush(stack))
    }

    /// A pop to the root has something to pop.
    public static func canPopToRoot(_ stack: Stack) -> Bool { stack.depth > 1 }

    /// One more template stays within CarPlay's depth.
    public static func canPush(_ stack: Stack) -> Bool { (1..<maximumDepth).contains(stack.depth) }

    public enum AlertStep: Equatable, Sendable {
        case present
        /// an alert is already up: dismiss it, then present the new one
        case replace
    }

    public static func alertStep(_ stack: Stack) -> AlertStep { stack.presented ? .replace : .present }

    public enum AskStep: Equatable, Sendable {
        case push
        /// something is above the list (an ask opened twice, a screen left
        /// there): back to the list first, an ask sits right above it
        case popToRootThenPush
    }

    /// An ask's information screen always sits right above the list: with the
    /// call's voice screen above it the stack is full, never over.
    public static func askStep(_ stack: Stack) -> AskStep { stack.depth > 1 ? .popToRootThenPush : .push }

    /// How often the scene checks for a change whose acknowledgment is missing.
    public static let operationTimeout: TimeInterval = 4

    /// The car's template operations, one at a time, in the order they were
    /// asked. An operation starts when the one before it finished (its
    /// completion block, or an observed change), so what it reads from the car is
    /// what the car holds.
    public struct Line<Work> {
        public typealias Started = (id: Int, work: Work)

        /// the operation that runs now
        public private(set) var running: Int?
        private var waiting: [Started] = []
        /// never reused: an operation that answers late (after the timeout,
        /// after the car left) finishes nothing
        private var nextId = 0

        public init() {}

        /// how many operations wait behind the one that runs
        public var waitingCount: Int { waiting.count }

        /// Adds an operation. The operation to start now, or nil when it
        /// waits for the one that runs.
        public mutating func add(_ work: Work) -> Started? {
            let entry: Started = (id: nextId, work: work)
            nextId += 1
            guard running == nil else {
                waiting.append(entry)
                return nil
            }
            running = entry.id
            return entry
        }

        /// The operation `id` finished. The next one to start, or nil (none
        /// waits, or `id` is not the one that runs).
        public mutating func finish(_ id: Int) -> Started? {
            guard running == id else { return nil }
            guard !waiting.isEmpty else {
                running = nil
                return nil
            }
            let entry = waiting.removeFirst()
            running = entry.id
            return entry
        }

        /// The car left: nothing runs, nothing waits.
        public mutating func reset() {
            running = nil
            waiting = []
        }
    }

    /// A call that ended by itself (the network dropped, the voice refused it)
    /// stays open on the phone with its reason, for the person to read and
    /// close. In the car nobody closes it and its bot cannot be called again:
    /// the call ends, the car says why. `ending`: the app is ending it already.
    public static func endsDroppedCall(ended: Bool, onCall: Bool, ending: Bool, carConnected: Bool) -> Bool {
        ended && onCall && !ending && carConnected
    }
}
