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
