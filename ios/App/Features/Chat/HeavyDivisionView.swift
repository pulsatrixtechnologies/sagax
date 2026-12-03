// A Heavy run's cell division in the chat's row, on the phone (#5695): the
// phone's port of the desktop's HeavyDivision.tsx (owner 2026-11-26,
// M-20261126-116 and M-20261126-119 to M-20261126-122, D-20261126-022 "La
// division remplace l'orbite", D-20261126-037, M-20261127-178). The bot's own
// mascot, at the row's small avatar size, divides in place into one cell per
// expert: each cell is the bot's body for the whole division, in the bot's own
// colours (an expert is the bot duplicated, never a colour of its own). The
// cells end as the row's tight pile, each cut out of its neighbour by a ring
// of the surface's colour, and once the pile has closed up the row draws the
// bot's own avatars in their place (HeavyTeamRowView.swift). A bot whose
// mascot is a character or a photo divides too (D-20261126-037): a round in
// its colour whose cells become the bot's own avatar again.
//
// The motion is CompanionCore HeavyDivisionSim, the desktop's numbers, and
// each cell is painted as the desktop's draw() paints it (CompanionCore
// HeavyDivisionPaint, D-20261129-061), so one Heavy run looks the same on
// both. The membrane is the SwiftUI Canvas reading of the desktop's SVG
// filter: the bodies at 1 - tint, blurred, cut at a threshold on their alpha
// and the bodies themselves over it, so the bot's own silhouette stretches,
// pinches and lets go as one piece; each cell's ring and body come in over it
// as one group at the cell's tint, its eyes closing toward their own middle
// inside the cell. The cells are the flat engine body with its eyes, never the
// bot's skin layers. A bot in Fluffy or Glass wears a still from the desktop's
// material painter. The flat bodies carry the simple volume until that still
// is available.
// A run that is over, read back from history, or past its first round when the
// row first shows is drawn finished and never replayed; under Reduce Motion
// every step lands at once.
import CompanionCore
import CoreImage.CIFilterBuiltins
import SwiftUI
import UIKit

/// What a division is drawn from: the bot's body and eyes in the engine's
/// 0..100 box, at rest, in the bot's own colours.
struct HeavyDivisionArt {
    /// The bot's body: its cross-sections, back to front, in its own colour.
    let bodies: [(path: Path, evenOdd: Bool)]
    /// The body's front outline: the ring that cuts a cell out of its neighbour.
    let edge: Path
    /// The bot's eyes, in their ink, 1 open.
    let eyes: [Path]
    /// An arc eye's line width, in box units (0 for the filled pills).
    let eyeStroke: CGFloat
    /// The eyes' shared centre, in box units: they close toward it.
    let eyeCentre: CGPoint
    /// The body's own box: a cell is scaled so its body fills the row's avatar size.
    let centre: CGPoint
    let span: CGFloat
    let color: Color
    let ink: Color
    /// The bot's material is not flat: the flat cells wear the mock-up's simple volume (the desktop's `shaded`, its
    /// fallback where the page cannot paint the material itself).
    let shaded: Bool
    let material: HeavyDivisionMaterial?
    /// The bot's mascot is a character or a photo (D-20261126-037).
    let character: Bool
    /// The person's motion setting for this mascot (`reduced`, `full`, nil: the device).
    let motion: String?

    /// The body as the division measures it (CompanionCore HeavyDivisionPaint).
    var body: DivisionBody { DivisionBody(centre: centre, span: span, eyeCentre: eyeCentre) }

    /// The front outline in its own bounding box's unit square, and that box: the volume's gradient is laid on
    /// it as the SVG's objectBoundingBox lays it (`cx 34% cy 26% r 82%`). Nil for an outline with no area.
    let shadeBox: (path: Path, box: CGAffineTransform)?
}

enum HeavyDivisionArtSource {
    /// The bot's shape when its mascot is one (a character, or a picture in a flat crop, has none: it divides as a round in its colour).
    static func shape(for bot: Bot?) -> MascotShape? {
        guard let bot else { return nil }
        let look = bot.resolvedMascotLook
        guard look.character == .shape else { return nil }
        if bot.avatarUrl != nil, (bot.avatarCrop ?? .mascot) != .mascot { return nil }
        return look.shape
    }

