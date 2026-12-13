<div align="center">

<img src="docs/icon.png" width="120" alt="Claude in Safari">

# Claude in Safari

**Let Claude work in your real Safari: same tabs, same sign-ins, with Touch ID and data masking on guard.**

🇬🇧 English · [🇷🇺 Русский](README.ru.md)

</div>

> ⚠️ Unofficial project, not affiliated with Anthropic. "Claude" is a trademark of Anthropic.

A Safari extension plus a local MCP server. Claude sees your tabs, reads pages, clicks, types, takes screenshots and runs JavaScript in the Safari where you are already signed in. No separate browser, no re-login.

![Claude reading a page in Safari](docs/screenshot-viewport.jpg)

## What is different

- **Your real Safari.** Your tabs and sessions; everything stays on `127.0.0.1`.
- **A window of its own.** Claude works in a separate Safari window, apart from yours: its first new tab opens the window, every later new tab (of any agent) is a tab in it, and it is opened again if you close it. Your own windows and tabs are never touched or resized, and nothing Claude opens is closed for you. Pause and Stop on the page affect only the agent that works in that tab; the popup's switches stay for everyone.
- **Touch ID guards what matters.** Typing into password, card or code fields, and clicks that pay, order, transfer or delete, need your fingerprint. No answer means no, whoever asked: a chat, a web page or a recording. You can type your own password so Claude never sees it.
- **Personal data masked on your Mac.** On sites you pick, e-mails, phones, cards, IBANs, addresses and names are hidden in text and painted over on screenshots before Claude sees them. Password values are always hidden.
- **Control on the page.** A 5-second countdown, Pause and Stop, and a toolbar popup with settings and the action log.
- **Session recording as an instruction.** One MP4 per task with a caption for each step and the steps inside the file. Share it; another agent replays it with `safari_guide`.

Tools: tabs, page reading (`safari_read_page`, `safari_snapshot`, `safari_reader`), clicks and typing, screenshots, OCR, console and network, JavaScript, files, cookies, PDF. Full list: ask Claude, or see `swift-server/Tools.swift`.

## What's new in 1.3

- **1.3.1: two agents at once stay apart.** Each agent has its own recording and its own tab, and the pill shows "2 · name" when more than one works; the countdown runs once per session in Claude's own window, not over your page; when the work is over the pill counts down "Returning to Claude" and the windows go back to how they were (new tool `safari_done`; `safari_name_session` names an agent). The switch in the popup now means "off", not "paused". Texts of the popup, the pill and the dialogs live in `tools/i18n/<lang>/ext.json`.
- **1.3.0: one DMG, a simpler popup, Claude waits for you.** One `Claude-in-Safari.dmg` for all languages; one on/off switch in the popup; pause and Stop of a task only on the pill, and `safari_wait_for_user` lets Claude wait while you sign in; a tab Claude did not open needs your Touch ID first.
- **1.2.3: clicks tell you what happened.** After a click on a control the answer says if the page showed no reaction (a site may ignore synthetic clicks; use `safari_screen_point` for a real one). A silent page now fails in 15 s instead of 45, ordinary page errors come back at once, and a click by x,y reaches the page instead of Claude's own overlay.
- **1.2.2: one app.** The MCP server now lives inside `Claude in Safari.app`, so there is one thing to install, sign and update. Replace the app and the running server restarts into the new file by itself: no Claude Desktop restart.
- **1.2.1: more actions need you.** Touch ID (or Apple Watch, or the Mac password) every time before Claude grants or revokes access, deletes an account, or changes a password, 2FA or keys; once per site for the task before signing in, creating an account or posting in your name. Pages' warnings about irreversible actions are read out to you first. Scripts need Touch ID and are refused on bank, payment and account-settings pages. Claude works in a window of its own; Pause and Stop act per agent.
- **1.2.0: you stay in control.** Touch ID for passwords, cards and payments; personal data masked on your Mac before Claude sees it; a pill on the page with a 5-second countdown, Pause and Stop; a toolbar popup with settings and the action log; one MP4 recording per task that another agent can replay.

