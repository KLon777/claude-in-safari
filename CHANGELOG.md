# Changelog

## 1.3.1

Two agents at once stay apart; texts in one place.

- **Switched off is not paused.** With the popup's switch off, a tool call is refused at once with "turned off by the user, ask them to turn it on", and `safari_wait_for_user` says so instead of waiting in a loop; waiting is only for a pause on the pill.
- **The countdown comes once per session, in Claude's window, not over your page.** It runs when an agent gets its first tab there (again if the window was closed or its tabs are gone); while one of its own tabs is open, work goes on without it, however long the pause. Another agent that opens a tab in the same window gets its own countdown. For `safari_new_tab(url)` the window opens at once with the site and the 5 seconds count down on that tab once it has loaded (Esc or hold closes it); any other first call counts down on a blank tab that goes away afterwards.
- **Windows are laid out when the countdown starts**, not after the first call: Safari's window and Claude Desktop take their 70/30 places and come forward while the 5 seconds run.
- **"Returning to Claude in 5" when the work is over.** The agent calls the new tool **`safari_done`** when it has finished; if the windows were laid out, the page counts 5 seconds down (Enter: now, Esc or Space: leave everything as it is; a new call cancels it), then the windows go back to how they were and Claude Desktop comes to the front, so the answer is in sight. Without that call the same happens after 30 quiet seconds. If work goes on after the windows went back, they are laid out again with the next call. With another agent still working, `safari_done` leaves the windows alone. If the countdown cannot be shown, the windows go back by themselves after 2 quiet minutes.
- **Safari's own empty start window is closed** when Claude opens its window (only when it is the single window with a single empty tab), so it no longer sits behind it.
- **Two agents do not share a default tab.** A call without a tab id used to go to the tab in front, even when it was another agent's; now it goes to the agent's own working tab.
- **An agent keeps its name when the server restarts for an update.**
- **Each agent records into its own video.** Two agents working together no longer mix their steps in one file; each has its own recording and its own note, a Stop ends only that agent's recording.
- **The pill names and numbers the agents** when more than one works at once: "2 · Release notes". The number is automatic; the name is the one the agent gives itself with the new optional `safari_name_session` tool (the chat's title, say), else the MCP client's own name.
- **Texts of the popup, the pill, the action log and the server's confirmation dialogs are in `tools/i18n/<lang>/ext.json`** (built into `extension/i18n.js` and `swift-server/Texts.swift` by `tools/gen_ext_i18n.py`): a new language is a folder, a missing key shows in English (the dialogs follow the system language, `CIS_LANG` overrides). The unused strings of the removed Pause / Stop buttons are gone.
- A server that restarts into a new file (after an update) now finishes its open recordings first; empty recording files left by a replaced or killed server are removed.
- A recording's first frame no longer waits for the folder to exist before its note is written.
- **Touch ID asks in words.** For cookies, storage and a new tab the question reads "allow Claude on example.org to work with cookies" (in Russian too), no address and no raw `get`; the confirmation dialog's third button says "Allow this site until restart".
- **The test answer switches (`CIS_OWNER_ANSWER`, `CIS_CONFIRM_ANSWER`, `CIS_OWNER_PREVIEW`) exist only in test builds** (`-D CIS_TEST`, used by `tools/policy_test.py`); the released app has no environment variable that can answer for you.
- **Easier to read:** the pill's Pause, Stop, Resume, Start now and Back now labels have contrast of at least 4.5:1 in light and dark; without a Touch ID sensor the popup shows a neutral "Password only" instead of a warning; the Accessibility hint fits the full width and names "Claude Safari Server"; the popup's switch tooltip follows the state.
- The DMG window: headings in sentence case, and no white strip at the bottom on a clean macOS.
- Popup: the icon of the Accessibility row is back, and the note about 30 days and the Open folder button stay under the list of recordings instead of scrolling away with it.

## 1.3.0

One DMG, a simpler popup, and Claude waits for you.

- **One DMG for every language: `Claude-in-Safari.dmg`.** The installer window, the signing wizard (it follows the system language, English as the fallback) and the README inside are one for all; texts live in `tools/i18n/<lang>/`, so a new language is a folder. The old `Claude-in-Safari-en.dmg` / `-ru.dmg` links stop working.
- **A simpler popup.** One switch at the top turns Claude on or off in Safari for every task (it stays after Safari restarts); no logo, no Pause / Stop buttons there. The state dot has a ring and is never the only signal (the state is also written out). The recordings list shows Open and Share on hover, and says recordings are deleted after 30 days. Colors meet contrast in light and dark, switches and options work from the keyboard.
- **Pause and Stop of one task are only on the pill.** The pill also shrinks with a narrow window.
- **Claude waits for you.** When you pause (to sign in, for example), the agent's answer now says so and the new `safari_wait_for_user` tool waits for you to continue or stop the task, 50 s per call (below the clients' own timeout), and the pause lasts 30 minutes without any call before it turns into a stop. A request the client cancelled does not run after you resume.
- **Tabs Claude did not open need your Touch ID.** `safari_tabs` shows such a tab by title and site only (no path, no query); before Claude reads or works in it, Touch ID (or the Mac password) is asked once per tab. Switch: `confirmForeignTabs` in `policy.json` (on by default).