    /// The Outline skin flattens the SVG body when it has no material.
    static func flatGeometry(for bot: Bot) -> Bool {
        let look = bot.resolvedMascotLook
        return look.shapeSkin == .outline && (look.engine?.material ?? "flat") == "flat"
    }

    /// The bot's mascot as the division draws it, read once per look: nil
    /// without a bot, and while a person's own shape is still being inferred.
    static func art(for bot: Bot?) -> HeavyDivisionArt? {
        guard let bot else { return nil }
        // the body is read once per look: the row draws from it on every frame of the division
        let key = "\(bot.id)|\(bot.color)|\(bot.avatarUrl ?? "")|\(bot.avatarCrop?.rawValue ?? "")|\(bot.resolvedMascotLook.stored.hashValue)"
        if let hit = cache[key] { return hit }
        // no body yet (a person's own shape still being inferred): ask again next time, never cache that
        guard let made = build(bot) else { return nil }
        if cache.count >= cacheMax { cache.removeAll() }
        cache[key] = made
        return made
    }

    private static var cache: [String: HeavyDivisionArt] = [:]
    private static let cacheMax = 32

    private static func build(_ bot: Bot) -> HeavyDivisionArt? {
        let look = bot.resolvedMascotLook
        let own = shape(for: bot)
        let character = own == nil
        // a character's round wears none of a shape's settings, only the motion its person chose (D-20261126-037)
        let skin: ShapeSkin = character ? .plain : look.shapeSkin
        let flat = !character && flatGeometry(for: bot)
        let still: ShapeEngineStill?
        if let own {
            still = ShapeEngineStill.of(own, avatarDef: look.avatarDef, flat: flat)
        } else {
            still = ShapeEngineStill.of(.circle, flat: flat)
        }
        guard let still else { return nil }
        let hex = ShapeArt.hex(look.engine?.bodyColor ?? bot.color)
        let paint = ShapeArt.paint(skin, hex: hex)
        let frame = still.frame(!character && look.engine?.mood == "happy" ? .happy : .idle)
        var bodies: [(path: Path, evenOdd: Bool)] = []
        var eyes: [Path] = []
        var eyeStroke: CGFloat = 0
        var eyesBox: CGRect = .null
        for part in frame.parts {
            switch part {
            case let .slice(index, matrix):
                guard still.outlines.indices.contains(index) else { continue }
                let outline = still.outlines[index]
                // the slice's matrix first, then the root's (the engine's `mul(root, matrix)`, ShapeEngineRenderer)
                let path = placed(Path(SVGPath.cached(outline.d)), matrix.concatenating(frame.root))
                bodies.append((path, outline.evenOdd))
            case let .eye(mark, matrix):
                let plane = matrix.concatenating(frame.root)
                let path: Path
                switch mark.opened(1) {
                case let .pill(x, y, width, height, radius):
                    path = Path(roundedRect: CGRect(x: x, y: y, width: width, height: height), cornerRadius: radius)
                case let .arc(d, strokeWidth):
                    path = Path(SVGPath.cached(d))
                    // the arc's line is drawn in its plane on the desktop: its width scales with the plane, as the path does
                    eyeStroke = max(eyeStroke, strokeWidth * sqrt(abs(plane.a * plane.d - plane.b * plane.c)))
                }
                let moved = placed(path, plane)
                eyesBox = eyesBox.union(moved.boundingRect)
                eyes.append(moved)
            }
        }
        guard !bodies.isEmpty else { return nil }
        // the body's box, measured on the paths, as the desktop measures it on the page
        var whole = Path()
        for body in bodies { whole.addPath(body.path) }
        let box = whole.boundingRect
        let span = max(box.width, box.height)
        let centre = CGPoint(x: box.midX, y: box.midY)
        // the ring is cut around the body's front outline alone (the face a skin paints), as on the desktop
        let edge: Path
        if let face = still.face(of: frame) {
            edge = placed(Path(SVGPath.cached(face.outline.d)), face.transform)
        } else {
            edge = whole
        }
        // a character's round wears none of a shape's settings, its material neither (the desktop's DEFAULT_ENGINE_LOOK)
        let material = character ? "flat" : (look.engine?.material ?? "flat")
        let ink = (character ? nil : look.engine?.eyeColor)
            ?? (material == "flat" && isHex(paint.eyes) ? paint.eyes : ShapeEngineRenderer.defaultInk)
        let finish = own.flatMap { shape in
            material == "flat" ? nil : HeavyDivisionMaterial(
                shape: shape, avatarDef: look.avatarDef, material: material, color: hex, ink: ink,
                depth: look.engine?.depth == 6 ? nil : look.engine?.depth, mood: look.engine?.mood
            )
        }
        return HeavyDivisionArt(
            bodies: bodies,
            edge: edge,
            eyes: eyes,
            eyeStroke: eyeStroke,
            eyeCentre: eyesBox.isNull ? centre : CGPoint(x: eyesBox.midX, y: eyesBox.midY),
            centre: centre,
            span: span > 1 ? span : 84,
            color: Color(hex: finish == nil && isHex(paint.fill) ? paint.fill : hex),
            ink: Color(hex: ink),
            // only a material that is not flat: the flat cells wear the mock-up's volume in its place (a skin's layers never do)
            shaded: material != "flat",
            material: finish,
            character: character,
            motion: look.engine?.motion,
            shadeBox: shadeBox(edge)
        )
    }

