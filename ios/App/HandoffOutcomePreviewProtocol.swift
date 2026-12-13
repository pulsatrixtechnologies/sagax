#if DEBUG
import Foundation

/// Offline UI fixture for the expired teammate work (D-20261210-007,
/// ios/parity/handoff-outcome-preview.py): serves each work thread's page
/// from the bundled preview file and refuses everything else.
final class HandoffOutcomePreviewProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let parts = request.url?.path.split(separator: "/").map(String.init) ?? []
        guard request.httpMethod == "GET", parts.count == 4, parts[0] == "api", parts[1] == "threads", parts[3] == "messages",
              let url = Bundle.main.url(forResource: "HandoffOutcomePreview", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let fixture = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let page = (fixture["threads"] as? [String: Any])?[parts[2]],
              let body = try? JSONSerialization.data(withJSONObject: page) else {
            client?.urlProtocol(self, didFailWithError: URLError(.resourceUnavailable))
            return
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
#endif
