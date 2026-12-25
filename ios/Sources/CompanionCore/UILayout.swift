import CoreFoundation
import Foundation

/// Native projection of the shared version 1 layout. Keep the stored document
/// intact when editing a zone so a phone can write it without losing web-only
/// zones, dynamic IDs or fields added by newer clients.
public struct UILayout {
    public static let key = "sagax.uiLayout.v1"
    public static let legacyComposerKey = "sagax.composerBarLayout.v1"
    public static let legacyUsageKey = "sagax.usagePillPlacement.v1"

    public enum Zone: String, CaseIterable {
        case botPage, botPanelSections, botPanelButtons, composerBar
        /// The iPhone's Duet layout (#9616): the top of the screen and the bar
        /// of places. The other clients keep both as they are stored.
        case duetHeader, duetPlaces

        public var items: [String] {
            switch self {
            case .botPage: ["panel:activity", "panel:library", "panel:coding"]
            case .botPanelSections: ["routines", "suggestions", "computer", "voiceChat", "taskList",
                                     "coding", "remoteSessions", "permissions", "provenance"]
            case .botPanelButtons: ["gear", "share", "close"]
            // Stop left the message bar (D-20261204-015): it stays beside a
            // working line, so the native zone never lists it. A saved order
            // that still holds it loses it on read and on write, the same way
            // src/lib/ui-layout/preference.ts drops it on the web.
            case .composerBar: ["plus", "model", "usage", "voice"]
            case .duetHeader: ["menu", "bot", "apps", "account"]
            case .duetPlaces: ["conversation", "tasks", "pages", "computer"]
            }
        }

        fileprivate var defaults: [String] {
            guard self == .botPage else { return items }
            return ["tab:general", "tab:outcomes", "tab:knowledge", "tab:stats",
                    "card:settings", "card:notifications", "card:channels", "card:accounts",
                    "card:more"] + items
        }
    }

    private var document: [String: Any] = ["version": 1]
    private var zones: [String: Any]

    public init(_ raw: String? = nil, legacyComposer: String? = nil, legacyUsage: String? = nil) {
        if let raw, let object = Self.object(raw), Self.number(object["version"]) == 1,
           let stored = object["zones"] as? [String: Any] {
            document = object
            zones = stored
        } else {
            zones = [:]
            if raw == nil {
                var legacy = legacyComposer.flatMap(Self.object) ?? [:]
                legacy["usagePlacement"] = legacyUsage
                if !legacy.isEmpty { zones[Zone.composerBar.rawValue] = legacy }
            }
        }
    }

    public var encoded: String? {
        var updated = document
        updated["zones"] = zones
        return Self.encode(updated)
    }

    public var legacyComposer: String? {
        let composer = state(.composerBar)
        return Self.encode(["order": composer.order + composer.hidden, "left": composer.left ?? 0])
    }

    public var usagePlacement: String {
        let value = state(.composerBar).fields["usagePlacement"] as? String ?? "inBar"
        return ["inBar", "above", "below"].contains(value) ? value : "inBar"
    }

    public func visible(_ zone: Zone, among candidates: [String]? = nil) -> [String] {
        let allowed = candidates ?? zone.items
        return state(zone).order.filter(allowed.contains)
    }

    public func hidden(_ zone: Zone) -> [String] {
        state(zone).hidden.filter(zone.items.contains)
    }

    /// The compact panel starts with its original grouped order until there
    /// is an order from the person's shared layout for that list.
    public func hasStoredOrder(_ zone: Zone) -> Bool {
        let fields = zones[zone.rawValue] as? [String: Any]
        return Self.ids(fields?["order"]).contains(where: zone.items.contains)
    }

    /// The top of Duet, on each side of the bot. With the bot hidden, what
    /// comes first stays on the left.
    public var duetSides: (left: [String], bot: Bool, right: [String]) {
        let shown = visible(.duetHeader)
        guard let bot = shown.firstIndex(of: "bot") else { return (Array(shown.prefix(1)), false, Array(shown.dropFirst())) }
        return (Array(shown.prefix(bot)), true, Array(shown.dropFirst(bot + 1)))
    }

    public func composerItems(beforeField: Bool) -> [String] {
        let composer = state(.composerBar)
        let left = composer.left ?? 0
        return beforeField ? Array(composer.order.prefix(left)) : Array(composer.order.dropFirst(left))
    }