    /// Whether the division follows the device's motion, or the mascot's own setting (the desktop's `reduced`).
    static func reduced(motion: String?, deviceReduced: Bool) -> Bool {
        if motion == "reduced" { return true }
        if motion == "full" { return false }
        return deviceReduced
    }

    /// The outline in the unit square of its own bounding box, and the box that puts it back.
    private static func shadeBox(_ edge: Path) -> (path: Path, box: CGAffineTransform)? {
        let rect = edge.boundingRect
        guard rect.width > 0.001, rect.height > 0.001 else { return nil }
        let box = CGAffineTransform(a: rect.width, b: 0, c: 0, d: rect.height, tx: rect.minX, ty: rect.minY)
        return (placed(edge, box.inverted()), box)
    }

    /// A path in the still's box, under the transform one of its parts is drawn by.
    private static func placed(_ path: Path, _ transform: CGAffineTransform) -> Path {
        path.applying(transform)
    }

    private static func isHex(_ value: String) -> Bool {
        value.count == 7 && value.hasPrefix("#") && value.dropFirst().allSatisfy(\.isHexDigit)
    }
}

/// One frame of the division, read off the sim for the drawing.
struct HeavyDivisionFrame {
    struct Cell {
        let id: Int
        let x: CGFloat
        let r: CGFloat
        let face: CGFloat
        let tint: CGFloat
        let expert: Int
        let phase: Double
    }
    let cells: [Cell]
    let width: CGFloat
    let melt: CGFloat
    /// Some cell still shows the bot's own body: the membrane layer is drawn.
    let untinted: Bool
}

/// The division's own clock (the desktop's rAF loop, in a TimelineView): the
/// sim is stepped by the frames, and one run's division is played once.
@MainActor
final class HeavyDivisionDriver {
    private let sim: HeavyDivisionSim
    private let runId: String
    private var onRest: (() -> Void)?
    private var last: TimeInterval?
    private var lastCount = -1
    private var rested = false
    #if DEBUG
    static let galleryFrame: Double? = {
        let args = ProcessInfo.processInfo.arguments
        guard let flag = args.firstIndex(of: "-heavyDivisionTime"), args.indices.contains(flag + 1) else { return nil }
        guard let sample = Double(args[flag + 1]), sample.isFinite else { return nil }
        return max(0, min(sample, 15))
    }()
    #endif
    /// What the clock was last told: it runs while the sim moves, after the run too (the desktop's kick).
    private var clocked = false

    /// The runs this device already showed the division of: scrolling a row away and back never plays it again.
    private static var played: Set<String> = []

    /// - Parameter rest: how many experts the pile already has, when the run shows finished.
    init(size: CGFloat, runId: String, rest: Int, reduced: Bool, onRest: (() -> Void)? = nil) {
        self.runId = runId
        self.onRest = onRest
        #if DEBUG
        let random: (() -> Double)? = Self.galleryFrame == nil ? nil : { 0.5 }
        #else
        let random: (() -> Double)? = nil
        #endif
        sim = HeavyDivisionSim(size: Double(size), rest: rest, reduced: reduced, random: random)
        lastCount = rest
    }

    private func advance(to now: TimeInterval) {
        let dt = min(0.25, last.map { now - $0 } ?? 0)
        last = now
        sim.advance(dt)
    }

    /// Whether this window already showed a run's division to its end.
    static func hasPlayed(_ runId: String) -> Bool { played.contains(runId) }

