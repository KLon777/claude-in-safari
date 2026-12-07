// Update check: asks GitHub for the latest release at most once a day (cached in ~/.claude-in-safari/update.json).
// Only api.github.com is contacted, nothing about the user is sent. CIS_NO_UPDATE_CHECK=1 turns it off.
import Foundation

let RELEASES_API = "https://api.github.com/repos/KLon777/claude-in-safari/releases/latest"
let RELEASES_PAGE = "https://github.com/KLon777/claude-in-safari/releases/latest"
let updateURL = home.appendingPathComponent(".claude-in-safari/update.json")
var updateNotice: String? = nil // set when a newer release exists; the next text result carries it once

// "v1.10.0" > "1.9.2"; missing parts count as 0.
func isNewer(_ a: String, than b: String) -> Bool {
    func parts(_ s: String) -> [Int] { s.trimmingCharacters(in: CharacterSet(charactersIn: "vV ")).split(separator: ".").map { Int($0.prefix { $0.isNumber }) ?? 0 } }
    let x = parts(a), y = parts(b)
    for i in 0..<max(x.count, y.count) {
        let p = i < x.count ? x[i] : 0, q = i < y.count ? y[i] : 0
        if p != q { return p > q }
    }
    return false
}

// Calls back with (latest version, release page) or nil when GitHub can't be reached. force skips the daily cache.
func latestRelease(force: Bool, _ k: @escaping ((String, String)?) -> Void) {
    if !force, let d = try? Data(contentsOf: updateURL), let c = parse(d),
       let t = c["checked"] as? Double, Date().timeIntervalSince1970 - t < 86400, let v = c["latest"] as? String {
        return k((v, c["url"] as? String ?? RELEASES_PAGE))
    }
    var req = URLRequest(url: URL(string: RELEASES_API)!, timeoutInterval: 10)
    req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
    req.setValue("claude-in-safari/" + SERVER_VERSION, forHTTPHeaderField: "User-Agent")
    URLSession.shared.dataTask(with: req) { data, _, _ in
        guard let d = data, let o = parse(d), let tag = o["tag_name"] as? String else { return k(nil) }
        let v = tag.trimmingCharacters(in: CharacterSet(charactersIn: "vV")), url = o["html_url"] as? String ?? RELEASES_PAGE
        try? jsonData(["checked": Date().timeIntervalSince1970, "latest": v, "url": url]).write(to: updateURL)
        k((v, url))
    }.resume()
}

// `claude-safari-server --check-update` prints the result and exits (0: up to date, 2: update available, 1: no answer).
func checkUpdateCLI() -> Never {
    let done = DispatchSemaphore(value: 0)
    var code: Int32 = 1
    latestRelease(force: true) { r in
        if let (v, url) = r {
            if isNewer(v, than: SERVER_VERSION) { print("Update available: \(v) (installed \(SERVER_VERSION))\n\(url)"); code = 2 }
            else { print("Up to date: \(SERVER_VERSION)"); code = 0 }
        } else { print("Could not reach GitHub, try again later.") }
        done.signal()
    }
    done.wait(); exit(code)
}

func scheduleUpdateCheck() {
    if ProcessInfo.processInfo.environment["CIS_NO_UPDATE_CHECK"] == "1" { return }
    latestRelease(force: false) { r in
        guard let (v, url) = r, isNewer(v, than: SERVER_VERSION) else { return }
        Q.async {
            updateNotice = "Claude in Safari \(v) is available (installed \(SERVER_VERSION)). Tell the user once, with this link: \(url)"
            log("update available: \(v)")
        }
    }
}
