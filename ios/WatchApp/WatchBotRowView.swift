import CompanionCore
import SwiftUI

struct WatchBotRowView: View {
    let row: WatchBotRow
    let flight: WatchFlight
    let recording: Bool
    let fromDeck: Bool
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
                    GeometryReader { slot in
                        let box = min(slot.size.width, slot.size.height)
                        let y = slot.frame(in: .named(row.id)).midY
                        WatchPresence(row: row, size: 120, floorOpacity: flight.page)
                            .frame(width: 120, height: 120)
                            .scaleEffect((box + (60 - box) * flight.travel) / 120)
                            .position(x: slot.size.width / 2, y: slot.size.height / 2 + (39 - y) * flight.travel)
                    }
                    .frame(maxWidth: size, maxHeight: size)
                    .aspectRatio(1, contentMode: .fit)
                    .layoutPriority(-1)
                    VStack(spacing: 0) {
                        Text(verbatim: row.bot.name)
                            .font(.system(size: nameSize * (small ? 23 / 27 : 1), weight: .heavy))
                            .tracking(-0.4)
                            .minimumScaleFactor(0.75)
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
                    }
                    .opacity(flight.page)
                    .scaleEffect(1 - 0.4 * flight.travel)
                    .offset(y: -70 * scale * flight.travel)
                    Spacer(minLength: 0)
                }
                .fontDesign(.rounded)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 12 * scale)
                .padding(.top, fromDeck ? 46 : 28 * scale)
                .padding(.bottom, recording ? 52 : 10 * scale)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .contentShape(Rectangle())
            }
            .coordinateSpace(name: row.id)
            .buttonStyle(.plain)
            .accessibilityValue(Text(row.statusLabel))
        }
    }

    private var subtitle: String {
        var parts = [row.bot.title].filter { !$0.isEmpty }
        if let time = row.replyTime() { parts.append(time) }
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

/// Each page owns its owl for the entire scroll and both directions of flight.
private struct WatchPresence: View {
    let row: WatchBotRow
    let size: CGFloat
    let floorOpacity: Double
    @Environment(\.watchReduceMotion) private var reduced
    @Environment(\.watchDimmed) private var dim
    @Environment(\.scenePhase) private var phase

    var body: some View {
        GeometryReader { geometry in
            let box = min(size, geometry.size.height, geometry.size.width)
            let live = !reduced && !dim && phase == .active
            let look = row.bot.resolvedMascotLook
            let hex = MausColors.owlHex(look.engine?.bodyColor ?? row.bot.color)
            ZStack {
                if !dim {
                    Ellipse().fill(Color(hex: hex).opacity(0.3 * floorOpacity))
                        .frame(width: box * 0.6, height: box * 0.09)
                        .blur(radius: box / 24)
                        .offset(y: box * 0.485)
                }
                if look.character == .owl {
                    if row.pose == .working {
                        TimelineView(.animation(minimumInterval: 1 / 30, paused: !live)) { tick in
                            Canvas { context, canvas in
                                orbit(in: &context, center: canvas.width / 2, box: box,
                                      color: Color(hex: hex), time: live ? tick.date.timeIntervalSinceReferenceDate : 0)
                            }
                            .frame(width: box * 1.8, height: box * 1.8)
                        }
                        .opacity(floorOpacity)
                    }
                    OwlMascotView(color: look.engine?.bodyColor ?? row.bot.color,
                                  skin: row.bot.resolvedMascotSkin, size: box,
                                  state: row.pose, animated: live,
                                  keepsLook: row.state == .cardToAnswer)
                } else {
                    MascotCharacterView(bot: row.bot, size: box)
                }
            }
            .position(x: geometry.size.width / 2, y: geometry.size.height / 2)
        }
        .accessibilityHidden(true)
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
