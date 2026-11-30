// The cell division of a Heavy run, the motion alone (the phone's port of the
// desktop's src/lib/heavy-division.ts, owner 2026-11-26, M-20261126-116,
// M-20261126-119 to M-20261126-122, D-20261126-037): in the chat's row the
// bot's mascot divides in place into one cell per expert. A cell loses its
// eyes, elongates, pinches in the middle and lets go; each daughter gets its
// eyes back, and the experts close up into the row's tight pile. When many are
// needed several cells divide at once.
//
// Positions, radii, how open the eyes are and how far the cell has left the
// bot's own body, stepped by the clock it is given; HeavyDivisionView.swift
// draws it. The numbers are the validated mock-up's, scaled from its 20 pt
// cell to the row's avatar size. The desktop and the phone run the same
// numbers, so one Heavy run looks the same on both (issue #5695, D-20261126-022
// "La division remplace l'orbite").
import Foundation

/// A cell of the division: the bot's body, or one expert's, at a moment.
public final class DivisionCell {
    /// Stable for the cell's life: the drawing keys its elements on it.
    public let id: Int
    public var x: Double
    public var r: Double
    /// Where the springs pull x and r.
    public var tx: Double
    public var tr: Double
    public var vx: Double
    public var vr: Double
    /// 0 to 1: how open the eyes are, and where they go.
    public var face: Double
    public var tface: Double
    /// 0 to 1: how far the cell has left the bot's own body (its place in the pile).
    public var tint: Double
    public var ttint: Double
    /// Which expert the cell became (its place in the pile); -1 before it has one.
    public var expert: Int
    /// The phase of its idle wobble.
    public var phase: Double

    init(id: Int, x: Double, r: Double, phase: Double) {
        self.id = id
        self.x = x
        self.r = r
        self.tx = x
        self.tr = r
        self.vx = 0
        self.vr = 0
        self.face = 1
        self.tface = 1
        self.tint = 0
        self.ttint = 0
        self.expert = -1
        self.phase = phase
    }
}

/// The division's lengths at an avatar size.
public struct DivisionGeometry: Sendable, Equatable {
    /// A cell's radius at rest.
    public var radius: Double
    /// The first cell's centre.
    public var x0: Double
    /// Between two cells while they divide: room for a whole daughter.
    public var spread: Double
    /// Between two experts of the finished pile.
    public var stack: Double
    /// One unit of the mock-up, in points.
    public var unit: Double
}

/// The mock-up's one unit at an avatar size (`divisionGeometry`).
public func divisionGeometry(_ size: Double) -> DivisionGeometry {
    let radius = size / 2
    let unit = radius / HeavyDivisionSim.mockRadius
    return DivisionGeometry(radius: radius, x0: radius, spread: 21 * unit, stack: size * HeavyDivisionSim.stackRatio, unit: unit)
}

/// Where the script stands between two waits (`HeavyDivisionSim.run`, the desktop's generator).
public enum DivisionStage: Equatable, Sendable {
    /// No division under way.
    case none
    /// A count changed and the script has not run its loop top yet.
    case start
    /// The cells have gone back to the bot's own body; the membrane is drawn in it.
    case untint
    /// The row has made room for the daughters.
    case room
    /// The dividing cells have lost their eyes and melted into one membrane.
    case faceOff
    /// The bodies have elongated and pinched: the daughters are appearing.
    case partOne
    /// The daughters are parting.
    case partTwo
    /// The row is spreading the cells out with their eyes back.
    case spread
}

/// The division's motion, no drawing (the desktop's `HeavyDivisionSim`).
public final class HeavyDivisionSim {
    /// The mock-up's one speed: every wait and every spring is stretched by it.
    public static let speed = 1.25
    /// The mock-up's cell radius: its other lengths are written against it.
    static let mockRadius = 10.0
    /// How far apart two neighbours of the finished pile sit, per point of avatar size (the row's avatars overlap by 6 of 22).
    static let stackRatio = 16.0 / 22.0
    /// The longest step a spring takes, in seconds.
    static let springStep = 1.0 / 60.0

