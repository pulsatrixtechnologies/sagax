import CompanionCore
import SwiftUI

struct WatchBotRowView: View {
    let row: WatchBotRow
    let selected: Bool
    let open: () -> Void
    @ScaledMetric(relativeTo: .title) private var nameSize = 27.0
    @ScaledMetric(relativeTo: .caption) private var roleSize = 13.0
    @ScaledMetric(relativeTo: .caption2) private var previewSize = 12.0

    var body: some View {
        GeometryReader { proxy in
            let scale = min(proxy.size.width / 208, proxy.size.height / 248)
            let small = proxy.size.width < 180
            let size = (small ? 111.6 : 116.4) * scale
            Button(action: open) {
                VStack(spacing: 0) {
                    Spacer(minLength: 0)
                    Group {
                        if selected {
                            Color.clear.anchorPreference(key: OwlAnchor.self, value: .bounds) { $0 }
                        } else {
                            WatchPresence(row: row, size: size, active: false)
                        }
                    }
                    .frame(maxWidth: size, maxHeight: size)
                    .aspectRatio(1, contentMode: .fit)
                    .layoutPriority(-1)
                    Text(verbatim: row.bot.name)
                        .font(.system(size: nameSize * (small ? 23 / 27 : 1), weight: .heavy))
                        .tracking(-0.4)
                        .lineLimit(1)
                    Text(verbatim: subtitle)
                        .font(.system(size: roleSize, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.6))
                        .lineLimit(1)
                        .padding(.top, 2 * scale)
                    if !row.lastWords.isEmpty {
                        Text(verbatim: row.lastWords)
                            .font(.system(size: previewSize, weight: .medium))
                            .foregroundStyle(.white.opacity(0.46))
                            .lineLimit(2, reservesSpace: true)
                            .frame(maxWidth: (small ? 166 : 150) * scale)
                            .padding(.top, (small ? 4 : 6) * scale)
                    }
                    Spacer(minLength: 0)
                }
                .fontDesign(.rounded)
                .minimumScaleFactor(0.75)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 12 * scale)
                .padding(.top, 28 * scale)
                .padding(.bottom, 10 * scale)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(Text(row.statusLabel))
        }
    }

    private var subtitle: String {
        var parts = [row.bot.title].filter { !$0.isEmpty }
        if let at = row.spokenAt, at > 0 {
            parts.append(Date(timeIntervalSince1970: at / 1000).formatted(date: .omitted, time: .shortened))
        }
        return parts.joined(separator: " · ")
    }
}

extension WatchBotRow {
    var statusLabel: LocalizedStringKey {
        switch state {
        case .working: "Working"
        case .cardToAnswer: "Card to answer"
        case .standingBy: "Standing by"
        }
    }
}

/// Both screens reserve the box. One owl above them follows its bounds.
struct OwlAnchor: PreferenceKey {
    static var defaultValue: Anchor<CGRect>? { nil }
    static func reduce(value: inout Anchor<CGRect>?, nextValue: () -> Anchor<CGRect>?) {
        value = nextValue() ?? value
    }
}

/// The same renderer and 256-point rig as the phone. Only the timing and
/// the small orbit belong to the watch stage.
struct WatchPresence: View {
    let row: WatchBotRow
    let size: CGFloat
    var active = true
    var compact = false
    @Environment(\.watchReduceMotion) private var reduced
    @Environment(\.watchDimmed) private var dim
    @Environment(\.scenePhase) private var phase

    var body: some View {
        GeometryReader { geometry in
            let box = min(size, geometry.size.height, geometry.size.width)
            let live = active && !reduced && !dim && phase == .active
            let look = row.bot.resolvedMascotLook
            let hex = MausColors.owlHex(look.engine?.bodyColor ?? row.bot.color)
            ZStack {
                if !dim {
                    Ellipse().fill(Color(hex: hex).opacity(0.3))
                        .frame(width: box * 0.6, height: box * 0.09)
                        .blur(radius: box / 24)
                        .offset(y: box * 0.485)
                }
                if look.character == .owl {
                    TimelineView(.animation(minimumInterval: 1 / 30, paused: !live)) { tick in
                        Canvas { context, canvas in
                            let t = tick.date.timeIntervalSinceReferenceDate
                            let frame = live ? movingFrame(t) : .still(row.pose, hop: 1)
                            if !compact && row.pose == .working {
                                orbit(in: &context, center: canvas.width / 2, box: box,
                                      color: Color(hex: hex), time: live ? t : 0)
                            }
                            OwlRenderer.draw(in: &context, canvas: canvas, box: box, hex: hex,
                                             skin: row.bot.resolvedMascotSkin, frame: frame, fxTime: nil)
                        }
                        .frame(width: box * 1.8, height: box * 1.8)
                    }
                } else {
                    MascotCharacterView(bot: row.bot, size: box)
                }
            }
            .position(x: geometry.size.width / 2, y: geometry.size.height / 2)
        }
        .accessibilityHidden(true)
    }

    private func movingFrame(_ t: Double) -> OwlRenderer.Frame {
        func cycle(_ period: Double) -> Double { (1 - cos(2 * .pi * t / period)) / 2 }
        var pose = OwlArt.pose(row.pose, t)
        if row.pose == .working {
            pose.y = -3.5 * cycle(0.33)
            pose.wing = 14 * cycle(0.17)
        }
        if row.pose == .sleepy { pose.tilt = 4 * cycle(4.6) }
        if row.pose != .success { pose.sy = 1 + 0.022 * cycle(3.4) }
        let phase = t.truncatingRemainder(dividingBy: 4.6) / 4.6
        let blink = phase < 0.955 ? (phase - 0.92) / 0.035 : (1 - phase) / 0.045
        return .init(pose: pose, pupil: OwlArt.gazeOffset(pose.gaze),
                     lid: row.pose == .sleepy ? pose.lid : max(pose.lid, blink))
    }

    private func orbit(in context: inout GraphicsContext, center: CGFloat, box: CGFloat, color: Color, time: Double) {
        var orbit = context
        orbit.translateBy(x: center, y: center)
        orbit.scaleBy(x: box * 1.8 / 200, y: box * 1.8 / 200)
        orbit.rotate(by: .degrees(time.truncatingRemainder(dividingBy: 2.4) * 150))
        for (radius, angle, opacity) in [(5.0, 0.0, 1.0), (3.6, -13.0, 0.55), (2.4, -11.0, 0.3)] {
            orbit.rotate(by: .degrees(angle))
            orbit.fill(OwlRenderer.circle(CGPoint(x: 0, y: -70), radius), with: .color(color.opacity(opacity)))
        }
    }
}