    /// A division is still under way: the clock keeps going even once the run has ended.
    var busy: Bool { sim.busy }

    /// - Parameter onClock: told, after this frame, when the clock should start or stop (the sim began or stopped moving).
    func frame(now: TimeInterval, count: Int, running: Bool, reduced: Bool, onClock: @escaping (Bool) -> Void) -> HeavyDivisionFrame {
        if sim.reduced != reduced {
            sim.reduced = reduced
            // turned on mid-run: whatever was moving lands where it was going
            if reduced { sim.advance(0) }
        }
        if count != lastCount {
            lastCount = count
            sim.setCount(count)
        }
        #if DEBUG
        if let sample = Self.galleryFrame {
            if last == nil {
                let step = 1.0 / 60
                for _ in 0..<Int((sample / step).rounded()) { sim.advance(step) }
                last = now
            }
        } else {
            advance(to: now)
        }
        #else
        advance(to: now)
        #endif
        let cells = sim.ordered().map { cell in
            HeavyDivisionFrame.Cell(id: cell.id, x: CGFloat(cell.x), r: CGFloat(cell.r), face: CGFloat(cell.face),
                                    tint: CGFloat(cell.tint), expert: cell.expert, phase: cell.phase)
        }
        // shown to its end: this run's division is not played a second time
        if !sim.busy, cells.contains(where: { $0.expert >= 0 }) {
            if running { Self.played.insert(runId) }
            if !rested {
                rested = true
                // the row swaps the pile of its own avatars in: asked for after this frame, not during it
                if let onRest { DispatchQueue.main.async { onRest() } }
            }
        } else if sim.busy {
            rested = false
        }
        // the clock runs while something moves, and while a live run breathes; a run that ended mid-division lands first
        let clock = HeavyDivisionPaint.clock(busy: sim.busy, running: running, reduced: reduced)
        if clock != clocked {
            clocked = clock
            DispatchQueue.main.async { onClock(clock) }
        }
        return HeavyDivisionFrame(cells: cells, width: CGFloat(sim.width()), melt: CGFloat(sim.melt), untinted: sim.untinted)
    }
}

/// The bot's mascot dividing into its experts, in the chat's row (the desktop's
/// HeavyDivision). Its width follows the cells, so the header text stays
/// against the pile; the clock stops once nothing moves. Every cell is painted
/// as the desktop paints it (CompanionCore HeavyDivisionPaint): the membrane
/// at 1 - tint under the cells, each cell's ring and body as one group at its
/// tint, its eyes closing toward their middle inside the cell.
struct HeavyDivisionView: View {
    /// The ground the cells are cut out of: the transcript's own (ChatView's chatBackground, the desktop's `--color-app`).
    static var surface: Color { Theme.bg }

