// Claude Safari Server: MCP over stdio for Claude, WebSocket on 127.0.0.1 for the Safari extension.
// Same behaviour as server/server.js (the Node reference): several instances may run at once; the first owns the port
// ("hub") and talks to the extension, the others join it as clients and relay calls.
import Foundation
import Network
import CryptoKit
import Security

let SERVER_VERSION = "1.3.1"
let port = UInt16(ProcessInfo.processInfo.environment["SAFARI_CLAUDE_PORT"] ?? "") ?? 18765
let NOT_CONNECTED = "Safari extension is not connected. Open Safari and enable 'Claude for Safari' (Safari > Settings > Extensions)."
let Q = DispatchQueue(label: "claude-safari-server")
let agentID = String(ProcessInfo.processInfo.processIdentifier)
var sessionName = ProcessInfo.processInfo.environment["CIS_RESUME_SESSION"] ?? "" // the name the agent gave itself (safari_name_session): the chat's title, say
var clientName = ProcessInfo.processInfo.environment["CIS_RESUME_CLIENT"] ?? "" // the MCP client's own name (initialize), shown on the pill when more than one agent works
func log(_ s: String) { FileHandle.standardError.write(Data(("[safari-claude] " + s + "\n").utf8)) }
let home = URL(fileURLWithPath: ProcessInfo.processInfo.environment["HOME"] ?? NSHomeDirectory())
func jsonData(_ o: Any, pretty: Bool = false) -> Data {
    (try? JSONSerialization.data(withJSONObject: o, options: pretty ? [.prettyPrinted, .withoutEscapingSlashes, .fragmentsAllowed] : [.withoutEscapingSlashes, .fragmentsAllowed])) ?? Data("null".utf8)
}
func parse(_ d: Data) -> [String: Any]? { (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] }

// `claude-safari-server --install` adds this server to Claude Desktop's config (keeps a .bak copy).
if CommandLine.arguments.contains("--install") {
    let file = home.appendingPathComponent("Library/Application Support/Claude/claude_desktop_config.json")
    var cfg: [String: Any] = [:]
    if let d = try? Data(contentsOf: file) {
        try? d.write(to: file.appendingPathExtension("bak"))
        guard let c = parse(d) else { print("Cannot parse \(file.path): fix it by hand, nothing changed."); exit(1) }
        cfg = c
    }
    var servers = cfg["mcpServers"] as? [String: Any] ?? [:]
    servers["Claude in Safari"] = ["command": URL(fileURLWithPath: CommandLine.arguments[0]).standardizedFileURL.path, "args": [String]()]
    cfg["mcpServers"] = servers
    try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try jsonData(cfg, pretty: true).write(to: file)
    print("added to " + file.path); exit(0)
}

// `claude-safari-server --policy` creates ~/.claude-in-safari/policy.json if missing and prints where it is and what it says.
if CommandLine.arguments.contains("--policy") {
    ensurePolicyFile()
    let (pol, err) = loadPolicy()
    print("policy file: " + policyURL.path)
    if let e = err { print("PROBLEM: " + e) } else { print("blocked: \(pol.blocked)\nconfirm: \(pol.confirm)\nconfirmAll: \(pol.confirmAll)\nallowSensitive: \(pol.allowSensitive)\nredact: \(pol.redact)\nredactKinds: \(pol.redactKinds.isEmpty ? ALL_KINDS : pol.redactKinds)") }
    exit(err == nil ? 0 : 1)
}