## 1.2.3

Clicks tell you what happened, errors come back at once.

- **A silent page fails fast.** A page that does not answer the extension (busy, or a site that blocks it) now returns a clear error after 15 s (`wait` and `eval_page`: up to 35 s) instead of holding the call for 45 s, and a click that gets no answer is reported as an error, not as done.
- **A click now says whether the page reacted.** After a click on a control (link, button, field, anything with a pointer cursor or a role), the page is watched for 0.4 s (address, any content change, focus, the control's own state, e.g. a checkbox). If nothing changed, the answer adds one line: a site with page protection may ignore synthetic clicks, check with `safari_screenshot`, and use `safari_screen_point` for a real click. When the page did react, the answer is unchanged.
- A click on a link by x,y now follows the link (Safari ignored the dispatched click event for links; clicks by ref were fine).
- **Ordinary page errors come back at once.** A stale ref, a `wait` that finds nothing or a missing element used to look like a silent page for 15-45 s, because Safari does not pass a rejected promise to the sender; they now return as errors.
- **Clicks, drags and the policy check by x,y see the real page.** Safari's `elementFromPoint` also returns elements with `pointer-events: none`, so Claude's own overlay took the clicks and the confirmation check could look at the overlay instead of the button. The overlay is now skipped.
- **A cleaner DMG window.** Two cards instead of three, no cropped bottom or scrollbar, the badge no longer covers an icon, Russian text fixed ("Программы"), and the app inside the image passes `codesign --verify --strict` (no hidden-extension flag on the bundles).
- Spotlight no longer indexes the recordings folder (`.metadata_never_index`).
- The wizard in the DMG has its own icon (the app icon with a download arrow) instead of the default script icon.

## 1.2.2

One app.

- **The MCP server is inside Claude in Safari.app** (`Contents/Helpers/Claude Safari Server.app`, with its own icon in the Accessibility list), so there is one thing to install, sign and update. The separate "Claude Safari Server" folder is gone from the DMG and nothing goes to /Users/Shared any more.
- **Signed from the inside out** (server, extension, app): ad-hoc in the public DMG, with your own Apple Development certificate in the wizard, so the server's Accessibility permission survives updates.
- The wizard puts the path of the server inside the installed app into Claude Desktop's config (`--install` overwrites an older /Users/Shared path). Old installs are not migrated.
- When the app is replaced, a running server notices the new file at its path and restarts into it when idle: no Claude Desktop restart. It also checks GitHub once a day and tells you about a new version with a link.

## 1.2.1

More actions need you, whoever asked for them.

- **Touch ID (or Apple Watch, or the Mac password) every time** before Claude grants or revokes access (OAuth Authorize, Revoke access), deletes or deactivates an account, changes a password, 2FA, keys or e-mail, or presses a button the site warns cannot be undone; the question quotes the site's warning.
- **Once per site for the task:** signing in in any way (e-mail and password, a code or magic link, a passkey, SSO, "Continue with Google/Apple/GitHub/Microsoft…", links to sign-in and OAuth pages), creating an account, and sending or publishing in your name (Submit, Post, Send, Comment, Reply).
- **Warnings are read.** `safari_read_page` and `safari_snapshot` return the page's warnings about irreversible actions ("cannot be undone", "are you sure", dialogs) with a note telling the agent to explain them to you and get your explicit yes in the chat first.
- **Scripts** (`safari_eval`, `safari_eval_page`) need Touch ID once per site for the task and are not allowed at all on bank and payment pages or in account, security and settings pages. The action log names the buttons a script pressed.
- **A window of its own:** Claude works in one separate Safari window, apart from yours. Its first new tab opens the window, every later new tab (of any agent) is a tab in it, and it is opened again if you closed it. Your windows and tabs are never touched or resized. Pause and Stop on a tab's pill act on the agent that works in that tab only (the popup's Pause and Stop stay for everyone), and so do restoring the windows and the "working tab closed" state; every agent's working tab shows its own pill. Recording is still one switch for all agents.
- **`safari_new_tab` always opens a new tab** in that window: Claude no longer reuses an open tab of the same site (the question is gone). Nothing Claude opens is closed automatically, not at the end of the task and not by Stop: you close the tabs.
- Windows side by side now glide into place and back (about a third of a second), and jump instantly when macOS "Reduce motion" is on. They are put back whenever the task ends, and a window is only left alone if you moved it, not if its app resized it.
- Windows are laid out once Claude's own window is open (its first new tab): Claude's window goes left, the Claude app right, and your own windows are never resized.
- Windows left tiled by a session that was killed or restarted are put back by the next server that starts, or by any idle one after 90 s.
- The server is now a small app, "Claude Safari Server", with the Claude in Safari icon (Accessibility and other system lists show it). The old path `claude-safari-server` stays as a link, so Claude Desktop's config keeps working.
- **Updates no longer need a Claude Desktop restart:** a running server that finds its file replaced starts the new one in its own place when idle (same connection, a few seconds, `tools/list_changed` is sent). Claude Desktop only needs to be restarted once, for the first update that has this.
- Masking no longer takes product part numbers (KF556C36BBEK2-32) for IBANs: an IBAN must pass the mod-97 check.
- Popup: "Ask before" is now "Ask" (passwords and cards; payments, transfers and deletion).
- If the tab Claude works in is closed, Claude does not move on to another tab by itself: calls are refused until it opens its own tab or a new task starts.
- Stop on the pill works from any tab and the pill simply goes away; the pill's status text no longer shifts the buttons and fades between steps.
- The toolbar popup no longer hangs when the extension does not answer: after 6 s it says so (restart Safari) instead of freezing, and the Turn on / Turn off button shows it is waiting.
- The confirmation window closes by itself after an Apple Watch approval; the toolbar popup scrolls again.

