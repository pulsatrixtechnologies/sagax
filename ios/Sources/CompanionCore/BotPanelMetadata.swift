import Foundation

public struct BotPackageOrigin: Codable, Hashable, Sendable {
    public struct Publisher: Codable, Hashable, Sendable {
        public let name: String
    }

    public let source: String?
    public let name: String
    public let release: String
    public let publisher: Publisher?
    public let installId: String?
}

public struct BotPackageInstall: Decodable, Sendable {
    public let installId: String
    public let publisher: String
    public let status: String
}

public struct BotPanelRoles: Decodable, Sendable {
    public struct Node: Decodable, Sendable {
        public let slug: String
        public let name: String
        public let calls: Int

        public var role: RoleRef { RoleRef(slug: slug, name: name) }
    }

    public struct Event: Decodable, Sendable {
        public let at: Double
        public let reason: String?
        public let tool: String?
        public let refusedTool: String?
        public let threadId: String?
    }

    public struct Edge: Decodable, Sendable {
        public let from: String
        public let to: String
        public let count: Int
        public let history: [Event]
    }

    public struct Refusal: Decodable, Identifiable, Sendable {
        public struct Permission: Decodable, Sendable {
            public let operation: String
            public let path: String
            public let function: String?

            enum CodingKeys: String, CodingKey {
                case operation, path
                case function = "func"
            }

            public var objectKey: String? {
                let objects = [
                    "service/tickets": "tickets", "time/entries": "time", "schedule/entries": "schedule",
                    "company/companies": "companies", "company/contacts": "contacts", "project/projects": "projects",
                    "finance/agreements": "agreements", "company/configurations": "configurations", "finance/invoices": "invoices",
                ]
                let normalized = path.replacingOccurrences(of: ".", with: "/")
                    .trimmingCharacters(in: CharacterSet(charactersIn: "/")).lowercased()
                return objects.first { normalized == $0.key || normalized.hasPrefix($0.key + "/") }?.value
            }
        }

        public let id: String
        public let role: RoleRef
        public let permission: Permission
        public let member: String?
        public let lastAt: Double
        public let count: Int
        public var sentAt: Double?

        /// The wording key of a refusal's state line and the values its
        /// format takes: the one state has a single placeholder (the date),
        /// so the count is passed only to the other state.
        public static func stateLine(count: Int, when: String) -> (key: String, values: [String]) {
            count == 1 ? ("roles.refusal.state.one", [when]) : ("roles.refusal.state.other", [String(count), when])
        }
    }

    public let nodes: [Node]
    public let edges: [Edge]
    public var missing: [Refusal]

    public func recentRefusals(now: Date = .now) -> [Refusal] {
        let since = (now.timeIntervalSince1970 - 7 * 24 * 60 * 60) * 1000
        return missing.filter { $0.lastAt >= since }.sorted { $0.lastAt > $1.lastAt }
    }
}

extension CompanionClient {
    public func botPackageInstalls() async throws -> [BotPackageInstall] {
        struct Listing: Decodable { let installs: [BotPackageInstall]? }
        return try await send(makeRequest("GET", "/api/org-library"), as: Listing.self).installs ?? []
    }

    public func botPanelRoles(botId: String) async throws -> BotPanelRoles {
        try await send(makeRequest("GET", "/api/bots/\(botId)/roles"), as: BotPanelRoles.self)
    }

    public func sendBotPermissionRefusal(botId: String, id: String) async throws -> Double {
        struct Receipt: Decodable { let sentAt: Double }
        return try await send(makeRequest("POST", "/api/bots/\(botId)/roles/missing/send", body: ["id": id]),
                              as: Receipt.self).sentAt
    }
}