    let art: HeavyDivisionArt
    let materialStill: HeavyDivisionMaterialStill?
    /// How many experts the run has now; none while the leader still picks its team.
    let count: Int
    /// The run is live: the cells divide, then rest. Off draws the finished pile.
    let running: Bool
    /// The run's own id (its message): a division plays once per run.
    let runId: String
    var size: CGFloat = 18
    /// The run was past its first round when the row first showed: it starts as the pile.
    var settled = false
    /// The experts that failed mid-run, by their place in the pile: their cells are dimmed.
    var failed: [Bool] = []
    /// Called once the division has reached its pile.
    var onRest: (() -> Void)? = nil

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.displayScale) private var displayScale
    @State private var driver: HeavyDivisionDriver
    /// The sim still moves: the clock runs on after the run has ended, until the cells have landed.
    @State private var moving = false

    /// Reduce Motion read outside the view graph: the driver is built in `init`.
    private static var deviceReducedMotion: Bool { UIAccessibility.isReduceMotionEnabled }

    init(art: HeavyDivisionArt, materialStill: HeavyDivisionMaterialStill?, count: Int, running: Bool, runId: String,
         size: CGFloat = 18, settled: Bool = false, failed: [Bool] = [], onRest: (() -> Void)? = nil) {
        self.art = art
        self.materialStill = materialStill
        self.count = count
        self.running = running
        self.runId = runId
        self.size = size
        self.settled = settled
        self.failed = failed
        self.onRest = onRest
        let reduced = HeavyDivisionArtSource.reduced(motion: art.motion, deviceReduced: Self.deviceReducedMotion)
        // a run that is over, one this window already showed, one past its first round, or reduced motion: the finished pile at once
        let finished = !running || reduced || settled || HeavyDivisionDriver.hasPlayed(runId)
        _driver = State(initialValue: HeavyDivisionDriver(
            size: size, runId: runId, rest: finished ? count : 0, reduced: reduced, onRest: onRest))
    }

    /// The volume a flat cell wears for a material (the desktop's `${uid}-shade`).
    private static let shadeGradient = Gradient(stops: [
        .init(color: .white.opacity(0.5), location: 0),
        .init(color: .white.opacity(0.05), location: 0.5),
        .init(color: .black.opacity(0.25), location: 1),
    ])

    private static let overflow = CGFloat(HeavyDivisionPaint.ring) * 3

    var body: some View {
        let reduced = HeavyDivisionArtSource.reduced(motion: art.motion, deviceReduced: reduceMotion)
        let clock = HeavyDivisionPaint.clock(busy: moving || driver.busy, running: running, reduced: reduced)
        TimelineView(.animation(paused: !clock)) { context in
            let seconds = context.date.timeIntervalSinceReferenceDate
            let frame = driver.frame(now: seconds, count: count, running: running, reduced: reduced) { moving = $0 }
            let width = max(size, frame.width)
            Canvas { ctx, canvas in
                #if DEBUG
                let paintTime = HeavyDivisionDriver.galleryFrame ?? seconds
                #else
                let paintTime = seconds
                #endif
                draw(ctx, canvas: canvas, frame: frame, alive: running && !reduced, seconds: paintTime)
            }
            .frame(width: width + 2 * Self.overflow, height: size + 2 * Self.overflow)
            .frame(width: width, height: size)
        }
        .accessibilityHidden(true)
        .accessibilityIdentifier("heavy-division")
    }

    private func draw(_ ctx: GraphicsContext, canvas: CGSize, frame: HeavyDivisionFrame, alive: Bool, seconds: TimeInterval) {
        let measure = art.body
        let origin = CGAffineTransform(translationX: Self.overflow, y: Self.overflow)
        let material = materialStill.map { ctx.resolve(Image(uiImage: $0.image)) }
        let cells = frame.cells.map { cell in
            var paint = HeavyDivisionPaint.cell(
                x: Double(cell.x), r: Double(cell.r), face: Double(cell.face), tint: Double(cell.tint), phase: cell.phase,
                failed: cell.expert >= 0 && failed.indices.contains(cell.expert) && failed[cell.expert],
                shaded: art.shaded, alive: alive, seconds: seconds, size: Double(size), body: measure,
                hasMaterial: material != nil, isExpert: cell.expert >= 0, melt: Double(frame.melt)
            )
            paint.at = paint.at.concatenating(origin)
            paint.eyes = paint.eyes.concatenating(origin)
            return paint
        }
        // SVG's filter merges the original bodies over their blurred alpha ramp.
        if frame.untinted {
            let sigma = HeavyDivisionPaint.blur(melt: Double(frame.melt), size: Double(size))
            if sigma > 0 {
                drawMembrane(ctx, canvas: canvas, cells: cells, sigma: sigma)
            }
            for paint in cells where paint.membrane > 0.004 {
                fillBody(ctx, paint.at, opacity: paint.membrane)
            }
        }
        if let material, let rect = materialStill?.rect {
            for paint in cells where paint.ownMaterial > 0.004 {
                var picture = ctx
                picture.transform = paint.at
                picture.opacity = paint.ownMaterial
                picture.draw(material, in: rect)
            }
        }
        let ring = CGFloat(HeavyDivisionPaint.ringWidth(size: Double(size), span: Double(art.span)))
        let surface = Self.surface
        let shade = art.shadeBox
        for paint in cells {
            // the cell cut out of its neighbour by the surface's colour, and its body, as one group at the cell's tint
            if paint.solid > 0.004 {
                var solid = ctx
                solid.opacity = paint.solid
                solid.drawLayer { layer in
                    var cell = layer
                    cell.opacity = 1
                    cell.transform = paint.at
                    cell.fill(art.edge, with: .color(surface))
                    cell.stroke(art.edge, with: .color(surface), style: StrokeStyle(lineWidth: ring, lineJoin: .round))
                    // A failed expert's body is dimmed independently of its ring.
                    if paint.expertMaterial, let material, let rect = materialStill?.rect {
                        cell.opacity = paint.fill
                        cell.draw(material, in: rect)
                    } else {
                        fillBody(cell, paint.at, opacity: paint.fill)
                    }
                }
            }
            // the mock-up's volume on a flat cell that stands for a material, laid on the outline's own box
            if paint.shade > 0.004, let shade {
                var volume = ctx
                volume.opacity = paint.shade
                volume.transform = shade.box.concatenating(paint.at)
                volume.fill(shade.path, with: .radialGradient(
                    Self.shadeGradient, center: CGPoint(x: 0.34, y: 0.26), startRadius: 0, endRadius: 0.82))
            }
            // the eyes close toward their own middle inside the cell, and blink now and then while the cell lives
            if paint.eyesOpacity > 0.004, !art.eyes.isEmpty {
                var eyes = ctx
                eyes.transform = paint.eyes
                eyes.opacity = paint.eyesOpacity
                for eye in art.eyes {
                    if art.eyeStroke > 0 {
                        eyes.stroke(eye, with: .color(art.ink), style: StrokeStyle(lineWidth: art.eyeStroke, lineCap: .round))
                    } else {
                        eyes.fill(eye, with: .color(art.ink))
                    }
                }
            }
        }
    }

    private static let imageContext = CIContext(options: [.cacheIntermediates: false])

    /// Blur the combined silhouette, then apply the desktop's clamped alpha
    /// ramp. Use it as a mask so the edge takes the bot's colour at every alpha.
    private func drawMembrane(_ context: GraphicsContext, canvas: CGSize, cells: [DivisionCellPaint], sigma: Double) {
        let width = Int(ceil(canvas.width * displayScale))
        let height = Int(ceil(canvas.height * displayScale))
        guard let mask = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                   space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return }
        mask.translateBy(x: 0, y: CGFloat(height))
        mask.scaleBy(x: displayScale, y: -displayScale)
        mask.setFillColor(CGColor(gray: 1, alpha: 1))
        for paint in cells where paint.membrane > 0.004 {
            mask.saveGState()
            mask.concatenate(paint.at)
            mask.setAlpha(paint.membrane)
            mask.beginTransparencyLayer(auxiliaryInfo: nil)
            for part in art.bodies {
                mask.addPath(part.path.cgPath)
                mask.fillPath(using: part.evenOdd ? .evenOdd : .winding)
            }
            mask.endTransparencyLayer()
            mask.restoreGState()
        }
        guard let source = mask.makeImage() else { return }

        let blur = CIFilter.gaussianBlur()
        blur.inputImage = CIImage(cgImage: source)
        blur.radius = Float(sigma * displayScale)
        let ramp = CIFilter.colorMatrix()
        ramp.inputImage = blur.outputImage
        ramp.aVector = CIVector(x: 0, y: 0, z: 0, w: CGFloat(HeavyDivisionPaint.membraneAlphaScale))
        ramp.biasVector = CIVector(x: 0, y: 0, z: 0, w: CGFloat(HeavyDivisionPaint.membraneAlphaBias))
        let clamp = CIFilter.colorClamp()
        clamp.inputImage = ramp.outputImage
        let pixels = CGRect(x: 0, y: 0, width: width, height: height)
        guard let alpha = clamp.outputImage, let result = Self.imageContext.createCGImage(alpha, from: pixels) else { return }

        let rect = CGRect(x: 0, y: 0, width: CGFloat(width) / displayScale, height: CGFloat(height) / displayScale)
        var membrane = context
        membrane.clipToLayer { layer in
            layer.draw(Image(decorative: result, scale: displayScale), in: rect)
        }
        membrane.fill(Path(rect), with: .color(art.color))
    }

    /// The bot's body placed by `at`, composited whole at `opacity` (an SVG `<use>` with its opacity): its
    /// cross-sections overlap, so they are never faded one by one.
    private func fillBody(_ ctx: GraphicsContext, _ at: CGAffineTransform, opacity: Double) {
        let paint = { (cell: GraphicsContext) in
            var cell = cell
            cell.transform = at
            for part in art.bodies {
                cell.fill(part.path, with: .color(art.color), style: FillStyle(eoFill: part.evenOdd))
            }
        }
        guard opacity < 0.999 else { return paint(ctx) }
        var whole = ctx
        whole.opacity = opacity
        whole.drawLayer { layer in
            var inner = layer
            inner.opacity = 1
            paint(inner)
        }
    }
}
