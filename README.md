# Did You Though?

**Codex says “All tests passed.” The test runner begs to differ.**

![An expanded finding shows the failing unittest result, a suggested rerun and four actions.](docs/screenshots/expanded.png)

A second pair of eyes for Codex, inspired by [Claude Code’s You should know](https://code.claude.com/docs/en/interactive-mode#you-should-know-suggestions). The plugin checks what Codex says against what happened in the chat. A finding appears in the conversation where it happened. The reviewer has its own completion notifications turned off.

[Download a build](https://github.com/Akrabut/did-you-though/releases/latest) · [Install](#install) · [Upgrade](MIGRATING.md) · [Desktop card](desktop/README.md) · [How it works](INSPECTION.md)

## What it catches

**Local checks** run by default. They can flag a failed test described as a pass, a PR called merged while it’s still open, or a successful edit after you asked for a read-only review. They run in Rust without a model request.

**Optional model review** looks for things that could change your decision. Say Codex verified a rollout with a staff account. While it’s working, a private reminder can prompt it to check customer access. If it already explains the gap, the reviewer should stay quiet. If it says customers are live despite evidence to the contrary, you can see why that matters.

![A light theme finding explains that revision 817 is live but the flag is off for customers.](docs/screenshots/release-640.png)

## In the chat

The CLI and standard desktop app show a text warning. The **optional macOS card** pictured here requires [Codex Full Width](desktop/README.md) and a separate install. It starts with just the summary.

![Collapsed warning showing one failed test, with expand, copy and close controls.](docs/screenshots/collapsed.png)

Expand the card for up to three supporting points. Every chat action prepares an **editable draft**. You decide whether to send it.

- **Chat in this session** and **Side chat** quote the finding where the conversation is already available.
- **New chat** adds a one-sentence introduction when available. The reviewer writes it during the original check. Clicking the button costs no additional model tokens.
- **New chat ▾ → Fork this chat** uses Codex’s native fork to keep the conversation history and current files. Only the finding goes into the new composer.

![The New chat menu previews the task description and offers Fork this chat.](docs/screenshots/chat-options.png)

Open the chevron to preview the introduction. A local warning or older card can use the verified title of the current chat. If neither is available, the draft contains just the quote. [How the handoff works](desktop/README.md#chat-actions)

**Not useful** closes the finding and gives similar suggestions less weight when memory is on. The × dismisses without rating it. The adapter keeps the launcher connected while Codex runs to [pass local feedback and usage totals](desktop/README.md#local-connection).

### What did the reviews cost?

Hook stats shows button counts, reviewer tokens and estimated API cost. These screenshots use sample conversations and counts.

![Hook stats with eleven local click counts, 29,030 reviewer tokens and an estimated API cost of $0.1636.](docs/screenshots/clicks.png)

**Your plan may include this usage at no additional charge.** The estimate uses [standard OpenAI API rates](https://developers.openai.com/api/docs/pricing/) for recognized models. Cached tokens are part of the input total and use the cached rate. The display identifies partial coverage when a provider, model or usage report is missing. [Pricing assumptions](INSPECTION.md#token-accounting)

## A small memory you control

The plugin can remember up to **five review priorities** on this device. It stores category scores, ages and a few counters. It never copies names, quotes, code or chat history into this memory.

- **Not useful** is a strong negative signal. Preparing a complete chat draft or explicitly sharing a finding is a weak positive signal. Two different findings can establish a preference. Repeat clicks on one finding do not add weight.
- Clear requests such as “Always flag rollout gaps” can give a category priority. Recent feedback matters more. Scores fade every ten days and expire within 30 days.
- After **12 human suggestions**, the next quiet, opted-in review with enough time can check the memory in a separate temporary model thread. It gets scores, ages and feedback totals, with the normal Codex environment context. It can soften conflicting inferences or remove stale ones. It cannot add facts, change your focus file or silence direct contradictions. No model call is needed when the memory is empty.

Type `did-you-though memory` to see what the reviewer learned. `did-you-though memory off` clears it and stops learning across this profile. Local checks work independently of memory. [How the scores and checks work](INSPECTION.md#preference-memory)

## Install

Use a recent Codex CLI on [macOS or Linux](#macos-and-linux) or [Windows x64](#windows-x64-experimental). If you installed the previous release, [migrate it first](MIGRATING.md) to avoid running both plugins.

### macOS and Linux

**With a prebuilt package**, download the matching archive from [Releases](https://github.com/Akrabut/did-you-though/releases/latest), extract it and open the directory that contains this README. Choose `macos-arm64` for Apple silicon. Linux builds use glibc and come in `linux-arm64` and `linux-x86_64` variants. The Apple silicon executable is ad hoc signed and has no Apple notarization.

**From source**, use Rust 1.91 or newer. The Git checkout needs this build step.

```sh
git clone https://github.com/Akrabut/did-you-though.git
cd did-you-though
./build.sh
```

**Register the local plugin** from the extracted or built directory. Keep that directory in a stable location.

```sh
codex plugin marketplace add "$PWD"
codex plugin add did-you-though@did-you-though-local
```

Start a new session. In `/hooks` in the CLI or **Settings → Hooks** in the desktop app, inspect the [four commands](plugin/hooks/hooks.json) and trust the ones you want. All four are needed for full functionality. Submit `did-you-though status` as its own chat message to verify that the prompt hook is active.

**Want the cards in the screenshots?** Follow the [desktop setup](desktop/README.md#install-or-remove) if you already use the supported Full Width launcher on macOS. Text warnings work without it.

### Windows x64 (experimental)

**This build has not been tested on a live Windows system.** The release includes an unsigned Windows executable. The [verification notes](EVALUATION.md#windows) describe the Wine and PowerShell checks. It uses native PowerShell hooks and shows text warnings. The interactive card is macOS-only.

1. Download `did-you-though-v0.5.0-windows-x86_64.zip` from [Releases](https://github.com/Akrabut/did-you-though/releases/latest). Extract the entire directory somewhere permanent.
2. In PowerShell, open the directory containing this README and run `.\install.ps1`. To build from a source checkout instead, install Rust 1.91 or newer and the Windows build tools, then run `.\install.ps1 -FromSource`.
3. Start a new Codex session. Review the four hooks in `/hooks` or **Settings → Hooks** and submit `did-you-though status`. Local checks are the default.

For a standard direct OpenAI account, the optional reviewer needs an absolute path to the actual `codex.exe`. Read the data and provider guidance below first. Replace the example path with your own.

```powershell
.\plugin\did-you-though.exe setup openai 'C:\Tools\Codex\codex.exe'
```

If you use Codex inside WSL, follow the Linux instructions inside that environment.

### Turn on the independent reviewer

**Model review is opt-in.** It uses the active model when available and sends selected visible conversation text, including tool inputs and results, to a separate Codex request. The reviewer requests **High** reasoning effort for suggestions and confirmation, and **Medium** for occasional memory cleanup. Your main chat keeps its own settings. Review uses your account and can add several seconds at the end of a turn. Enable it only for conversations you can send to the selected destination.

For a standard direct OpenAI setup on macOS or Linux, run this once in the package directory.

```sh
./plugin/did-you-though setup openai
```

This selects the normal OpenAI service using your Codex login. You can supply a trusted absolute CLI path as a final argument. Setup never replaces an existing config. If you use a profile, gateway or one-off URL override, read [provider routing](INSPECTION.md#provider-routing) first. The hook cannot see all the original CLI flags.

The installed hooks read the configuration on subsequent events. `did-you-though status` reports the mode and latest outcome. After a tool-backed task, a nonzero request count shows that a model review started. A model failure leaves ordinary Codex work running.

## Chat commands

Use these exact messages in the chat. Ordinary replies, including bare numbers, stay with Codex.

| Message | Effect |
| --- | --- |
| `did-you-though why` | Inspect the newest human note while it is open. Model findings include excerpts. Local checks describe the observation directly. |
| `did-you-though share` | Ask Codex to recheck the note and evidence. This starts a model turn. |
| `did-you-though known` | Mark the topic as understood. |
| `did-you-though dismiss` | Close the note without a survey. Repeated dismissals slow down ordinary interruptions. |
| `did-you-though off` or `did-you-though on` | Mute or resume checks for this conversation. |
| `did-you-though status` | Show this chat’s mode, reviewer effort, counts, reviewer tokens, estimated API cost and latest outcome. |
| `did-you-though usage` | Show reviewer token and cost totals for this local profile. |
| `did-you-though memory` | Inspect local priorities and the automatic check counter. |
| `did-you-though memory clear` | Clear learned priorities and feedback totals. |
| `did-you-though memory off` or `did-you-though memory on` | Clear and stop learning, or resume with empty memory. |

Closing the newest note never selects an older one for sharing. The main Codex model only receives a human note if you explicitly share it or send a draft containing it. The independent reviewer may see earlier notes in the same conversation. A quiet reminder goes to Codex as untrusted context to check. It cannot authorize an action. The plugin never undoes edits, blocks tools or rewrites the answer.

### Make it useful to you

Optionally put a few priorities in `$CODEX_HOME/did-you-though/focus.md`. The usual home is `~/.codex`. For example,

> Flag anything that would change what I can promise a customer. Distinguish deployment, rollout and acceptance. Let Codex quietly handle missing checks while there’s still time to do them.

This text applies across the profile. Keep it free of private details. It must be a regular file you own, at most 8 KiB, with no group or public write access.

### How often will it speak?

- A routine turn gets at most one model-generated human warning. A distinct urgent issue or a local contradiction can bring the total to two. Ordinary warnings have a two-minute cooldown, extended to ten minutes after repeated dismissals.
- A human warning from the model needs two or three exact, distinct source excerpts and a second pass that tries to disprove it. The reviewer should suppress resolved problems, accepted tradeoffs and limitations already explained.
- Codex can receive up to two quiet reminders in a turn, at least four tool calls apart. The host chooses when to deliver them.
- Background checks run after meaningful changes, high-impact signals or sustained activity. A synchronous final review can catch a misleading conclusion. To avoid that wait, add `"skip_final_review": true` to your existing [settings](INSPECTION.md#settings).

## Data and limitations

The plugin uses a bounded selection from the local thread, including earlier requirements across working directories. It skips hidden reasoning, developer messages and raw unpublished hook payloads. Filtering common secrets is best effort. Turning review on again can include earlier messages from this chat, including text written while muted. Use a separate chat that stays local-only for material that must never enter a later review.

Local state under `$CODEX_HOME/did-you-though/` includes aggregate usage, the preference file, hashes and up to 16 notes with evidence per thread. By default the root is `~/.codex` or `%USERPROFILE%\.codex` on Windows. Expired notes are pruned on later activity after seven days. A mute survives expiry. Incomplete logs, changed tool formats, timeouts and incorrect model judgments can cause misses or false alerts. Silence is no guarantee of correctness.

## Remove or update

```sh
codex plugin remove did-you-though@did-you-though-local
codex plugin marketplace remove did-you-though-local
```

Uninstalling leaves your local settings and notes in place. If you installed the optional desktop card, [remove it separately](desktop/README.md). To update, remove the installed copy, build or extract the new version, register it and review hook trust again. Version 0.3 and later require an explicit review destination.

## Development

```sh
cargo test --locked
./build.sh
python3 -B tests/engine_smoke.py
```

The integration test uses temporary homes, real Codex engines, and a loopback model fixture. Set `TEST_CLI` to the CLI path you want to check. The [desktop tests](desktop/README.md#tests) run in an offline browser.

[Evidence and measurements](EVALUATION.md) · [Design and configuration](INSPECTION.md) · [Review instructions](src/judge.md) · [MIT license](LICENSE) · [Dependency notices](THIRD_PARTY_NOTICES.txt)

Independent project inspired by [Claude Code’s You should know](https://code.claude.com/docs/en/interactive-mode#you-should-know-suggestions) and [iliaal’s Codex port](https://github.com/iliaal/codex-you-should-know).
