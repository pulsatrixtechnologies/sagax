// How a Heavy run's division paints each of its cells at a moment (#5695, the
// review of PR #5767): the desktop's draw() in src/components/HeavyDivision.tsx
// read off a cell of HeavyDivisionSim, with no drawing of its own, so the
// phone's Canvas (HeavyDivisionView.swift) places and fades exactly what the
// desktop's SVG does (D-20261129-061: the phone matches the desktop to the
// pixel). A cell is the bot's body in the engine's 0..100 box, scaled so it
// fills the row's avatar size. Its eyes close toward their own middle inside
// that cell: the SVG's `${at} translate scale translate` applies the eyes' own
// transform first, then the cell's. The cell's ring and body are one group at
// the cell's tint and the bot's body in the membrane is under it at 1 - tint,
// so one silhouette stretches, pinches and lets go before each expert takes
// its place in the pile.
import CoreGraphics
import Foundation

/// The bot's body as the division measures it, in the engine's 0..100 box.
public struct DivisionBody: Equatable, Sendable {
    /// The middle of the body's box: the cell is scaled around it.
    public var centre: CGPoint
    /// The longer side of the body's box: it fills the row's avatar size.
    public var span: CGFloat
    /// The eyes' shared middle: they close toward it.
    public var eyeCentre: CGPoint

    public init(centre: CGPoint, span: CGFloat, eyeCentre: CGPoint) {
        self.centre = centre
        self.span = span
        self.eyeCentre = eyeCentre
    }
}

/// One cell, painted: where it sits and how much of each of its layers shows.
public struct DivisionCellPaint: Equatable, Sendable {
    /// The cell: the body's box scaled into the row (`translate(x y) scale(k) translate(-cx -cy)`).
    public var at: CGAffineTransform
    /// Its eyes: closed toward their middle and squashed by a blink in the body's box, then placed with the cell.
    public var eyes: CGAffineTransform
    /// The bot's own body in the membrane, under the cells: 1 - tint.
    public var membrane: Double
    /// The bot's own material over the membrane, as the cell starts dividing.
    public var ownMaterial: Double
    /// Whether the expert's body uses the material inside its ring.
    public var expertMaterial: Bool
    /// The cell's ring and body as one group: its tint, the expert taking its place.
    public var solid: Double
    /// The body inside that group: a failed expert's is dimmed, its ring is not.
    public var fill: Double
    /// The mock-up's volume over a flat cell, when the bot wears one.
    public var shade: Double
    /// The eyes: as open as the cell's face, dimmed with a failed expert.
    public var eyesOpacity: Double
}

/// The desktop's drawing of the division, as numbers (HeavyDivision.tsx).
public enum HeavyDivisionPaint {
    /// The ring that cuts an expert out of its neighbour, in points (the pile's own `ring-2`).
    public static let ring = 2.0
    /// The membrane's blur, per point of cell radius (the mock-up's 2.1 on its radius of 10).
    public static let goo = 0.21
    /// A failed expert's cell (the desktop's HEAVY_FAILED_OPACITY).
    public static let failedOpacity = 0.45
    /// The desktop's goo filter remaps the blurred alpha with 24a - 10,
    /// leaving a narrow band of fractional alpha at the merge edge.
    public static let membraneAlphaScale: Float = 24
    public static let membraneAlphaBias: Float = -10

    /// One cell at a moment, the desktop's draw(): breathing while the run lives, its eyes blinking now and then.
    /// - Parameters:
    ///   - size: the row's avatar size, in points.
    ///   - failed: the cell is an expert that failed mid-run.
    ///   - shaded: the bot wears a volume its flat cells cannot (a material that is not flat).
    ///   - alive: the run goes and motion is not reduced.
    public static func cell(
        x: Double, r: Double, face: Double, tint: Double, phase: Double,
        failed: Bool, shaded: Bool, alive: Bool, seconds: Double, size: Double, body: DivisionBody,
        hasMaterial: Bool = false, isExpert: Bool = false, melt: Double = 0
    ) -> DivisionCellPaint {
        let geometry = divisionGeometry(size)
        let scale = size / Double(body.span)
        let radius = max(0.5, r + (alive ? sin(seconds * 2 + phase) * 0.25 * geometry.unit : 0))
        let y = size / 2 + (alive ? sin(seconds * 1.3 + phase) * 0.35 * geometry.unit : 0)
        let k = (scale * radius) / geometry.radius
        let at = CGAffineTransform(translationX: -body.centre.x, y: -body.centre.y)
            .concatenating(CGAffineTransform(scaleX: k, y: k))
            .concatenating(CGAffineTransform(translationX: x, y: y))
        let blink = alive && sin(seconds * 0.9 + phase * 3) > 0.985 ? 0.15 : 1
        let open = max(0, face)
        // the eyes' own transform first, in the body's box, then the cell's: the SVG's `${at} translate scale translate`
        let eyes = CGAffineTransform(translationX: -body.eyeCentre.x, y: -body.eyeCentre.y)
            .concatenating(CGAffineTransform(scaleX: open, y: open * blink))
            .concatenating(CGAffineTransform(translationX: body.eyeCentre.x, y: body.eyeCentre.y))
            .concatenating(at)
        let lost = failed ? failedOpacity : 1
        let tint = min(1, max(0, tint))
        let own = hasMaterial && !isExpert ? (1 - melt) * (1 - tint) : 0
        let expert = hasMaterial && isExpert
        let uncovered = 1 - (expert ? tint : own)
        return DivisionCellPaint(
            at: at,
            eyes: eyes,
            membrane: (1 - tint) * (1 - own),
            ownMaterial: own,
            expertMaterial: expert,
            solid: tint,
            fill: lost,
            shade: shaded ? min(1, max(tint, face * 0.9)) * uncovered * lost : 0,
            eyesOpacity: min(1, open) * uncovered * lost
        )
    }

    /// The membrane's blur at a melt, in points: none at rest, where the bot's own outline is sharp.
    public static func blur(melt: Double, size: Double) -> Double {
        melt < 0.004 ? 0 : melt * goo * (size / 2)
    }

    /// The ring's line width in the body's box: `ring` points each side of the outline at the row's scale.
    public static func ringWidth(size: Double, span: Double) -> Double {
        (2 * ring) / (size / span)
    }

    /// Whether the division's clock runs: while the sim moves, and while a live run breathes (the desktop's kick).
    /// A run that ends mid-division keeps its clock until the cells have landed.
    public static func clock(busy: Bool, running: Bool, reduced: Bool) -> Bool {
        busy || (running && !reduced)
    }
}