    public let geometry: DivisionGeometry
    public private(set) var cells: [DivisionCell] = []
    /// Reduced motion: every step lands at once, nothing travels.
    public var reduced: Bool
    /// 0 to 1: how far the cells have melted into one membrane (the drawing blurs them by it). The bot's own outline at 0; it comes back as the experts take their places.
    public private(set) var melt: Double = 0
    private var tmelt: Double = 0
    private let random: () -> Double
    private var nextId = 1
    private var target = 0
    private var stage: DivisionStage = .none
    /// The cells dividing in the current round.
    private var dividing: [DivisionCell] = []
    /// A dividing cell, its daughter, and the middle between them.
    private var pairs: [(parent: DivisionCell, child: DivisionCell, mid: Double)] = []
    private var wait: Double = 0

    /// - Parameter rest: start finished: this many experts already in their pile
    /// (a run seen before, or read back from history).
    public init(size: Double, rest: Int = 0, reduced: Bool = false, random: (() -> Double)? = nil) {
        self.geometry = divisionGeometry(size)
        self.reduced = reduced
        self.random = random ?? { Double.random(in: 0...1) }
        let rest = max(0, Int(rest))
        self.target = rest
        make(geometry.x0, geometry.radius)
        for _ in 1..<max(1, rest) { make(geometry.x0, geometry.radius) }
        if rest > 0 {
            pile()
            land()
        }
    }

    /// The cells from left to right: the order of the pile, and of the drawing.
    public func ordered() -> [DivisionCell] {
        cells.sorted { $0.x == $1.x ? $0.id < $1.id : $0.x < $1.x }
    }

    /// How many experts the run now has: the cells divide (or leave) until they are that many. None is the bot alone.
    public func setCount(_ count: Int) {
        let next = max(0, Int(count))
        if next == target { return }
        target = next
        if stage == .none {
            // the script's first step is its loop top, as the desktop's generator runs nothing before its first next()
            stage = .start
            wait = 0
        }
        if reduced { advance(0) }
    }

    /// Whether a division is still under way (its script runs, or a spring still moves).
    public var busy: Bool { stage != .none || !atRest() }

    /// Whether any cell still shows the bot's own body: those bodies are drawn only then.
    public var untinted: Bool { cells.contains { $0.tint < 0.999 } }

    /// How wide the row's drawing is now: it follows the rightmost cell, so the text stays against the pile.
    public func width() -> Double {
        var right = 0.0
        for cell in cells { right = max(right, cell.x + cell.r) }
        return max(geometry.radius * 2, right)
    }

    /// The stage the script is waiting on, for a drawing that follows it (never nil while `busy`).
    public var currentStage: DivisionStage { stage }

    /// Step the motion by `dt` seconds: the script keeps the real time, the springs take it in short steps (a late frame never throws a cell).
    public func advance(_ dt: Double) {
        if reduced {
            // every step at once: the script runs to its end and each state lands
            while stage != .none {
                _ = nextStage()
                land()
            }
            land()
            return
        }
        wait -= dt * 1000
        while stage != .none, wait <= 0 {
            if let ms = nextStage() { wait += ms * Self.speed }
        }
        let stiffness = 70 / (Self.speed * Self.speed)
        let damping = 2 * (stiffness).squareRoot()
        var left = dt
        while left > 1e-6 {
            let step = min(Self.springStep, left)
            left -= step
            let ease = min(1, (step * 8) / Self.speed)
            for cell in cells {
                cell.vx += (stiffness * (cell.tx - cell.x) - damping * cell.vx) * step
                cell.x += cell.vx * step
                cell.vr += (stiffness * (cell.tr - cell.r) - damping * cell.vr) * step
                cell.r += cell.vr * step
                cell.face += (cell.tface - cell.face) * ease
                cell.tint += (cell.ttint - cell.tint) * ease
            }
            melt += (tmelt - melt) * ease
        }
        if stage == .none && atRest() { land() }
    }

    // MARK: - the script

