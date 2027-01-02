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
        case botPage, botPanelSections, botPanelButtons, composerBar, pinnedWidget, dotWidget, dotWatch
        /// The iPhone's Duet layout (#9616): the top of the screen and the bar
        /// of places. The other clients keep both as they are stored.
        case duetHeader, duetPlaces
        /// The rest of Duet: the two rounds beside the message bar during a
        /// call, the drawer's sections, and the parts that stand alone and
        /// are only shown or hidden. Kept as stored by the other clients too.
        case duetCall, duetDrawer, duetParts
        /// The reference layout's message bar: the microphone is a button like
        /// the others there. Until it is edited it follows `composerBar`.
        case grokBar
        /// The rest of that layout: the rows of the + card, the filters over
        /// the search results, and the parts that stand in a place of their own.
        case grokCard, grokSearch, grokParts
        /// The desktop's own zones for the choices its settings open on: the
        /// reference layout draws them the same way.
        case appearanceChoices, reviewChoices

        /// The buttons stand on the two sides of the message field.
        public var hasField: Bool { self == .composerBar || self == .grokBar }

        public var items: [String] {
            switch self {
            case .dotWatch: ["dotIdentity", "dotRead", "dotDictate", "dotCall"]
            case .dotWidget: ["dotIdentity", "dotWrite", "dotDictate", "dotCall"]
            case .pinnedWidget: ["pinHeader", "pinFirst", "pinSecond", "pinRetry"]
            case .botPage: ["panel:activity", "panel:library", "panel:coding"]
            case .botPanelSections: ["routines", "suggestions", "computer", "voiceChat", "taskList",
                                     "coding", "remoteSessions", "permissions", "provenance"]
            case .botPanelButtons: ["gear", "share", "close"]
            // Stop left the message bar (D-20261204-015): it stays beside a
            // working line, so the native zone never lists it. A saved order
            // that still holds it loses it on read and on write, the same way
            // src/lib/ui-layout/preference.ts drops it on the web.
            case .composerBar: ["plus", "model", "context", "usage", "voice"]
            case .duetHeader: ["menu", "threads", "pods", "bot", "apps", "account"]
            case .duetPlaces: ["conversation", "tasks", "pages", "computer"]
            case .duetCall: ["callMute", "callEnd"]
            case .duetDrawer: ["topics", "bots"]
            case .duetParts: ["dictation", "working", "disclaimer", "emptyCard", "callMenu", "drawerSearch", "drawerSettings"]
            case .grokBar: ["plus", "usage", "dictation", "voice"]
            case .grokCard: ["photos", "camera", "scan", "files"]
            case .grokSearch: SearchScope.allCases.map(\.rawValue)
            case .grokParts: ["homeCreate", "homeApps", "homeSearch", "chatMenu", "searchFilters"]
            case .appearanceChoices: ["skinMode", "botAccent"]
            case .reviewChoices: ["reviewMode", "exceptions"]
            }
        }

        /// Whether the order of this zone's items is drawn. The parts of
        /// `duetParts` and of `grokParts` each stand in a place of their own:
        /// they are shown or hidden, never moved.
        public var ordered: Bool { self != .duetParts && self != .grokParts }

        fileprivate var defaults: [String] {
            if self == .composerBar { return items.filter { $0 != "context" } }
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
    /// comes before the apps and the account stays on the left, and at least
    /// the first button.
    public var duetSides: (left: [String], bot: Bool, right: [String]) {
        let shown = visible(.duetHeader)
        guard let bot = shown.firstIndex(of: "bot") else {
            let capsule = Set(["apps", "account"])
            let head = max(1, shown.prefix { !capsule.contains($0) }.count)
            return (Array(shown.prefix(head)), false, Array(shown.dropFirst(head)))
        }
        return (Array(shown.prefix(bot)), true, Array(shown.dropFirst(bot + 1)))
    }

    /// One side of Duet's top as it is drawn, each piece at its own place in
    /// the person's order: the apps and the account that follow each other
    /// share one capsule, every other button stands alone.
    public static func duetRuns(_ ids: [String]) -> [[String]] {
        let capsule = Set(["apps", "account"])
        var runs: [[String]] = []
        for id in ids {
            if capsule.contains(id), let last = runs.last, last.allSatisfy(capsule.contains) {
                runs[runs.count - 1].append(id)
            } else {
                runs.append([id])
            }
        }
        return runs
    }

    /// Whether a part of Duet that is only shown or hidden is drawn.
    public func shows(_ part: String, in zone: Zone = .duetParts) -> Bool {
        !hidden(zone).contains(part)
    }

    /// The rounds beside the message bar during a call, in the person's
    /// order. Each one can be hidden, the round that hangs up included: the
    /// person decides what stands on their call page [M-20261220-058].
    public var duetCallButtons: [String] { visible(.duetCall) }

    public func composerItems(beforeField: Bool, in zone: Zone = .composerBar) -> [String] {
        let composer = state(zone)
        let left = composer.left ?? 0
        return beforeField ? Array(composer.order.prefix(left)) : Array(composer.order.dropFirst(left))
    }

    private static let seats = ComposerRules("seats")

    private func savedBar() -> [String: Any] {
        let raw = state(.composerBar)
        var record = raw.fields
        record["order"] = raw.order
        record["hidden"] = raw.hidden
        record["left"] = raw.left
        return record
    }

    private func drawnBar(two: Bool) -> [String: Any] {
        let saved = savedBar()
        return Self.seats.call("read", [saved, two ? "two" : "one"]) as? [String: Any] ?? saved
    }

    /// The legacy mirror keeps the saved order. Views and editors read seats.
    public func seatedItems(beforeField: Bool, in zone: Zone, two: Bool, editing: Bool = false) -> [String] {
        guard zone == .composerBar else { return composerItems(beforeField: beforeField, in: zone) }
        let bar = drawnBar(two: two)
        let order = Self.ids(bar["order"])
        let left = bar["left"] as? Int ?? 0
        let side = beforeField ? Array(order.prefix(left)) : Array(order.dropFirst(left))
        return !editing && bar["paired"] as? Bool == true ? side.filter { $0 != "usage" } : side
    }

    public func pairedMeters(two: Bool) -> Bool { drawnBar(two: two)["paired"] as? Bool == true }

    public func hiddenSeats(_ zone: Zone, two: Bool) -> [String] {
        zone == .composerBar ? Self.ids(drawnBar(two: two)["hidden"]) : hidden(zone)
    }

    private mutating func editBar(_ id: String, two: Bool, change: (inout State) -> Void) {
        let bar = drawnBar(two: two)
        var next = State(fields: bar, order: Self.ids(bar["order"]), hidden: Self.ids(bar["hidden"]), left: bar["left"] as? Int)
        change(&next)
        var record = next.fields
        record.removeValue(forKey: "paired")
        record["order"] = next.order
        record["hidden"] = next.hidden
        record["left"] = next.left
        if let result = Self.seats.call("edit", [savedBar(), two ? "two" : "one", id, record]) as? [String: Any] {
            zones[Zone.composerBar.rawValue] = result
        }
    }

    // MARK: - Duet's ways back to Customize

    /// The parts of Duet that always lead to Customize: touch and hold on the
    /// + or on a place opens it; the apps, the account and the drawer's
    /// Settings open Settings, where Appearance holds it. The model button is
    /// not one of them: it is drawn only for a person who may change the model.
    public static var duetWays: [(zone: Zone, id: String)] {
        [
            (zone: .composerBar, id: "plus"),
            (zone: .duetPlaces, id: "conversation"), (zone: .duetPlaces, id: "tasks"),
            (zone: .duetPlaces, id: "pages"), (zone: .duetPlaces, id: "computer"),
            (zone: .duetHeader, id: "apps"), (zone: .duetHeader, id: "account"),
            (zone: .duetParts, id: "drawerSettings"),
        ]
    }

    /// The ways to Customize that are on screen in Duet.
    public var duetWaysShown: [(zone: Zone, id: String)] {
        var shown: [(zone: Zone, id: String)] = []
        for way in Self.duetWays where !hidden(way.zone).contains(way.id) { shown.append(way) }
        return shown
    }

    /// The one way to Customize left on screen in Duet: every part hides but
    /// this one, or nothing would lead back to Customize nor to Settings
    /// [D-20261225-004].
    public func isLastDuetWay(_ zone: Zone, _ id: String) -> Bool {
        let shown = duetWaysShown
        return shown.count == 1 && shown[0].zone == zone && shown[0].id == id
    }

    /// The layout Duet draws: a stored layout with every way hidden (saved
    /// under another look, or by another client) keeps its + on screen, at
    /// the message bar's leading end, where it stands by default.
    public var drawnInDuet: UILayout {
        guard duetWaysShown.isEmpty else { return self }
        var kept = self
        kept.toggle(.composerBar, "plus")
        let first = kept.composerItems(beforeField: true).first ?? kept.composerItems(beforeField: false).first
        if let first, first != "plus" { kept.move(.composerBar, "plus", beside: first) }
        if kept.composerItems(beforeField: true).first != "plus" { kept.move(.composerBar, "plus", beside: "field") }
        return kept
    }

    /// Hides or shows `id`. With `keepingDuetWay`, the last way to Customize
    /// on screen in Duet stays shown.
    public mutating func toggle(_ zone: Zone, _ id: String, keepingDuetWay: Bool = false, two: Bool = false) {
        // The Stop is not listed in the message bar, so it is never hidden or
        // shown here; the bar's other buttons hide and come back like the web.
        guard zone.items.contains(id), !["suggestions", "permissions"].contains(id) else { return }
        if keepingDuetWay, isLastDuetWay(zone, id) { return }
        func change(_ current: inout State) {
            if let offset = current.hidden.firstIndex(of: id) {
                current.hidden.remove(at: offset)
                current.order.append(id)
            } else if let offset = current.order.firstIndex(of: id) {
                current.order.remove(at: offset)
                current.hidden.append(id)
                if let left = current.left, offset < left { current.left = left - 1 }
            }
        }
        if zone == .composerBar {
            editBar(id, two: two, change: change)
            return
        }
        var current = state(zone)
        change(&current)
        store(zone, current)
    }

    public mutating func move(_ zone: Zone, _ id: String, beside neighbour: String, two: Bool = false) {
        func change(_ current: inout State) {
            guard zone.items.contains(id), let from = current.order.firstIndex(of: id) else { return }
            if zone.hasField, neighbour == "field", let left = current.left {
                // past a button this device does not list (the usage pill on a
                // phone), too: it lands on the other side, against the field
                current.order.remove(at: from)
                current.order.insert(id, at: from >= left ? left : left - 1)
                current.left = from >= left ? left + 1 : left - 1
            } else {
                guard let to = current.order.firstIndex(of: neighbour), from != to else { return }
                current.order.remove(at: from)
                current.order.insert(id, at: to)
                if let left = current.left {
                    if from < left && to >= left { current.left = left - 1 }
                    if from >= left && to < left { current.left = left + 1 }
                }
            }
        }
        if zone == .composerBar {
            editBar(id, two: two, change: change)
            return
        }
        var current = state(zone)
        change(&current)
        store(zone, current)
    }

    public mutating func reset(_ zone: Zone) {
        var current = state(zone)
        if zone == .composerBar {
            current.fields["ringPins"] = NSNull()
            current.fields["contextKept"] = NSNull()
        }
        current.hidden.removeAll(where: zone.items.contains)
        current.order.removeAll(where: zone.items.contains)
        current.order = Self.filled(current.order, hidden: current.hidden, defaults: zone.defaults)
        if zone.hasField { current.left = 1 }
        store(zone, current)
    }

    private struct State {
        var fields: [String: Any]
        var order: [String]
        var hidden: [String]
        var left: Int?
    }

    private func state(_ zone: Zone) -> State {
        let fields = zones[zone.rawValue] as? [String: Any] ?? (zone == .grokBar ? grokBarSeed : [:])
        var hidden = Self.ids(fields["hidden"])
        var order = Self.ids(fields["order"]).filter { !hidden.contains($0) }
        guard zone.hasField else {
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

    /// The reference layout's bar before it is edited: the shared bar's order
    /// and hidden buttons, the microphone where that bar has it by default.
    private var grokBarSeed: [String: Any] {
        let bar = state(.composerBar)
        let known = Zone.grokBar.items
        let left = bar.order.prefix(bar.left ?? 0).filter(known.contains).count
        return ["order": bar.order.filter(known.contains), "hidden": bar.hidden.filter(known.contains), "left": left]
    }

    private mutating func store(_ zone: Zone, _ state: State) {
        var record = state.fields
        record["order"] = state.order
        record["hidden"] = state.hidden
        if zone.hasField { record["left"] = state.left }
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
