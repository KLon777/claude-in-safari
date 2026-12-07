//
//  ViewController.swift
//  Claude for Safari
//
//

import Cocoa
import SafariServices
import WebKit

let extensionBundleIdentifier = "local.claudeinsafari.Extension"

class ViewController: NSViewController, WKNavigationDelegate, WKScriptMessageHandler {

    @IBOutlet var webView: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()

        self.webView.navigationDelegate = self

        self.webView.configuration.userContentController.add(self, name: "controller")

        self.webView.loadFileURL(Bundle.main.url(forResource: "Main", withExtension: "html")!, allowingReadAccessTo: Bundle.main.resourceURL!)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionBundleIdentifier) { (state, error) in
            guard let state = state, error == nil else {
                // Insert code to inform the user that something went wrong.
                return
            }

            DispatchQueue.main.async {
                if #available(macOS 13, *) {
                    webView.evaluateJavaScript("show(\(state.isEnabled), true)")
                } else {
                    webView.evaluateJavaScript("show(\(state.isEnabled), false)")
                }
            }
        }
        checkForUpdate(webView)
    }

    // Asks GitHub for the latest release and shows a download button when it is newer than this app.
    func checkForUpdate(_ webView: WKWebView) {
        let mine = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        var req = URLRequest(url: URL(string: "https://api.github.com/repos/KLon777/claude-in-safari/releases/latest")!, timeoutInterval: 10)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        URLSession.shared.dataTask(with: req) { data, _, _ in
            guard let d = data, let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any],
                  let tag = o["tag_name"] as? String, let url = o["html_url"] as? String, url.hasPrefix("https://github.com/") else { return }
            let latest = tag.trimmingCharacters(in: CharacterSet(charactersIn: "vV"))
            guard latest.compare(mine, options: .numeric) == .orderedDescending,
                  let args = try? JSONSerialization.data(withJSONObject: [latest, mine, url]) else { return }
            DispatchQueue.main.async {
                webView.evaluateJavaScript("showUpdate(...\(String(decoding: args, as: UTF8.self)))")
            }
        }.resume()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let body = message.body as? String ?? ""
        if body.hasPrefix("open-update:"), let url = URL(string: String(body.dropFirst("open-update:".count))), url.host == "github.com" {
            NSWorkspace.shared.open(url)
            return
        }
        if body != "open-preferences" {
            return;
        }

        SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionBundleIdentifier) { error in
            DispatchQueue.main.async {
                NSApplication.shared.terminate(nil)
            }
        }
    }

}