## 1.2.0

You stay in control, your data stays yours, and every session can be recorded.

- **Touch ID for dangerous actions.** Before Claude types into a password, card or code field, or presses a button that pays, orders, transfers money or deletes, the Mac asks for Touch ID (or your Mac password). No answer means no, whoever asked: a chat, a web page or a recording. Settings: `confirmFields`, `confirmMoney` in `policy.json`.
- **Your password stays yours.** On a password field the page asks "I'll type my own" (default; Safari's suggested strong password works too) or "Let Claude type it (Touch ID)". If you type it, Claude never sees the value.
- **Personal data hidden.** On the sites you choose, names, e-mails, phones, cards, IBANs and addresses are masked in text and painted over on screenshots on your Mac, before Claude sees them. Password values never leave the page.
- **Pill on the page.** A 5-second countdown before Claude starts, its current action, Pause and Stop. "Turn off" in the toolbar popup stops Claude in Safari for every task until you turn it back on.
- **Toolbar popup.** Connection state, the rule for this site, switches for Touch ID, masking, recording and window layout, the action log, recordings and diagnostics.
- **Session recording.** One MP4 per task with a caption for every step; personal input is painted over and shown as `{input N}`. The video carries its steps for another agent: `safari_guide` reads them, and the agent is told to show them to you and ask before doing anything sensitive.
- **Windows side by side.** Safari takes ~70% of the screen and Claude the rest during a task; windows go back afterwards.
- **Action log and update check.** `~/.claude-in-safari/journal.jsonl` (no typed text) and a once-a-day check for a new release.

## 1.1.1

- `safari_upload_file` finds the real file input behind a button, label, menu item or drop zone (label/for, aria-controls, the element's own subtree, the nearest container, the page's only file input) and says how it found it; it falls back to dropping the file on the element only when no input exists.
- `safari_snapshot` lists hidden `<input type=file>` elements (marked `hidden`), so they get a ref like any other control.
- Two languages, two independent distributions: `Claude-in-Safari-ru.dmg` and `Claude-in-Safari-en.dmg` (signing wizard, window background, README.txt and the wizard's file name in one language each). The wizard comes from one template, `tools/sign-wizard.template.applescript`, filled by `tools/gen_wizard.py`; `tools/build_release.sh [ru] [en]` builds both.
- The server's confirmation dialogs use the system language (Russian or English; `CIS_LANG=ru|en` overrides) instead of a bilingual text.
- The site is split into two pages, English at `/` and Russian at `/ru/` (`tools/gen_site.py`), with hreflang links and an updated install section; README.md / README.en.md name their own disk image.
- The container app's window ("extension is currently on/off", "Quit and Open Safari Settings…") is shown in Russian or English by the system language (`Resources/Script.js`); other languages fall back to English.
- Tests: new live check (hidden input behind a menu item) in `tools/feature_test_110.py`; real GitHub "Social preview" upload verified by hand.

## 1.1.0
- New tools: `safari_snapshot` (accessibility-style page tree with refs), `safari_reader` (main article as markdown), `safari_screenshot_element`, `safari_save_pdf` (whole page to a PDF under your home folder, never overwrites), `safari_drag` (pointer + HTML5 drag and drop), `safari_dialog` (alert/confirm/prompt: intercept, answer, list), `safari_upload_file` (put a file from the Mac into a file input or drop zone), `safari_cookies`, `safari_storage`.
- Sensitive tools (cookies, storage, file upload) always ask in a dialog, even with no policy; `allowSensitive` in `policy.json` lists sites where they go ahead. Upload refuses key/credential folders and files over 20 MB. `safari_dialog` and `safari_drag` count as acting tools for `confirm`.
- Indicator: the tab Claude is working on gets an amber frame and a "Claude is working in this tab" label (hidden in screenshots and OCR, fades after a few seconds).
- The extension asks for the `cookies` permission (Safari shows it once after the update).
- README: instruction text that keeps Claude on Safari and away from Claude in Chrome.
- `tools/policy_test.py`: 62 checks (sensitive tools, upload, PDF).
- `tools/feature_test_110.py`: live check of all new tools on a local page and, with `--real`, on Wikipedia, GitHub, example.com and the-internet.herokuapp.com.
- Reads and waits sent to a page that is being replaced (form submit, redirect) are now repeated against the new document instead of hanging until the 45 s timeout.
- Known Safari quirk: after `safari_cookies delete`, the tab that already read `document.cookie` keeps showing the cookie; a fresh tab does not.

## 1.0.3
- Site policy (`~/.claude-in-safari/policy.json`): `blocked`, `confirm`, `confirmAll`; tabs of blocked sites are hidden in `safari_tabs`; fail closed on a broken policy file.
- New extension method `tab_info` (the policy needs the extension 1.0.3).
- `claude-safari-server --policy` shows the policy file and its state.
- Pages without a host are matched by scheme (`file:`, `favorites:`, `about:`); `"*"` covers them. Tabs whose address Safari hides (site set to Deny) are refused while a policy is active.
- `tools/policy_test.py`: 39 automated checks without Safari.
- New app icon; refreshed install screenshots.

## 0.2.0
- Origin + token protection of the local WebSocket, signing wizard, full install manual.
