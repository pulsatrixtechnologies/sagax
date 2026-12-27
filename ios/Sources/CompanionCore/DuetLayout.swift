// Duet, the iPhone's own layout (#9616): one conversation with the person's
// Primary Bot, whose face stands at the top of the screen.
//
// This file holds what the layout decides, with no view: who the Primary Bot
// is, what to ask when there is none or when it went away, and the look to go
// back to when the person leaves Duet. The role itself stays the server's
// (`PrimaryBotRules`); Duet never picks a bot for the person.
import Foundation

/// Who stands at the top of Duet.
public enum DuetPrimary: Equatable, Sendable {
    /// The fleet has not arrived; the last Primary Bot seen here, if any.
    case waiting(Bot?)
    case ready(Bot)
    /// Nobody holds the role: the page asks who takes it.
    case missing(DuetDeparture?)

    public var bot: Bot? {
        switch self {
        case let .ready(bot): bot
        case let .waiting(last): last
        case .missing: nil
        }
    }
}

/// The Primary Bot Duet had, and what became of it.
public struct DuetDeparture: Equatable, Sendable {
    public enum Reason: Equatable, Sendable { case archived, deleted, unassigned }
    public let bot: Bot
    public let reason: Reason

    public init(bot: Bot, reason: Reason) {
        self.bot = bot
        self.reason = reason
    }
}

public enum DuetRules {
    /// More bots than this and the page offers a search.
    public static let searchThreshold = 6

    /// - Parameters:
    ///   - loaded: the fleet has been read from this server.
    ///   - viewerId: nil while the server has not said who is looking.
    ///   - last: the Primary Bot Duet showed last on this connection.
    public static func primary(in bots: [Bot], loaded: Bool, viewerId: String?, last: @autoclosure () -> Bot?) -> DuetPrimary {
        let holders = bots.filter { $0.chiefOfStaff == true && $0.hidden != true }
        if let mine = holders.first(where: { bot in viewerId.map { PrimaryBotRules.viewerOwns(bot, viewerId: $0) } ?? true }) {
            return .ready(mine)
        }
        guard loaded, viewerId != nil else { return .waiting(last()) }
        guard let last = last() else { return .missing(nil) }
        guard let now = bots.first(where: { $0.id == last.id }) else {
            return .missing(DuetDeparture(bot: last, reason: .deleted))
        }
        return .missing(DuetDeparture(bot: now, reason: now.hidden == true ? .archived : .unassigned))
    }

    /// Duet's first screen no longer shows the conversation with `botId`:
    /// another conversation stands over it, the person left Duet, or the
    /// Primary Bot is another one or nobody. A call in that conversation ends
    /// then, as it does when any conversation is left. While the fleet is
    /// read again the same conversation comes back: nothing was left.
    public static func leftFirstScreen(covered: Bool, worn: Bool, primary: DuetPrimary, botId: String) -> Bool {
        if covered || !worn { return true }
        switch primary {
        case let .ready(bot): return bot.id != botId
        case .missing: return true
        case .waiting: return false
        }
    }

    /// The bots the page offers: the viewer's own, by name. The bot chosen
    /// first is the current Primary Bot when there is one, else the first.
    public static func choices(_ bots: [Bot], viewerId: String) -> [Bot] {
        PrimaryBotRules.choices(bots, viewerId: viewerId, currentId: nil)
    }

    /// What a bot says it takes care of: its description, else its role.
    public static func duty(_ bot: Bot) -> String {
        let words = bot.description.trimmingCharacters(in: .whitespacesAndNewlines)
        return words.isEmpty ? bot.title.trimmingCharacters(in: .whitespacesAndNewlines) : words
    }
}

public extension ThemeSelection {
    /// True when Duet is worn in either appearance.
    var wearsDuet: Bool { skin(deviceDark: true).isDuet || skin(deviceDark: false).isDuet }

    /// The same choice on a surface that has no Duet layout (the iPad): the
    /// stored skins do not move, only what is worn.
    var withoutDuet: ThemeSelection {
        var next = self
        next.fixedSkin = fixedSkin.withoutDuet
        next.lightSkin = lightSkin.withoutDuet
        next.darkSkin = darkSkin.withoutDuet
        next.computerSkin = computerSkin?.withoutDuet
        return next
    }