    /// What happens when the current wait ends; nil when the script is done.
    private func nextStage() -> Double? {
        switch stage {
        case .start:
            return loopTop()
        case .untint:
            return loopTop()
        case .room:
            for cell in dividing { cell.tface = 0 }
            tmelt = 1
            stage = .faceOff
            return 220
        case .faceOff:
            pairs = dividing.map { parent in
                let child = make(parent.x, parent.r)
                child.face = 0
                child.tface = 0
                return (parent, child, parent.x + 4 * geometry.unit)
            }
            for pair in pairs {
                pair.parent.tx = pair.mid - 3.4 * geometry.unit
                pair.child.tx = pair.mid + 3.4 * geometry.unit
                pair.parent.tr = 9.2 * geometry.unit
                pair.child.tr = 9.2 * geometry.unit
            }
            stage = .partOne
            return 380
        case .partOne:
            for pair in pairs {
                pair.parent.tx = pair.mid - 7.6 * geometry.unit
                pair.child.tx = pair.mid + 7.6 * geometry.unit
                pair.parent.tr = 8.6 * geometry.unit
                pair.child.tr = 8.6 * geometry.unit
            }
            stage = .partTwo
            return 420
        case .partTwo:
            spreadOut(geometry.spread, 9.2 * geometry.unit, 1)
            stage = .spread
            return 480
        case .spread:
            return loopTop()
        case .none:
            return nil
        }
    }

    /// The top of the script's loop: trim to the target, get ready to divide, or close the pile.
    private func loopTop() -> Double? {
        for _ in 0..<64 {
            let want = target
            // the bot alone again (the run has no expert yet, or lost them all)
            if want == 0 {
                while cells.count > 1 { removeRightmost() }
                if let one = cells.first {
                    one.tx = geometry.x0
                    one.tr = geometry.radius
                    one.tface = 1
                    one.ttint = 0
                    one.expert = -1
                }
                tmelt = 0
                if target == 0 {
                    stage = .none
                    return nil
                }
                continue
            }
            // an expert left the team (its seat refused and no other was free): the pile closes up
            while cells.count > want { removeRightmost() }
            if cells.count < want && cells.contains(where: { $0.ttint > 0 }) {
                // the pile divides again: back to the bot's own body first, the membrane is drawn in it
                for cell in cells { cell.ttint = 0 }
                stage = .untint
                return 280
            }
            if cells.count < want {
                beginRound(want)
                return 280
            }
            pile()
            stage = .none
            return nil
        }
        stage = .none
        return nil
    }

    /// One round of division: as many cells as needed divide at once, after the row made room for the daughters.
    private func beginRound(_ want: Int) {
        let row = ordered()
        let dividingNow = Array(row.prefix(min(row.count, want - row.count)))
        dividing = dividingNow
        let dividingIds = Set(dividingNow.map(\.id))
        var slot = 0
        for cell in row {
            if dividingIds.contains(cell.id) {
                cell.tx = geometry.x0 + geometry.spread * Double(slot) + (geometry.spread / 2 - 4 * geometry.unit)
                slot += 2
            } else {
                cell.tx = geometry.x0 + geometry.spread * Double(slot)
                slot += 1
            }
        }
        stage = .room
    }

    private func make(_ x: Double, _ r: Double) -> DivisionCell {
        let cell = DivisionCell(id: nextId, x: x, r: r, phase: random() * 6.28)
        nextId += 1
        cells.append(cell)
        return cell
    }

    private func removeRightmost() {
        guard let last = ordered().last else { return }
        cells.removeAll { $0.id == last.id }
    }

    private func spreadOut(_ gap: Double, _ r: Double, _ face: Double? = nil) {
        for (index, cell) in ordered().enumerated() {
            cell.tx = geometry.x0 + gap * Double(index)
            cell.tr = r
            if let face { cell.tface = face }
        }
    }

    /// The finished pile: each cell in its place, close against its neighbour.
    private func pile() {
        for (index, cell) in ordered().enumerated() {
            cell.expert = index
            cell.ttint = 1
        }
        spreadOut(geometry.stack, geometry.radius, 1)
        tmelt = 0
    }

    private func atRest() -> Bool {
        for cell in cells {
            if abs(cell.tx - cell.x) >= 0.02 || abs(cell.vx) >= 0.05 || abs(cell.tr - cell.r) >= 0.02 || abs(cell.vr) >= 0.05 { return false }
            if abs(cell.tface - cell.face) >= 0.004 || abs(cell.ttint - cell.tint) >= 0.004 { return false }
        }
        return abs(tmelt - melt) < 0.004
    }

    /// Every cell exactly where it is going.
    private func land() {
        for cell in cells {
            cell.x = cell.tx
            cell.r = cell.tr
            cell.vx = 0
            cell.vr = 0
            cell.face = cell.tface
            cell.tint = cell.ttint
        }
        melt = tmelt
    }
}
