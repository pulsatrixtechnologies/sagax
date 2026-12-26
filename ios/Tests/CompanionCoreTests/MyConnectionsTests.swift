import Foundation
import XCTest
@testable import CompanionCore

final class MyConnectionsTests: XCTestCase {
    private let client = CompanionClient(
        connection: Connection(name: "Test", host: "127.0.0.1", port: 8810),
        token: "paired-token"
    )

    func testDecodesTheSection() throws {
        let json = #"""
        {"github":{"state":"pending","deviceFlow":true,"userCode":"ABCD-1234","verificationUri":"https://github.com/login/device","expiresAt":1},
         "servers":[{"name":"linear","kind":"remote","type":"http","url":"https://mcp.linear.app/mcp","domain":"mcp.linear.app","auth":"oauth","tokenConfigured":false,"enabled":true,"addedAt":1,"authState":"needs_sign_in"},
                    {"name":"gh","kind":"stdio","command":"npx","args":[],"envKeys":["GITHUB_TOKEN"],"runsIn":"environment","enabled":false,"addedAt":1,"authState":"ready"}],
         "sandbox":true}
        """#
        let data = try JSONDecoder().decode(MyConnections.self, from: Data(json.utf8))
        XCTAssertEqual(data.github.userCode, "ABCD-1234")
        XCTAssertTrue(data.waiting)
        XCTAssertTrue(data.servers[0].offersSignIn)
        XCTAssertFalse(data.servers[1].isRemote)
        XCTAssertFalse(data.servers[1].enabled)
    }

    /// A tailnet server names its path once on its row, and a server the mount
    /// leaves out of the turns says why in place of "ready", the way the
    /// desktop's row says it (`PersonalServers.tsx`).
    func testRowNamesTheTailnetPathAndWhyATurnLeavesItOut() throws {
        let json = #"""
        {"github":{"state":"none"},
         "servers":[{"name":"lab","kind":"remote","type":"http","url":"http://workstation.example.ts.net:9001/mcp","domain":"workstation.example.ts.net","tailnet":true,"pathState":"route_not_ready","auth":"none","enabled":true,"addedAt":1,"authState":"ready"},
                    {"name":"box","kind":"remote","type":"http","url":"http://workstation.example.ts.net:9002/mcp","domain":"workstation.example.ts.net","tailnet":true,"pathState":"tailnet_off","auth":"none","enabled":true,"addedAt":1,"authState":"ready"},
                    {"name":"wiki","kind":"remote","type":"http","url":"http://workstation.example.ts.net:9003/mcp","domain":"workstation.example.ts.net","tailnet":true,"auth":"none","enabled":true,"addedAt":1,"authState":"ready"},
                    {"name":"notes","kind":"remote","type":"http","url":"https://mcp.example.com/mcp","domain":"mcp.example.com","auth":"oauth","enabled":true,"addedAt":1,"authState":"needs_sign_in"},
                    {"name":"gh","kind":"stdio","command":"npx","args":[],"envKeys":[],"runsIn":"environment","enabled":true,"addedAt":1,"authState":"ready"}],
         "sandbox":true}
        """#
        let servers = try JSONDecoder().decode(MyConnections.self, from: Data(json.utf8)).servers
        XCTAssertTrue(servers[0].tailnet)
        XCTAssertEqual(servers[0].pathState, "route_not_ready")
        XCTAssertFalse(servers[3].tailnet)
        XCTAssertNil(servers[3].pathState)
        let words: (String) -> String = { $0 }
        XCTAssertEqual(servers[0].rowLine(words), "workstation.example.ts.net · on your Tailscale network · \(MyConnections.Server.pathStateWords["route_not_ready"]!)")
        XCTAssertEqual(servers[1].rowLine(words), "workstation.example.ts.net · on your Tailscale network · \(MyConnections.Server.pathStateWords["tailnet_off"]!)")
        // nothing blocks it: the path once, then its sign-in state
        XCTAssertEqual(servers[2].rowLine(words), "workstation.example.ts.net · on your Tailscale network · ready")
        // an address off any tailnet never names one
        XCTAssertEqual(servers[3].rowLine(words), "mcp.example.com · sign-in needed")
        XCTAssertEqual(servers[4].rowLine(words), "npx in your server environment · ready")
    }

    /// A port on the person's own computer names that path once, and says when
    /// that computer is away instead of "ready".
    func testRowNamesTheOwnComputerPathAndAComputerThatIsAway() throws {
        let json = #"""
        {"github":{"state":"none"},
         "servers":[{"name":"local","kind":"remote","type":"http","url":"http://127.0.0.1:3000/mcp","domain":"127.0.0.1","tailnet":false,"ownComputer":true,"pathState":"computer_off","auth":"none","enabled":true,"addedAt":1,"authState":"ready"},
                    {"name":"near","kind":"remote","type":"http","url":"http://localhost:3001/mcp","domain":"localhost","tailnet":false,"ownComputer":true,"auth":"none","enabled":true,"addedAt":1,"authState":"ready"}],
         "sandbox":true}
        """#
        let servers = try JSONDecoder().decode(MyConnections.self, from: Data(json.utf8)).servers
        XCTAssertTrue(servers[0].ownComputer)
        let words: (String) -> String = { $0 }
        XCTAssertEqual(servers[0].rowLine(words), "127.0.0.1 · on your own computer · \(MyConnections.Server.pathStateWords["computer_off"]!)")
        XCTAssertEqual(servers[1].rowLine(words), "localhost · on your own computer · ready")
    }

    /// Their computer connected, and not to be asked: the row says which thing
    /// to do (turn the option on, update the app), never "ready".
    func testRowSaysAComputerThatRoutesNoTrafficOrRunsAnOlderApp() throws {
        for (state, part) in [("computer_network_off", "\"Route traffic through this computer\" is off"), ("computer_outdated", "update Sagax on that computer")] {
            let json = """
            {"github":{"state":"none"},
             "servers":[{"name":"local","kind":"remote","type":"http","url":"http://127.0.0.1:3000/mcp","domain":"127.0.0.1","tailnet":false,"ownComputer":true,"pathState":"\(state)","auth":"none","enabled":true,"addedAt":1,"authState":"ready"}],
             "sandbox":true}
            """
            let server = try JSONDecoder().decode(MyConnections.self, from: Data(json.utf8)).servers[0]
            let line = server.rowLine { $0 }
            XCTAssertTrue(line.hasPrefix("127.0.0.1 · on your own computer · Its address is on your own computer"), line)
            XCTAssertTrue(line.contains(part), line)
            XCTAssertFalse(line.contains("ready"), line)
        }
    }

    func testNamesArgsAndEnv() {
        XCTAssertEqual(MyConnectionsRules.suggestName("https://mcp.linear.app/mcp"), "linear")
        XCTAssertEqual(MyConnectionsRules.suggestName("npx @modelcontextprotocol/server-github"), "server-github")
        XCTAssertEqual(MyConnectionsRules.suggestName("   "), "server")
        XCTAssertEqual(MyConnectionsRules.parseArgs(#"-y "two words" 'x y' z"#), ["-y", "two words", "x y", "z"])
        XCTAssertEqual(try MyConnectionsRules.parseEnv("A=1\n\n B = two=2 ").get(), ["A": "1", "B": " two=2"])
        XCTAssertEqual(MyConnectionsRules.parseEnv("nope"), .failure(.init(line: "nope")))
        XCTAssertTrue(MyConnectionsRules.validServerName("github"))
        XCTAssertFalse(MyConnectionsRules.validServerName("GitHub"))
        XCTAssertFalse(MyConnectionsRules.validServerName("1abc"))
    }

    /// The add and edit forms word a refusal from the server's code, the
    /// same sentences as the desktop (`capabilities.reason.*`). A code this
    /// build does not know stays the server's own sentence.
    func testFormRefusalWordsEveryCodeAndKeepsAnUnknownSentence() {
        let words: (String) -> String = { $0 }
        let expected: [String: String] = [
            "private_address": "Its address is private: this server cannot reach it.",
            "tailnet_off": "Its address is on your Tailscale network, which is not connected: your bots reach it only through your own node.",
            "route_not_ready": "Its address is on your Tailscale network, and this server has no path into it yet: it stays saved and out of your turns.",
            "computer_off": "Its address is on your own computer, which is not connected to this server: your bots reach it only through Sagax running there.",
            "computer_network_off": "Its address is on your own computer, where \"Route traffic through this computer\" is off: turn it on so your bots can reach it.",
            "computer_outdated": "Its address is on your own computer, where the Sagax app is too old to reach it: update Sagax on that computer.",
            "enrolled_off": "It runs on a computer you enrolled for remote access, which is not answering right now: turn that computer on.",
            "path_not_allowed": "Your rule for the computer that reaches it keeps your bots out: change it in Remote sessions.",
            "network_computer_off": "It is on your private network, reached through Sagax running on your computer, which is not connected to this server.",
            "network_routing_off": "It is on your private network, reached through your computer, where \"Route traffic through this computer\" is off: turn it on so your bots can reach it.",
            "https_required": "A personal MCP server uses https://, or http:// on your own computer or your own Tailscale network.",
            "unresolved": "This server cannot find that address: check its name.",
            "no_environment": "It needs your environment, which is not set up.",
            "https_on_computer": "A server on your own computer is reached with http://: https:// cannot work there.",
            "oauth_on_computer": "A server on your own computer signs in with a token or not at all: this server cannot open its sign-in page.",
        ]
        for (code, sentence) in expected {
            let shown = MyConnections.Server.formRefusal(code: code, serverMessage: "English from the server.", words: words)
            XCTAssertEqual(shown, sentence, code)
        }
        XCTAssertEqual(
            MyConnections.Server.formRefusal(code: "name_taken", serverMessage: "That name is taken.", words: words),
            "That name is taken."
        )
        XCTAssertEqual(
            MyConnections.Server.formRefusal(code: nil, serverMessage: "That name is taken.", words: words),
            "That name is taken."
        )
    }

    /// The add and the edit keep the server's code on the error the form
    /// reads. An unknown code still shows the server's sentence.
    func testARefusalKeepsTheServersCodeForTheForm() throws {
        let url = URL(string: "https://example.test/api/me/mcp/servers")!
        let refused = HTTPURLResponse(url: url, statusCode: 400, httpVersion: nil, headerFields: nil)!
        let https = Data(#"{"error":"English from the server.","code":"https_required"}"#.utf8)
        let failure = try XCTUnwrap(CompanionClient.personalServerFailure(refused, https))
        XCTAssertEqual(failure.code, "https_required")
        XCTAssertEqual(failure.status, 400)
        XCTAssertEqual(MyConnectionsRules.shown(failure) { $0 }, MyConnections.Server.formOnlyRefusalWords["https_required"])
        let unknown = Data(#"{"error":"That name is taken.","code":"name_taken"}"#.utf8)
        let kept = try XCTUnwrap(CompanionClient.personalServerFailure(refused, unknown))
        XCTAssertEqual(kept.code, "name_taken")
        XCTAssertEqual(MyConnectionsRules.shown(kept) { $0 }, "That name is taken.")
        let accepted = HTTPURLResponse(url: url, statusCode: 201, httpVersion: nil, headerFields: nil)!
        XCTAssertNil(CompanionClient.personalServerFailure(accepted, Data("{}".utf8)))
        let other = APIError.status(code: 500, message: "The computer answered with an error.")
        XCTAssertEqual(MyConnectionsRules.shown(other) { $0 }, other.localizedDescription)
        let edit = try client.updatePersonalServerRequest(name: "notes", .remote(name: "notes", url: " https://mcp.example.com/mcp ", auth: "oauth", token: nil))
        XCTAssertEqual(edit.httpMethod, "PUT")
        XCTAssertEqual(edit.url?.path, "/api/me/mcp/servers/notes")
    }

    func testAddRequestKeepsTheTokenOnlyForTokenAuth() throws {
        let oauth = try client.addPersonalServerRequest(.remote(name: "linear", url: " https://mcp.linear.app/mcp ", auth: "oauth", token: "ignored"))
        let body = try JSONSerialization.jsonObject(with: oauth.httpBody ?? Data()) as? [String: Any]
        XCTAssertEqual(oauth.url?.path, "/api/me/mcp/servers")
        XCTAssertEqual(body?["url"] as? String, "https://mcp.linear.app/mcp")
        XCTAssertNil(body?["token"])

        let command = try client.addPersonalServerRequest(.command(name: "gh", command: "npx", args: ["-y", "x"], env: ["K": "v"]))
        let commandBody = try JSONSerialization.jsonObject(with: command.httpBody ?? Data()) as? [String: Any]
        XCTAssertEqual(commandBody?["args"] as? [String], ["-y", "x"])
    }
}