Details: [Changelog](CHANGELOG.md).

## Install (5–10 minutes)

You need macOS with Safari 16.4+, Claude Desktop and a free Apple ID.

1. Download `Claude-in-Safari.dmg` from [Releases](https://github.com/KLon777/claude-in-safari/releases/latest) and open it. The window is called **Install Claude in Safari**.
2. Run **Sign with my certificate** (right-click → Open if macOS blocks it). The wizard speaks your system language, copies the app (the server for Claude is inside it), then guides you through getting a free Apple Development certificate and signs everything with it, so the server's Accessibility permission survives updates.
   Xcode is needed only for that certificate (once a year, it is valid for 365 days); afterwards you can delete it.

   ![Wizard](docs/install-en/04-wizard-cert.png)
3. Open the app, then Safari → Settings → Extensions → turn on **Claude in Safari** and allow all websites.

   ![Safari extensions](docs/install-en/09-safari-extension.png)
4. Fully restart Claude Desktop (⌘Q) once. The wizard has already added the server to its config; later updates need no restart.

Try it: "Open example.com in Safari and tell me the page title."

No certificate? Quick try: `xattr -cr` the app, run `"/Applications/Claude in Safari.app/Contents/Helpers/Claude Safari Server.app/Contents/MacOS/claude-safari-server" --install`, then Safari → Develop → Allow Unsigned Extensions (repeat after each Safari restart). From source: `swiftc -O -swift-version 5 -o claude-safari-server swift-server/*.swift`, put your Team ID in `.team`, run `./rebuild.sh`.

To keep Claude off Chrome, turn Claude in Chrome off and tell Claude in your preferences: "For any browser task use the Claude in Safari MCP server (safari_* tools), never Chrome."

## Quick start

- Ask Claude as usual; before it starts, the pill on the page counts down 5 seconds (Enter starts, Space pauses, Esc stops).
- Toolbar popup: switch Touch ID, masking and recording on, see the action log and recordings.
- `claude-safari-server --pause` stops Claude everywhere until `--resume`.

## Security

Websites and foreign programs are refused (Origin check + token in `~/.claude-in-safari/token`). Rules live in `~/.claude-in-safari/policy.json` and apply at once:

```json
{
  "blocked": ["bank.example"],
  "confirm": ["mail.example.com"],
  "redact": ["crm.example.com"],
  "touchID": true
}
```

- `blocked`: no tool works on these sites (subdomains included); `confirm`: ask before acting; `redact`: mask personal data (`"*"` = all sites). Put banks and admin panels under `blocked`.
- `confirmFields` and `confirmMoney` (Touch ID for secrets and payments) are on by default.
- Every call is logged to `~/.claude-in-safari/journal.jsonl` with no typed text; session recordings go to `~/.claude-in-safari/recordings` and are kept 30 days.
- A policy does not stop prompt injection on allowed sites; use `blocked` or `confirm` for important accounts.

Check the file: `claude-safari-server --policy`. Try the filter: `echo "jane@example.com" | claude-safari-server --redact`.

## Updates

The server checks GitHub once a day and tells Claude about a new release (`CIS_NO_UPDATE_CHECK=1` turns it off). To update, download the new DMG and run the wizard again: the server inside the app restarts itself into the new file, no Claude Desktop restart needed.

## Limits

Clicks and typing are synthetic (`isTrusted=false`); pages with a strict CSP refuse `safari_eval_page`; closed shadow roots are unreachable.

## Links

[Changelog](CHANGELOG.md) · [Site](https://klon777.github.io/claude-in-safari/) · [Releases](https://github.com/KLon777/claude-in-safari/releases) · Tests: `python3 tools/policy_test.py <server>`
