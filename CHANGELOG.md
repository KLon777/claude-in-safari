# Changelog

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