if CommandLine.arguments.contains("--share") { shareCLI() }
if CommandLine.arguments.contains("--ax-check") { axCheckCLI() }
if CommandLine.arguments.contains("--check-update") { checkUpdateCLI() }
if CommandLine.arguments.contains("--redact") { redactCLI() }
if CommandLine.arguments.contains("--safe-label") { safeLabelCLI() }
// Test hook: --tile-rects W H [claudeWidth] prints the Safari and Claude rects for a W x H screen area.
if let i = CommandLine.arguments.firstIndex(of: "--tile-rects"), CommandLine.arguments.count > i + 2,
   let w = Double(CommandLine.arguments[i + 1]), let h = Double(CommandLine.arguments[i + 2]) {
    let c = CommandLine.arguments.count > i + 3 ? Double(CommandLine.arguments[i + 3]) : nil
    let (a, b) = tileRects(CGRect(x: 0, y: 25, width: w, height: h), claudeWidth: c)
    print(Int(a.minX), Int(a.width), Int(b.minX), Int(b.width)); exit(0)
}
if ["--pause", "--resume", "--status"].contains(where: CommandLine.arguments.contains) { pauseCLI() }

// Access control: a browser always sends Origin, so only the extension's own origin is accepted from one; other local clients
// (MCP instances) must present the secret from ~/.claude-in-safari/token.
// shortcut: a local process of the same user can read the token or fake the extension origin, that is out of scope here.
let tokenURL = home.appendingPathComponent(".claude-in-safari/token")
let TOKEN: String = {
    let fm = FileManager.default
    try? fm.createDirectory(at: tokenURL.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    if !fm.fileExists(atPath: tokenURL.path) {
        var b = [UInt8](repeating: 0, count: 24); _ = SecRandomCopyBytes(kSecRandomDefault, 24, &b)
        fm.createFile(atPath: tokenURL.path, contents: Data(b.map { String(format: "%02x", $0) }.joined().utf8), attributes: [.posixPermissions: 0o600])
    }
    return ((try? String(contentsOf: tokenURL, encoding: .utf8)) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
}()

struct MsgError: Error { let message: String }
var mode: String? = nil // "hub" | "client"
var ext: Peer? = nil // hub: the extension socket that gets commands (the most recent one)
var exts: [Peer] = [] // hub: every connected extension page
var hubTask: URLSessionWebSocketTask? = nil // client: socket to the hub
var seq = 0
var pending: [Int: (Result<Any?, Error>) -> Void] = [:] // calls made by this instance
var routes: [Int: (peer: Peer, id: Any)] = [:] // hub: relayed client calls, hub id -> client

func waitUntil(_ cond: @escaping () -> Bool, ms: Int, _ k: @escaping (Bool) -> Void, _ t: Int = 0) {
    if cond() { return k(true) }
    if t >= ms { return k(false) }
    Q.asyncAfter(deadline: .now() + .milliseconds(200)) { waitUntil(cond, ms: ms, k, t + 200) }
}
func extUp() -> Bool { ext != nil && !(ext!.closed) }

func settle(_ m: [String: Any]) -> Bool {
    guard let id = m["id"] as? Int, let k = pending.removeValue(forKey: id) else { return false }
    if let e = m["error"] { k(.failure(MsgError(message: (e as? String) ?? "\(e)")))} else { k(.success(m["result"])) }
    return true
}

// ---- hub: a tiny WebSocket server (RFC 6455) over TCP ----
final class Peer {
    let conn: NWConnection
    var buf = Data(), frag = Data()
    var upgraded = false, viaExt = false, closed = false
    init(_ c: NWConnection) { conn = c }
    func send(_ payload: Data, op: UInt8 = 0x1) {
        var h = Data([0x80 | op]); let n = payload.count
        if n < 126 { h.append(UInt8(n)) }
        else if n < 65536 { h += [126, UInt8(n >> 8), UInt8(n & 0xff)] }
        else { h.append(127); for i in (0..<8).reversed() { h.append(UInt8((UInt64(n) >> UInt64(i * 8)) & 0xff)) } }
        conn.send(content: h + payload, completion: .contentProcessed { _ in })
    }
    func sendJSON(_ o: Any) { send(jsonData(o)) }
    func close() { if !closed { closed = true; conn.cancel() } }
}

func peerClosed(_ p: Peer) {
    p.closed = true
    exts.removeAll { $0 === p }
    if ext === p { ext = exts.last }
    Q.async { writeStatus(force: true) }
}

func reject(_ p: Peer, _ why: String) {
    log("rejected connection, " + why)
    p.conn.send(content: Data("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".utf8), completion: .contentProcessed { _ in p.close() })
    p.closed = true
}

func process(_ p: Peer) {
    if !p.upgraded {
        guard let r = p.buf.range(of: Data("\r\n\r\n".utf8)) else { return }
        var lines = String(decoding: p.buf[..<r.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
        p.buf = Data(p.buf[r.upperBound...])
        let reqLine = lines.removeFirst()
        var h: [String: String] = [:]
        for l in lines { if let i = l.firstIndex(of: ":") { h[l[..<i].lowercased()] = l[l.index(after: i)...].trimmingCharacters(in: .whitespaces) } }
        let target = reqLine.split(separator: " ").dropFirst().first.map(String.init) ?? "/"
        let token = URLComponents(string: "http://x" + target)?.queryItems?.first { $0.name == "t" }?.value
        let origin = h["origin"]
        p.viaExt = origin?.hasPrefix("safari-web-extension://") ?? false
        guard (origin != nil ? p.viaExt : token == TOKEN), h["upgrade"]?.lowercased() == "websocket", let key = h["sec-websocket-key"] else {
            return reject(p, "origin=" + (origin ?? "none"))
        }
        let accept = Data(Insecure.SHA1.hash(data: Data((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8))).base64EncodedString()
        p.upgraded = true
        p.conn.send(content: Data("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: \(accept)\r\n\r\n".utf8), completion: .contentProcessed { _ in })
    }
    while !p.closed {
        let n = p.buf.count
        if n < 2 { return }
        let b0 = p.buf[p.buf.startIndex], b1 = p.buf[p.buf.startIndex + 1]
        let fin = b0 & 0x80 != 0, op = b0 & 0x0f, masked = b1 & 0x80 != 0
        var len = Int(b1 & 0x7f), off = 2
        if len == 126 { if n < 4 { return }; len = Int(p.buf[p.buf.startIndex + 2]) << 8 | Int(p.buf[p.buf.startIndex + 3]); off = 4 }
        else if len == 127 { if n < 10 { return }; len = 0; for i in 2..<10 { len = len << 8 | Int(p.buf[p.buf.startIndex + i]) }; off = 10 }
        let mlen = masked ? 4 : 0
        if n < off + mlen + len { return }
        var payload = Data(p.buf[(p.buf.startIndex + off + mlen)..<(p.buf.startIndex + off + mlen + len)])
        if masked {
            let mk = Array(p.buf[(p.buf.startIndex + off)..<(p.buf.startIndex + off + 4)])
            payload.withUnsafeMutableBytes { (raw: UnsafeMutableRawBufferPointer) in for i in 0..<raw.count { raw[i] ^= mk[i & 3] } }
        }
        p.buf = Data(p.buf[(p.buf.startIndex + off + mlen + len)...])
        switch op {
        case 0x8: p.close(); peerClosed(p); return
        case 0x9: p.send(payload, op: 0xA)
        case 0x0, 0x1:
            p.frag.append(payload)
            if fin { let m = p.frag; p.frag = Data(); if let o = parse(m) { onMessage(p, o) } }
        default: break
        }
    }
}

func onMessage(_ p: Peer, _ m: [String: Any]) {
    if m["hello"] as? String == "safari" {
        if !p.viaExt { return p.close() }
        if !exts.contains(where: { $0 === p }) { exts.append(p) }
        ext = p
        p.sendJSON(["recState": isRecording()])
        writeStatus(force: true)
        return log("Safari extension connected (\(exts.count) page(s))")
    }
    if m["ping"] != nil { return p.sendJSON(["ping": 1]) }
    if m["tile"] != nil { guard p.viaExt else { return }; lastCallAt = Date().timeIntervalSince1970 /* the work has begun: this hub may not have served the call itself, and a stale time would put the windows back at once */; if !tiledRecently() { tileWindowsIfWanted() }; return } // the countdown tab is open: Safari and Claude Desktop are laid out now, not after the first call
    if m["rec"] != nil { guard p.viaExt else { return }; return recordFrame(m) } // session recording frames (Recorder.swift)
    if m["ui"] != nil { // toolbar popup, relayed by the extension only
        guard p.viaExt else { return }
        let id = m["id"] ?? NSNull()
        return uiRequest(m) { r in Q.async { if !p.closed { p.sendJSON(["uiReply": id, "result": r]) } } }
    }
    if m["method"] != nil && !p.viaExt { // request relayed from a client instance
        let cid = m["id"] ?? NSNull()
        waitUntil(extUp, ms: 6000) { up in
            if !up { if !p.closed { p.sendJSON(["id": cid, "error": NOT_CONNECTED]) }; return }
            seq += 1; routes[seq] = (p, cid)
            ext!.sendJSON(["id": seq, "method": m["method"]!, "params": m["params"] ?? [String: Any]()])
        }
        return
    }
    if p === ext { // response from the extension
        if let gid = m["id"] as? Int, let r = routes.removeValue(forKey: gid) {
            var out = m; out["id"] = r.id
            if !r.peer.closed { r.peer.sendJSON(out) }
        } else { _ = settle(m) }
    }
}

func receive(_ p: Peer) {
    p.conn.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { data, _, done, err in
        if let d = data, !d.isEmpty { p.buf.append(d); process(p) }
        if done || err != nil { peerClosed(p); p.conn.cancel(); return }
        if !p.closed { receive(p) }
    }
}

var hubListener: NWListener? = nil
func startHub() {
    let params = NWParameters.tcp
    params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!)
    let l: NWListener
    do { l = try NWListener(using: params) } catch { log("cannot listen: \(error)"); return joinHub() }
    hubListener = l
    l.stateUpdateHandler = { s in
        switch s {
        case .ready: mode = "hub"; log("hub listening on 127.0.0.1:\(port)"); writeStatus(force: true)
        case .failed(let e): log("listener failed: \(e)"); l.cancel(); joinHub()
        case .waiting(let e): log("listener waiting: \(e)")
        default: break
        }
    }
    l.newConnectionHandler = { c in
        let p = Peer(c)
        c.stateUpdateHandler = { s in if case .failed = s { peerClosed(p) } }
        c.start(queue: Q)
        receive(p)
    }
    l.start(queue: Q)
}

// ---- client: another instance already owns the port ----
final class HubDelegate: NSObject, URLSessionWebSocketDelegate {
    func urlSession(_ s: URLSession, webSocketTask t: URLSessionWebSocketTask, didOpenWithProtocol p: String?) {
        Q.async { hubTask = t; log("joined hub as client") }
    }
}
let hubDelegate = HubDelegate()
func joinHub() {
    mode = "client"
    let t = URLSession(configuration: .ephemeral, delegate: hubDelegate, delegateQueue: nil)
        .webSocketTask(with: URL(string: "ws://127.0.0.1:\(port)/?t=\(TOKEN)")!)
    t.maximumMessageSize = 128 << 20
    t.resume()
    func recv() {
        t.receive { res in
            Q.async {
                switch res {
                case .failure: // hub gone: try to become the hub
                    hubTask = nil
                    Q.asyncAfter(deadline: .now() + .milliseconds(300 + Int.random(in: 0..<700))) { startHub() }
                case .success(let m):
                    if case .string(let s) = m, let o = parse(Data(s.utf8)) { _ = settle(o) }
                    recv()
                }
            }
        }
    }
    recv()
}

func call(_ method: String, _ params: Any, timeout: Double = 45, _ done: @escaping (Result<Any?, Error>) -> Void) {
    waitUntil({ mode != nil }, ms: 2000) { _ in
        let isHub = mode == "hub"
        waitUntil(isHub ? extUp : { hubTask != nil }, ms: isHub ? 6000 : 3000) { up in
            if !up { return done(.failure(MsgError(message: isHub ? NOT_CONNECTED : "Safari bridge is starting, retry in a moment."))) }
            seq += 1; let id = seq
            pending[id] = done
            Q.asyncAfter(deadline: .now() + timeout) { if let k = pending.removeValue(forKey: id) { k(.failure(MsgError(message: "Timed out: " + method))) } }
            // Which agent (this process = one MCP client) the call is from: the extension keeps one window and one set of tabs per agent.
            var tagged = params
            if var d = params as? [String: Any] { d["__agent"] = agentID; let who = sessionName.isEmpty ? clientName : sessionName; if !who.isEmpty { d["__agentName"] = who }; tagged = d }
            let msg: [String: Any] = ["id": id, "method": method, "params": tagged]
            if isHub { ext!.sendJSON(msg) } else { hubTask!.send(.string(String(decoding: jsonData(msg), as: UTF8.self))) { _ in } }
        }
    }
}

// ---- MCP over stdio (newline-delimited JSON-RPC) ----
let tools = (try? JSONSerialization.jsonObject(with: Data(toolsJSON.utf8))) as? [[String: Any]] ?? []
func reply(_ id: Any, result: Any? = nil, error: (Int, String)? = nil) {
    var o: [String: Any] = ["jsonrpc": "2.0", "id": id]
    if let e = error { o["error"] = ["code": e.0, "message": e.1] } else { o["result"] = result ?? [String: Any]() }
    FileHandle.standardOutput.write(jsonData(o) + Data("\n".utf8))
}
func textResult(_ v: Any?, error: Bool = false) -> [String: Any] {
    let s: String
    if v == nil { s = "ok (no data returned)" }
    else if let t = v as? String { s = t }
    else { s = String(decoding: jsonData(v!, pretty: true), as: UTF8.self) }
    var r: [String: Any] = ["content": [["type": "text", "text": s]]]
    if let n = updateNotice { updateNotice = nil; r["content"] = [["type": "text", "text": s], ["type": "text", "text": n]] }
    if error { r["isError"] = true }
    return r
}

func handle(_ line: String) {
    // The client gave up on a request (its own timeout, or the person stopped it): a call waiting on a pause must not run later.
    if let c = parse(Data(line.utf8)), c["method"] as? String == "notifications/cancelled", let rid = (c["params"] as? [String: Any])?["requestId"] { cancelledRequests.insert("\(rid)"); return }
    guard let o = parse(Data(line.utf8)), let method = o["method"] as? String, let id = o["id"] else { return } // notifications need no reply
    let params = o["params"] as? [String: Any] ?? [:]
    switch method {
    case "initialize":
        clientName = String(((params["clientInfo"] as? [String: Any])?["name"] as? String ?? "").filter { $0.isLetter || $0.isNumber || $0 == " " || $0 == "-" || $0 == "." }.prefix(24))
        reply(id, result: ["protocolVersion": params["protocolVersion"] as? String ?? "2025-03-26", "capabilities": ["tools": ["listChanged": true]], "serverInfo": ["name": "Claude in Safari", "version": SERVER_VERSION]])
    case "ping": reply(id)
    case "tools/list": reply(id, result: ["tools": tools])
    case "tools/call":
        let name = params["name"] as? String ?? ""
        guard let m = methodFor[name] else { return reply(id, result: textResult("Unknown tool: " + name, error: true)) }
        if name == "safari_name_session" { // only a label for the pill: no page action, no policy, no journal
            let raw = (params["arguments"] as? [String: Any])?["name"] as? String ?? ""
            sessionName = String(raw.filter { $0.isLetter || $0.isNumber || $0 == " " || $0 == "-" || $0 == "." || $0 == "_" || $0 == "(" || $0 == ")" }.prefix(40)).trimmingCharacters(in: .whitespaces)
            call("agent_name", ["name": sessionName], timeout: 3) { _ in }
            return reply(id, result: textResult(sessionName.isEmpty ? "No name set." : "Named: " + sessionName))
        }
        if name == "safari_done" { // the work is over: the extension starts the return countdown at once (no page action, no policy, no journal)
            call("work_done", [String: Any](), timeout: 5) { res in
                var note = "Noted. If the windows were laid out, they go back in a few seconds."
                if case .success(let v) = res, let n = (v as? [String: Any])?["note"] as? String { note = n }
                reply(id, result: textResult(note))
            }
            return
        }
        if name == "safari_wait_for_user" { return waitForUser(id) { text, isErr in if text != "cancelled" { reply(id, result: textResult(text, error: isErr)) } } } // not a page action: no policy, no journal
        var jargs = params["arguments"] as? [String: Any] ?? [:]
        // Every answer to a tool call also goes into the action journal (Journal.swift).
        let t0 = Date()
        inflight += 1
        // The call's token goes to the extension with the call and comes back with its recording frame, so the journal entry
        // points to exactly its own step (times alone mix up calls a few milliseconds apart).
        let tok = String(UUID().uuidString.prefix(8))
        func fin(_ r: [String: Any]) { inflight -= 1; if name == "safari_new_tab", r["isError"] as? Bool != true { tileNow() }; reply(id, result: r); journalTool(name, jargs, r, ms: Int(Date().timeIntervalSince(t0) * 1000), step: tok) }
        if Date().timeIntervalSince1970 - (lastCallAt ?? 0) > 60 { markTilePending() } // a new piece of work: the windows are laid out once Claude's own window is open (its first new tab), never over the person's windows
        lastCallAt = Date().timeIntervalSince1970
        // Paused: the pill shows it on the page the person sees, and the call waits up to 50 s for them to resume.
        if isStopped() {
            if let u = activePausedURL(agentID) { try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: u.path) } // still this task
            return fin(textResult(STOPPED_MESSAGE, error: true))
        }
        if pauseKind() == "off" { return fin(textResult(OFF_MESSAGE, error: true)) } // switched off in the popup: at once, no waiting
        if isPaused() { return waitResume(id) { ok in ok ? proceed() : fin(textResult(isStopped() ? STOPPED_MESSAGE : PAUSED_MESSAGE, error: true)) } }
        proceed()
        func proceed() {
        writeStatus()
        if (name == "safari_close_tab" || name == "safari_activate_tab"), (params["arguments"] as? [String: Any])?["tabId"] == nil {
            return fin(textResult("tabId is required: take it from safari_tabs.", error: true))
        }
        if name == "safari_guide" { return fin(guideTool(params["arguments"] as? [String: Any] ?? [:])) } // local files only, no page
        policyCheck(name, params["arguments"] as? [String: Any] ?? [:]) { verdict in
            if case .deny(let why) = verdict { return fin(textResult(why, error: true)) }
            if case .done(let what) = verdict { return fin(textResult(what)) }
            let args = params["arguments"] as? [String: Any] ?? [:]
            if m == "save_pdf" { return savePDF(args) { fin($0) } }
            prepareArgs(m, args) { prepared in
              guard case .success(var a) = prepared else { if case .failure(let e) = prepared { fin(textResult(e.message, error: true)) }; return }
              a["__step"] = tok
              call(m, a, timeout: m == "fullshot" ? 120 : 45) { res in
                switch res {
                case .failure(let e): fin(textResult((e as? MsgError)?.message ?? "\(e)", error: true))
                case .success(let raw):
                  if name == "safari_eval" || name == "safari_eval_page", jargs["__clicked"] == nil {
                    // What the script pressed goes to the action log (names only, no values).
                    var cp: [String: Any] = ["since": Int(t0.timeIntervalSince1970 * 1000) - 50]
                    if let t = args["tabId"] { cp["tabId"] = t }
                    call("script_clicks", cp, timeout: 3) { cr in
                        if case .success(let cv) = cr, let names = (cv as? [String: Any])?["names"] as? [String], !names.isEmpty { jargs["__clicked"] = names }
                        else { jargs["__clicked"] = [String]() }
                        finishCall(.success(raw))
                    }
                    return
                  }
                  finishCall(.success(raw))
                }
              }
              func finishCall(_ res: Result<Any, Error>) {
                switch res {
                case .failure(let e): fin(textResult((e as? MsgError)?.message ?? "\(e)", error: true))
                case .success(let raw):
                  func answer(_ v: Any?) {
                    if (m == "screenshot" || m == "fullshot" || m == "screenshot_element"), let d = (v as? [String: Any])?["dataUrl"] as? String,
                       let r = d.range(of: ";base64,"), d.hasPrefix("data:") {
                        fin(["content": [["type": "image", "data": String(d[r.upperBound...]), "mimeType": String(d[d.index(d.startIndex, offsetBy: 5)..<r.lowerBound])]]])
                    } else { fin(textResult(v is NSNull ? "null" : v)) }
                  }
                  redactionKinds(name, args) { kinds in
                    let v = policyFilter(name, raw)
                    guard let ks = kinds else { return answer(v) }
                    guard var o = v as? [String: Any], let d = o["dataUrl"] as? String else { return answer(redactValue(v, kinds: ks)) }
                    // Vision is slow on big pictures: run it off the server queue.
                    DispatchQueue.global().async {
                        let r = redactImage(d, kinds: ks)
                        Q.async {
                            if r == "" { return fin(textResult("The screenshot was withheld: the privacy filter (redact in policy.json) could not check it.", error: true)) }
                            if let r = r { o["dataUrl"] = r }
                            answer(o)
                        }
                    }
                  }
                }
              }
            }
        }
        }
    default: reply(id, error: (-32601, "Method not found: " + method))
    }
}

// An update replaces the server file while Claude Desktop keeps this process (and its old code) running. When the file has changed and
// nothing is in flight, the process starts the new file in its place: the same stdin/stdout, so Claude Desktop does not need a restart.
// The file is watched by path and by modification time and size (not inode), so replacing the whole app is noticed; it is only read, the signature stays intact.
// It then tells the client that the tool list may have changed.
var inflight = 0
let exePath = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath().path // the old path may be a link into the server app bundle
func exeStamp() -> String { (try? FileManager.default.attributesOfItem(atPath: exePath)).map { "\(($0[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0) \($0[.size] ?? 0)" } ?? "" }
let exeStart = exeStamp()
func selfUpdateTick() {
    guard !exeStart.isEmpty, exeStamp() != exeStart, !exeStamp().isEmpty, inflight == 0, Date().timeIntervalSince1970 - (lastCallAt ?? 0) > 5 else { return }
    recCloseAllAndWait() // the open recordings are finished first, not left empty
    hubListener?.cancel(); usleep(300_000)
    setenv("CIS_RESUME_SESSION", sessionName, 1); setenv("CIS_RESUME_CLIENT", clientName, 1) // the names survive the restart (the new process never sees "initialize" again)
    var args = CommandLine.arguments; if !args.contains("--resumed") { args.append("--resumed") }
    var cargs: [UnsafeMutablePointer<CChar>?] = args.map { strdup($0) } + [nil]
    execv(exePath, &cargs)
    log("restart into the new server file failed")
}
if CommandLine.arguments.contains("--resumed") { print(String(decoding: jsonData(["jsonrpc": "2.0", "method": "notifications/tools/list_changed"]), as: UTF8.self)); fflush(stdout) }
startHub()
scheduleUpdateCheck()
Q.async { journalPrune(); recPrune() }
// Session recording: close a session after 5 quiet minutes, keep the extension's switch in step.
let recTimer = DispatchSource.makeTimerSource(queue: Q)
recTimer.schedule(deadline: .now() + 5, repeating: 5)
recTimer.setEventHandler { recTick(); pauseTick(); windowsTick(); selfUpdateTick() }
recTimer.resume()
Thread {
    while let line = readLine(strippingNewline: true) { Q.async { handle(line) } }
    exit(0)
}.start()
log("MCP server ready")
dispatchMain()
