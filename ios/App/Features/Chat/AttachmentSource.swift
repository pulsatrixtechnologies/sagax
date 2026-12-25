import CompanionCore
import UIKit
import UniformTypeIdentifiers

/// Resolve one original per clipboard item. Ask for its bytes only on Paste.
enum AttachmentSource {
    case picked(URL)
    case provider(NSItemProvider, UTType)

    @MainActor static func hasFiles(_ board: UIPasteboard) -> Bool {
        board.types.contains { id in
            guard let type = UTType(id) else { return false }
            return type == .fileURL || type == .data || isDocument(type)
        }
    }

    private static func isDocument(_ type: UTType) -> Bool {
        guard !type.conforms(to: .plainText), !type.conforms(to: .url) else { return false }
        return type.conforms(to: .threeDContent)
            || AttachmentPolicy.kind(forMIME: type.preferredMIMEType ?? "") == .file
    }

    static func pasted(_ providers: [NSItemProvider]) -> [Self] {
        providers.compactMap { provider in
            let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
            if types.contains(.fileURL) { return .provider(provider, .fileURL) }
            // A rich text selection often offers both RTF and plain text.
            let textSelection = provider.suggestedName == nil && types.contains { $0.conforms(to: .plainText) }
            if let type = types.first(where: { isDocument($0) && !(textSelection && $0 == .rtf) }) {
                return .provider(provider, type)
            }
            if let name = provider.suggestedName, !(name as NSString).pathExtension.isEmpty,
                let type = types.first(where: { $0 == .data || $0.conforms(to: .plainText) })
            {
                return .provider(provider, type)
            }
            return nil
        }
    }

    static func read(_ sources: [Self], existing: [PendingMessageAttachment], sharedHost: Bool) async throws
        -> [PendingMessageAttachment]
    {
        var imported: [PendingMessageAttachment] = []
        for source in sources {
            let used = (existing + imported).filter { $0.kind == .image }.reduce(0) { $0 + $1.bytes }
            let remaining = max(0, AttachmentPolicy.maximumTotalBytes - used)
            let candidate = try await source.read(remaining: remaining, sharedHost: sharedHost)
            try AttachmentPolicy.validate(existing + imported + [candidate], sharedHost: sharedHost)
            imported.append(candidate)
        }
        return imported
    }

    private func read(remaining: Int, sharedHost: Bool) async throws -> PendingMessageAttachment {
        switch self {
        case .picked(let url):
            return try ChatView.readImportedFile(url, remainingBytes: remaining, sharedHost: sharedHost)
        case .provider(let provider, let type):
            let suggested = provider.suggestedName
            // Provider URLs expire when the callback returns. Finish the bounded
            // copy there, including for security-scoped URLs from Files.
            return try await withCheckedThrowingContinuation { continuation in
                @Sendable func copy(_ url: URL?, _ error: Error?) {
                    continuation.resume(
                        with: Result {
                            if let error { throw error }
                            guard let url, url.isFileURL else {
                                throw AttachmentImportError.unreadable(suggested ?? String(localized: "that file"))
                            }
                            if type == .fileURL {
                                return try ChatView.readImportedFile(
                                    url, remainingBytes: remaining, sharedHost: sharedHost)
                            }
                            var name = suggested ?? url.lastPathComponent
                            if (name as NSString).pathExtension.isEmpty, let suffix = type.preferredFilenameExtension {
                                name += ".\(suffix)"
                            }
                            let inferred =
                                type == .data ? UTType(filenameExtension: (name as NSString).pathExtension) : type
                            return try ChatView.readImportedFile(
                                url, remainingBytes: remaining, sharedHost: sharedHost,
                                displayName: name, representation: inferred)
                        })
                }
                if type == .fileURL {
                    provider.loadItem(forTypeIdentifier: type.identifier) { item, error in
                        copy(
                            item as? URL ?? (item as? Data).flatMap { URL(dataRepresentation: $0, relativeTo: nil) },
                            error)
                    }
                } else {
                    provider.loadFileRepresentation(forTypeIdentifier: type.identifier, completionHandler: copy)
                }
            }
        }
    }
}
