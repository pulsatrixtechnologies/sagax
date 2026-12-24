// The Links tab's page previews: the page's title, its icon and, when it
// has one, its Open Graph image, read by LinkPresentation
// (`LPMetadataProvider`). Kept in memory and in Caches/link-previews for a
// week, so a list scrolled again does not fetch again; a page that cannot
// be read keeps the row's own title and the domain. A page is read only when
// the person asks ("Load preview" in the row's menu); a list on screen draws the
// copies it already has. Computer-only links (`LinkReach.computer`) are never
// fetched.
import CryptoKit
import LinkPresentation
import SwiftUI
import UIKit

struct LinkPreview {
    var title: String?
    var icon: UIImage?
    var image: UIImage?
}

@MainActor
final class LinkPreviewStore: ObservableObject {
    static let shared = LinkPreviewStore()

    @Published private(set) var previews: [String: LinkPreview] = [:]
    @Published private(set) var loading: Set<String> = []
    private let directory: URL?
    private let fetch: @MainActor (URL) async throws -> LPLinkMetadata
    private static let maxAge: TimeInterval = 7 * 24 * 3600
    private static let timeout: TimeInterval = 12

    init(directory: URL? = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("link-previews", isDirectory: true),
         fetch: @escaping @MainActor (URL) async throws -> LPLinkMetadata = LinkPreviewStore.read) {
        self.directory = directory
        self.fetch = fetch
        if let directory { try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true) }
    }

    func preview(for url: URL) -> LinkPreview? { previews[url.absoluteString] }

    func isLoading(_ url: URL) -> Bool { loading.contains(url.absoluteString) }

    /// The row is on screen: draws the copy kept from an earlier read, if any.
    func showSaved(_ url: URL) {
        let key = url.absoluteString
        guard previews[key] == nil, !loading.contains(key), let metadata = cached(key) else { return }
        Task { await show(metadata, key) }
    }

    /// The person asked for this page's preview: the kept copy, else the page.
    func load(_ url: URL) {
        let key = url.absoluteString
        guard previews[key] == nil, !loading.contains(key) else { return }
        loading.insert(key)
        Task {
            defer { loading.remove(key) }
            if let metadata = cached(key) {
                await show(metadata, key)
            } else if let metadata = try? await fetch(url) {
                store(metadata, key)
                await show(metadata, key)
            }
        }
    }

    private func show(_ metadata: LPLinkMetadata, _ key: String) async {
        let icon = await Self.image(metadata.iconProvider)
        let image = await Self.image(metadata.imageProvider)
        let title = metadata.title?.trimmingCharacters(in: .whitespacesAndNewlines)
        previews[key] = LinkPreview(title: title?.isEmpty == false ? title : nil, icon: icon, image: image)
    }

    private static func read(_ url: URL) async throws -> LPLinkMetadata {
        let provider = LPMetadataProvider()
        provider.timeout = timeout
        provider.shouldFetchSubresources = true
        return try await provider.startFetchingMetadata(for: url)
    }

    private static func image(_ provider: NSItemProvider?) async -> UIImage? {
        guard let provider, provider.canLoadObject(ofClass: UIImage.self) else { return nil }
        return await withCheckedContinuation { continuation in
            provider.loadObject(ofClass: UIImage.self) { object, _ in
                continuation.resume(returning: object as? UIImage)
            }
        }
    }

    // MARK: Disk cache

    private func file(_ key: String) -> URL? {
        let digest = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        return directory?.appendingPathComponent(digest + ".metadata")
    }

    private func cached(_ key: String) -> LPLinkMetadata? {
        guard let file = file(key),
              let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate,
              Date().timeIntervalSince(modified) < Self.maxAge,
              let data = try? Data(contentsOf: file)
        else { return nil }
        return try? NSKeyedUnarchiver.unarchivedObject(ofClass: LPLinkMetadata.self, from: data)
    }

    private func store(_ metadata: LPLinkMetadata, _ key: String) {
        guard let file = file(key),
              let data = try? NSKeyedArchiver.archivedData(withRootObject: metadata, requiringSecureCoding: true)
        else { return }
        try? data.write(to: file, options: .atomic)
    }
}