    public mutating func toggle(_ zone: Zone, _ id: String) {
        // The Stop is not listed in the message bar, so it is never hidden or
        // shown here; the bar's other buttons hide and come back like the web.
        guard zone.items.contains(id), !["suggestions", "permissions"].contains(id) else { return }
        var current = state(zone)
        if let offset = current.hidden.firstIndex(of: id) {
            current.hidden.remove(at: offset)
            current.order.append(id)
        } else if let offset = current.order.firstIndex(of: id) {
            current.order.remove(at: offset)
            current.hidden.append(id)
            if let left = current.left, offset < left { current.left = left - 1 }
        }
        store(zone, current)
    }

    public mutating func move(_ zone: Zone, _ id: String, beside neighbour: String) {
        var current = state(zone)
        guard zone.items.contains(id), let from = current.order.firstIndex(of: id) else { return }
        if zone == .composerBar, neighbour == "field", let left = current.left {
            if from == left { current.left = left + 1 }
            if from == left - 1 { current.left = left - 1 }
        } else {
            guard let to = current.order.firstIndex(of: neighbour), from != to else { return }
            current.order.remove(at: from)
            current.order.insert(id, at: to)
            if let left = current.left {
                if from < left && to >= left { current.left = left - 1 }
                if from >= left && to < left { current.left = left + 1 }
            }
        }
        store(zone, current)
    }

    public mutating func reset(_ zone: Zone) {
        var current = state(zone)
        current.hidden.removeAll(where: zone.items.contains)
        current.order.removeAll(where: zone.items.contains)
        current.order = Self.filled(current.order, hidden: current.hidden, defaults: zone.defaults)
        if zone == .composerBar { current.left = 1 }
        store(zone, current)
    }

    private struct State {
        var fields: [String: Any]
        var order: [String]
        var hidden: [String]
        var left: Int?
    }

    private func state(_ zone: Zone) -> State {
        let fields = zones[zone.rawValue] as? [String: Any] ?? [:]
        var hidden = Self.ids(fields["hidden"])
        var order = Self.ids(fields["order"]).filter { !hidden.contains($0) }
        guard zone == .composerBar else {
            return State(fields: fields, order: Self.filled(order, hidden: hidden, defaults: zone.defaults), hidden: hidden)
        }
        hidden = hidden.filter(zone.items.contains)
        order = order.filter(zone.items.contains)
        let storedLeft = Self.number(fields["left"]) ?? 1
        // The saved split less the Stop the bar no longer has
        // (`leftWithoutDropped` on the web): the buttons that stay on the
        // left side of the field do not cross it because a saved document
        // still lists its Stop.
        let savedOrder = Self.ids(fields["order"])
        let droppedLeft = savedOrder.prefix(max(0, Int(storedLeft))).filter { !zone.items.contains($0) }.count
        let leftRaw = storedLeft - Double(droppedLeft)
        // Then the split stays on the same button once the order is filled
        // (`composerLeftAfterFill` on the web): the anchor is the last button
        // left of the field in the order the bar still knows (`order`: known
        // ids, not hidden), never an index into the raw saved order.
        let filled = Self.filled(order, hidden: hidden, defaults: zone.defaults)
        let left: Int
        if order.isEmpty {
            left = Int(max(0, min(Double(filled.count), leftRaw)))
        } else {
            let anchor = Int(max(0, min(Double(order.count), leftRaw)))
            left = anchor == 0 ? 0 : (filled.firstIndex(of: order[anchor - 1]) ?? anchor - 1) + 1
        }
        return State(fields: fields, order: filled, hidden: hidden, left: left)
    }

    private mutating func store(_ zone: Zone, _ state: State) {
        var record = state.fields
        record["order"] = state.order
        record["hidden"] = state.hidden
        if zone == .composerBar { record["left"] = state.left }
        zones[zone.rawValue] = record
    }

    private static func filled(_ order: [String], hidden: [String], defaults: [String]) -> [String] {
        var result = order
        for (index, id) in defaults.enumerated() where !result.contains(id) && !hidden.contains(id) {
            let previous = defaults.prefix(index).reversed().compactMap { result.firstIndex(of: $0) }.first
            result.insert(id, at: previous.map { $0 + 1 } ?? 0)
        }
        return result
    }

    private static func ids(_ value: Any?) -> [String] {
        var seen = Set<String>()
        return (value as? [Any] ?? []).compactMap { $0 as? String }
            .filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    private static func number(_ value: Any?) -> Double? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              number.doubleValue.isFinite else { return nil }
        return number.doubleValue
    }

    private static func object(_ raw: String) -> [String: Any]? {
        (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any]
    }

    private static func encode(_ object: [String: Any]) -> String? {
        guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }
}
