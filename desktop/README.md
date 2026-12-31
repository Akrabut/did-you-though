# Did You Though? on the Mac

The [Codex hook](https://learn.chatgpt.com/docs/hooks) puts a text warning in the chat. If you already use [Codex Full Width](https://github.com/Akrabut/codex-full-width), this optional add-on turns it into a card in the main window. It leaves the signed Codex app alone.

## Using a note

Suppose the new search index is spectacularly fast. It would be nice to see it do a search.

![A canary’s 18 ms p95 came from 1,800 health checks. The card suggests comparing the same queries on both builds.](../docs/screenshots/expanded.png)

- **Expand** the summary with a click, Enter or Space. The card opens upward from the composer. The arrow points up to open and down to close. Escape closes the details.
- **Copy** takes the summary and bullets as Markdown, even when the card is closed. A checkmark confirms the copy.
- **×** means “I’m done with this.” **Not useful** means “Please take the hint.” Both dismiss the finding. With [memory](../INSPECTION.md#preference-memory) on, the latter gives similar findings less weight. If several warnings share a banner, **Not useful** leaves the others alone.
- **Hook stats** is the little icon at the bottom right. It responds immediately while Codex opens its dialog. If several hooks share a banner, Codex decides where the button goes.

Hover over an icon or focus it with the keyboard for a hint. The hints stay inside the card’s left and right edges. The card picks up your Codex theme, including custom colors, font sizes and typefaces.

### Chat actions

Each button prepares an editable draft starting with “A side agent spotted this.” Then comes the quote. **You decide what to send.**

| Button | Where the draft goes |
| --- | --- |
| Chat in this session | Right under the card |
| New chat | A fresh chat with a sentence of background when available |
| New chat ▾ → Fork this chat | A copy of the conversation so far, in the same workspace |
| Side chat | A new side pane for this thread |

![The menu previews the search latency question and offers a fork with the original history.](../docs/screenshots/chat-options.png)

**New chat** works in one click. Open the arrow beside it to preview the introduction or choose a fork. Arrow keys move between choices. Escape closes the menu.

The reviewer can write one sentence about the task and a constraint. The hook matches a short phrase against your message, and the second pass can discard the sentence. A matching phrase doesn’t prove the whole sentence right. Give it a read.

For local or older warnings, the card can use the visible title if the chat header and active sidebar entry agree. Otherwise you get just the quote. Copy, forks, side chats and the current chat skip the introduction. Drafts leave out raw tool output and the rest of the transcript. Send `did-you-though why` in the original chat to see the evidence. Sending `did-you-though share` asks Codex to check the newest open finding in that chat.

**Fork this chat** uses Codex’s **Fork** or **Branch chat** control. Both chats can edit the same files. There’s no new worktree. The card looks for a different thread with matching history before pasting. If it can’t verify the destination, it leaves the editor alone. Codex may already have opened the fork.

The buttons use the English desktop controls. Keep the window focused and the sidebar visible for **New chat**. Side chat availability depends on Codex’s workspace tools and New tab page. Typing, clicking elsewhere or switching windows can cancel the handoff. If the destination already has a draft or attachment, the card leaves it intact and offers the text separately if the original card is still visible. A suggested prompt in an empty editor is fine.

### Button counts and usage

Open **Hook stats**. Between Codex’s totals and run history you’ll see eleven button counts. Yes, one of them counts how often you check the counts.

![Button counts and an estimated API cost from an isolated test profile.](../docs/screenshots/clicks.png)

- The counters cover four chat destinations, the menu, Not useful, Copy, Expand, Collapse, Dismiss and Hook stats. Opening the menu and picking a fork count separately. Earlier totals carry over.
- Clicks and keyboard activations count even if the action fails. Hovering, focusing, pressing Escape, scripted clicks and redraws don’t. Only a completed draft gives the reviewer a hint about your interests.
- The app stores numbers under fixed button names in `did-you-though.button-clicks.v1` across chats in this local app profile. The counter keeps no message text, thread IDs, timestamps or event history. Clearing app storage clears the counts. If storage is unavailable the panel says **This window only**.
- [Reviewer tokens and estimated API cost](../INSPECTION.md#token-accounting) cover the Codex profile. Your plan may cover them at no extra cost. If the local helper is unavailable, the rest of the dialog still works. You can also send `did-you-though usage`.

## Install or remove

[Install the Rust hook](../README.md#install) first. You’ll need Node 24 or newer and a supported Full Width installation. Read [how the local connection works](#local-connection) before enabling it. The installer checks the exact launcher source and stops if it finds an unfamiliar or independently edited version.

From the project root, run

```sh
node desktop/full-width.mjs install
node desktop/full-width.mjs check
```

Start Codex through Full Width. To remove the card, run `node desktop/full-width.mjs remove` to restore the saved launcher, then relaunch. An open window keeps its current UI until reload.

If you start Codex directly, reload the renderer or replace Full Width, you may see the plain text warning. The card recognizes older test, PR and read-only warnings. Other unstructured warnings stay as text.

## Local connection

The adapter supports the [published Full Width launcher at b2602ca](https://github.com/Akrabut/codex-full-width/tree/b2602caf13528b5abe692b986e2d81a6403e1eec) and a checked variant with a startup readiness check. Read [Full Width’s security notes](https://github.com/Akrabut/codex-full-width/blob/b2602caf13528b5abe692b986e2d81a6403e1eec/SECURITY.md). Skip this add-on if you don’t want a local debugging connection.

After Full Width verifies the app and primary renderer, the launcher keeps its existing connection open for the life of the window. It opens no additional port, installs no login service and doesn’t poll the app. It handles two kinds of events.

- **Hook stats** asks a local copy of the Rust executable for usage. Only the expected numeric fields go back to the renderer.
- A completed draft or **Not useful** sends the action and a short digest of the displayed finding. The helper checks the digest against recent local findings before updating a category score. It ignores unknown, expired, muted and repeated signals. An older warning whose wording changed may have no match.

The launcher verifies the renderer and helper digests. It accepts no command line, path, chat text or category from the UI. It runs the helper directly without a shell. The helper never calls a model or posts a notification. The card renders text, emphasis, inline code and lists. Links and HTML stay inert. If a Codex update changes the controls, the underlying warning remains available.

## Tests

The runtime has no third-party JavaScript dependencies. The browser suite uses local Chrome and an offline imitation of the desktop window, including one warning from the actual Rust hook. It leaves your signed-in chats alone.

```sh
./build.sh
npm ci --prefix desktop --ignore-scripts
npm test --prefix desktop
```

Set `CHROME_BIN` to choose another Chromium executable. Set `DID_YOU_THOUGH_PREVIEWS` to a directory to regenerate the screenshots.