    /// The look worn before Duet, as stored on the phone (`encodedLook`).
    init?(encodedLook data: Data) {
        guard let stored = try? JSONDecoder().decode(StoredLook.self, from: data), let mode = ThemeMode(rawValue: stored.mode) else { return nil }
        self.init(mode: mode, fixedSkin: stored.fixed, lightSkin: stored.light, darkSkin: stored.dark,
                  computerSkin: stored.computer,
                  tint: stored.tint.flatMap(SkinTint.init(rawValue:)), depth: stored.depth.flatMap(SkinDepth.init(rawValue:)) ?? .accent,
                  texture: stored.texture.flatMap(SkinTexture.init(rawValue:)) ?? .none,
                  computerTint: stored.computerTint.flatMap(SkinTint.init(rawValue:)))
    }

    var encodedLook: Data? {
        try? JSONEncoder().encode(StoredLook(
            mode: mode.rawValue, fixed: fixedSkin, light: lightSkin, dark: darkSkin, computer: computerSkin,
            tint: tint?.rawValue, depth: depth.rawValue, texture: texture.rawValue, computerTint: computerTint?.rawValue))
    }

    /// This selection wearing `look` again: its skins and variant, the font
    /// and everything else as they are now.
    func wearing(_ look: ThemeSelection) -> ThemeSelection {
        var next = self
        next.fixedSkin = look.fixedSkin
        next.lightSkin = look.lightSkin
        next.darkSkin = look.darkSkin
        next.tint = look.tint
        next.depth = look.depth
        next.texture = look.texture
        if mode == .computer {
            next.computerSkin = look.computerSkin ?? .sagaxDark
            next.computerTint = look.computerTint
        } else {
            next.mode = look.mode
            if look.mode == .computer { next.computerSkin = look.computerSkin; next.computerTint = look.computerTint }
        }
        return next
    }
}

private struct StoredLook: Codable {
    var mode: String
    var fixed, light, dark: SkinID
    var computer: SkinID?
    var tint, depth, texture, computerTint: String?
}

// MARK: - The drawer

/// One pull on Duet's drawer, from the finger down to the drawer wholly open
/// or shut. Places go from 0 (shut) to 1 (open).
public struct DuetDrawerPull: Equatable, Sendable {
    private var start: Double?
    public init() {}

    public var active: Bool { start != nil }

    /// Where the drawer stands under the finger.
    public mutating func moved(by distance: Double, from place: Double) -> Double {
        let from = start ?? place
        start = from
        return from + distance
    }

    /// The finger let go, on its way to `distance`: whether the drawer opens.
    /// Nil when the pull is already over.
    public mutating func ended(by distance: Double) -> Bool? {
        guard let from = start else { return nil }
        start = nil
        return from + distance > 0.5
    }

    /// The system took the gesture: the drawer goes to the nearer end.
    public mutating func interrupted(at place: Double) -> Bool? {
        guard start != nil else { return nil }
        start = nil
        return place > 0.5
    }
}

// MARK: - The turn's Stop

public extension DuetRules {
    /// Whether the message bar's round is the turn's Stop. When it is not
    /// drawn as one (words to send, a call, a voice note, the bar tucked away
    /// for an answer in a card), the working line in the thread holds the Stop.
    static func stopsInBar(typed: Bool, onCall: Bool, recording: Bool, tucked: Bool) -> Bool {
        !typed && !onCall && !recording && !tucked
    }
}

// MARK: - The call page

public extension DuetRules {
    /// How long the bot takes from the middle of the screen back to the header.
    static func callReturnDuration(still: Bool) -> Double { still ? 0.22 : 0.5 }

    /// How far the call page still stands once the call is over: 1 the bot in
    /// the middle of the screen, 0 back in the header, `elapsed` seconds after
    /// the hang-up. The way in is a spring (response 0.55, damping 0.84); this
    /// is the same spring read from the clock, so the way out is drawn step
    /// by step even while the conversation under it is busy with the end of
    /// the call. `still`: Reduce Motion, a short ease.
    static func callReturn(elapsed: Double, still: Bool) -> Double {
        guard elapsed > 0 else { return 1 }
        guard elapsed < callReturnDuration(still: still) else { return 0 }
        if still {
            let step = elapsed / 0.2
            guard step < 1 else { return 0 }
            return 1 - step * step * (3 - 2 * step)
        }
        let omega = 2 * Double.pi / 0.55, damping = 0.84
        let decay = damping * omega, swing = omega * (1 - damping * damping).squareRoot()
        let left = exp(-decay * elapsed) * (cos(swing * elapsed) + decay / swing * sin(swing * elapsed))
        return min(1, max(0, left))
    }
}
