# Did You Though? · Desktop card

This optional local add-on uses an existing installation of [Codex Full Width](https://github.com/Akrabut/codex-full-width) on macOS. The [Codex hook](https://learn.chatgpt.com/docs/hooks) emits one ordinary thread warning. In the primary Full Width window, this add-on renders the warning as a disclosure with native hook statistics and dismissal. The signed app stays unchanged.

## Using a note

![Expanded note with a failed test, three chat actions and Not useful.](../docs/screenshots/expanded.png)

Click the summary or press Enter or Space on it. The card opens upward from the composer. The chevron points up to expand and down to collapse. Escape also collapses it. **Copy finding** in the upper right copies the summary and all details as Markdown, including when closed. The checkmark stays inside the card.

Hover over an icon or focus it with the keyboard to see its action. The chevron’s tooltip changes from **Expand** to **Collapse** when the card opens. The expanded footer keeps Codex’s original **Hook stats** icon and tooltip at the lower right. Pressing it gives immediate feedback while the native dialog opens. A banner shared with other hook warnings keeps Codex’s own button layout.

The card and tooltips follow the app’s active theme, including custom fonts, sizes, colors and accents. The hints stay within the left and right edges of the card.

Choose **Not useful** in the expanded action row to dismiss the finding and record one **Not useful** click. The **×** dismisses without marking it as unhelpful. If Codex groups several warnings in the same banner, **Not useful** hides only the selected finding. With [preference memory](../INSPECTION.md#preference-memory) on, this lowers the weight of similar findings. A successful chat handoff is a weaker signal of interest. Neither action submits a chat or sends a feedback request to a model.

### Button counts and usage

Open the native **Hook stats** icon on a finding to see **Did You Though? · Clicks** between Codex’s run totals and run history. The nine totals cover the three chat actions, Not useful, copy, expand, collapse, dismiss and Hook stats itself. Opening this dialog counts immediately. Each **Not useful** click increments just its own button total. Use the next finding to check the count after closing the current one.

![Button totals from an isolated test profile.](../docs/screenshots/clicks.png)

The counts start when this feature is installed. They include mouse clicks and keyboard button activations, even if the requested action cannot finish. Hover, focus, Escape, programmatic clicks and redraws do not count. The totals span chats in this local Codex app profile. They contain only numbers under the fixed action names in the local storage key `did-you-though.button-clicks.v1`. No events, thread IDs, timestamps or content are recorded or sent. Clearing app storage clears the totals. If local storage is unavailable, the panel indicates that counts last for this window only.

The panel also loads [reviewer token totals and estimated API cost](../INSPECTION.md#token-accounting) across this profile. If the local helper is unavailable, the rest of the dialog still works. The chat command `did-you-though usage` reports the same profile totals.

### Chat actions

| Action | Destination |
| --- | --- |
| Chat in this session | The composer under this finding |
| New chat | A fresh chat via the sidebar’s New chat button |
| Side chat | A new side pane for this thread through its workspace tools or New tab page |

A click writes “A side agent shared this finding.” followed by the quoted summary and details into the destination editor. Add a question or edit the text before sending. The draft contains no hidden transcript, original tool receipts or extra chat history. A new chat may need more context from you. Use `did-you-though why` for the original excerpts in this thread. The existing `did-you-though share` command explicitly asks the main model to recheck the newest open note.

The buttons use visible controls in the English desktop UI. They require a focused window and a single identifiable destination. Keep the sidebar visible for New chat. Codex may limit side chats. An automatic Codex suggestion is still an empty editor. If you already have text or an attachment, the add-on preserves it and offers the finding separately when the original card is still visible. Clicking elsewhere, typing or switching windows cancels a pending handoff. Nothing is sent automatically.

## Install or remove

Install the Rust hook first. Use this adapter only if you already run the supported Full Width launcher and accept its use of a local debugging connection. The installer checks the exact launcher source and refuses an unfamiliar or independently edited version. Use Node 24 or newer from the project root.

```sh
node desktop/full-width.mjs install
node desktop/full-width.mjs check
```

Start the next desktop session through Codex Full Width. Run `node desktop/full-width.mjs remove` to restore the saved launcher, then relaunch. An existing window retains its in-memory UI until reload. Starting the app directly, reloading the renderer or replacing Full Width can leave only the text version. Older test, PR and read-only warnings are supported in the card. Other unstructured warnings stay as text.

## Local connection

The adapter supports the [published Full Width launcher at b2602ca](https://github.com/Akrabut/codex-full-width/tree/b2602caf13528b5abe692b986e2d81a6403e1eec) and a checked variant with a startup readiness check. Read [Full Width’s security notes](https://github.com/Akrabut/codex-full-width/blob/b2602caf13528b5abe692b986e2d81a6403e1eec/SECURITY.md) before installing. This option is for users comfortable with local debugging access.

After Full Width verifies the app and its primary renderer, the adapter keeps that existing connection open for the window’s lifetime. The launcher process stays alive to receive two kinds of events. It does not open another port, poll the app, or install a login service.

- Opening Hook stats requests numeric totals from a local copy of the Rust executable. Only allowlisted numbers go back to the renderer.
- A completed chat draft or **Not useful** sends the action and a short digest of the displayed finding. The Rust helper checks that digest against recent, locally stored human findings before updating a category score. It ignores unknown, expired, muted and repeated signals. An older warning whose wording has changed may have no matching receipt.

The launcher verifies the renderer and helper digests. It accepts no command line, path, chat text or category from the UI. It runs the helper directly without a shell. The helper does not request a model or post a notification. The card formats matching hook paragraphs as text, emphasis, inline code and lists. Links and HTML stay inert. If an app update changes the controls, the underlying text warning remains available.

## Tests

The runtime has no third-party JavaScript dependencies. Browser tests use a locally installed Chrome and a standalone, offline UI fixture, including one warning generated by the real Rust binary. They do not interact with a signed-in client. Set `CHROME_BIN` to choose a different local Chromium executable. Set `DID_YOU_THOUGH_PREVIEWS` to an output directory to capture the fixture.

```sh
./build.sh
npm ci --prefix desktop --ignore-scripts
npm test --prefix desktop
```
