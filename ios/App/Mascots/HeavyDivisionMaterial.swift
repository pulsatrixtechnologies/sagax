import CompanionCore
import SwiftUI
import WebKit

struct HeavyDivisionMaterial: Hashable, Encodable {
    let shape: MascotShape
    let avatarDef: MascotAvatarDef?
    let material: String
    let color: String
    let ink: String
    let depth: Double?
    let mood: String?
}

struct HeavyDivisionMaterialStill {
    let image: UIImage
    /// The material extends beyond the engine's 0...100 box.
    let rect: CGRect
}

/// One offscreen page runs the desktop's material painter. The row draws its
/// cached still in the native Canvas, reusing it for every cell.
@MainActor
final class HeavyDivisionMaterialRenderer: NSObject, WKNavigationDelegate {
    static let shared = HeavyDivisionMaterialRenderer()
    private struct Key: Hashable {
        let look: HeavyDivisionMaterial
        let px: Int
    }

    private var page: WKWebView?
    private var loading = false
    private var waiters: [CheckedContinuation<WKWebView?, Never>] = []
    private var pending: [Key: Task<HeavyDivisionMaterialStill?, Never>] = [:]
    private var cache: [Key: HeavyDivisionMaterialStill] = [:]

    func still(_ look: HeavyDivisionMaterial, px: Int) async -> HeavyDivisionMaterialStill? {
        let key = Key(look: look, px: px)
        if let cached = cache[key] { return cached }
        if let request = pending[key] { return await request.value }
        let request = Task { await render(key) }
        pending[key] = request
        let still = await request.value
        pending[key] = nil
        if let still {
            if cache.count >= 32 { cache.removeAll(keepingCapacity: true) }
            cache[key] = still
        }
        return still
    }

    private func render(_ key: Key) async -> HeavyDivisionMaterialStill? {
        guard let data = try? JSONEncoder().encode(key.look),
              var args = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let page = await readyPage() else { return nil }
        args["px"] = key.px
        guard let result = (try? await page.callAsyncJavaScript(
            "return await heavyDivisionMaterial(request);",
            arguments: ["request": args], contentWorld: .page
        )) as? [String: Any],
              let href = result["href"] as? String, href.hasPrefix("data:image/png;base64,"),
              let png = Data(base64Encoded: String(href.dropFirst("data:image/png;base64,".count))),
              let image = UIImage(data: png),
              let x = result["x"] as? Double, let y = result["y"] as? Double,
              let size = result["size"] as? Double else { return nil }
        return HeavyDivisionMaterialStill(image: image, rect: CGRect(x: x, y: y, width: size, height: size))
    }

    private func readyPage() async -> WKWebView? {
        if !loading, let page { return page }
        return await withCheckedContinuation { waiter in
            waiters.append(waiter)
            guard !loading else { return }
            guard let url = Bundle.main.url(forResource: "heavy-division-material", withExtension: "js"),
                  let script = try? String(contentsOf: url, encoding: .utf8) else {
                finishLoading(nil)
                return
            }

            let configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = .nonPersistent()
            configuration.userContentController.addUserScript(
                WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
            )
            let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 128, height: 128), configuration: configuration)
            view.navigationDelegate = self
            loading = true
            page = view
            view.loadHTMLString("""
                <!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
                <body></body>
                """, baseURL: nil)
        }
    }

    private func finishLoading(_ page: WKWebView?) {
        self.page = page
        loading = false
        let waiting = waiters
        waiters.removeAll()
        for waiter in waiting { waiter.resume(returning: page) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finishLoading(webView) }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finishLoading(nil)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        finishLoading(nil)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finishLoading(nil) }
}
