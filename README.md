# Did You Though?

> The canary cut search p95 from 310 ms to 18 ms. I’d roll it out to everyone.

Excellent news for the load balancer.

![The canary handled zero searches. Its 18 ms p95 came from 1,800 health checks. The stable build’s 310 ms came from real searches.](docs/screenshots/expanded.png)

**Did You Though?** is a Codex plugin for that moment when “done” sounds a little too confident and you start scrolling back through 300 lines of logs.

In this [fictional rollout](EVALUATION.md#live-handoff-check), both numbers were right. They just measured different things. Spotting that takes the [optional model reviewer](#turn-on-the-independent-reviewer). The [macOS card](desktop/README.md) is optional too.

[Install](#install) · [Upgrade](MIGRATING.md) · [Chat commands](#chat-commands) · [How it works](INSPECTION.md)

## What it catches

Out of the box, three checks run locally in Rust.

| Codex says | The log says |
| --- | --- |
| “Vitest passed.” | The last Vitest run still had failures. |
| “I merged PR #42.” | GitHub last showed #42 as open or closed without a merge. |
| “I’ll just take a look.” | You asked for read-only work. A patch went through. |

That last one is particularly useful if you had a fairly literal interpretation of *read-only*.

With model review on, say you ask whether paying customers can export invoices. Codex checks with a staff account. Lovely news for the staff.

While Codex is still working, the reviewer can quietly remind it to check a customer account. If Codex explains the gap, you’ve already heard it. If it declares victory anyway, you might get this.

![Revision 817 is live, but the customer rollout is at 0% and a customer export returned 403.](docs/screenshots/release-640.png)

The reviewer can be wrong too. That’s why there’s a `did-you-though why` command.

## In the chat

The CLI and desktop app show a text warning in the chat where it happened. The card in these screenshots is an [optional add-on for Codex Full Width on macOS](desktop/README.md). The reviewer’s own completion alerts are off. Your normal Codex notifications stay as they are.

![The collapsed card reads “The canary handled zero search requests.”](docs/screenshots/collapsed.png)

Expand for the evidence. **Copy** takes the Markdown. The chat buttons put a quote in an editable draft. You still get to decide whether this deserves another conversation.

- **Chat in this session** puts it in the current composer.
- **Side chat** takes the detour in a separate pane.
- **New chat** brings a sentence about what you were trying to do. The reviewer writes it during the original check, so the click costs no extra tokens. A local or older warning can use the verified chat title instead. If neither is available, you get just the quote.
- **New chat ▾ → Fork this chat** brings the conversation history. Both chats can edit the same files.

![New chat previews the search latency question and the instruction to leave traffic alone. Fork this chat keeps the conversation history.](docs/screenshots/chat-options.png)

**×** closes the warning. **Not useful** closes it *and* tells the reviewer to give similar findings less weight. There’s no exit interview.

### What did the reviews cost?

Open **Hook stats** for clicks, tokens and an estimate at [standard API rates](https://developers.openai.com/api/docs/pricing/). The numbers in the screenshot are from a test.

![Hook stats with eleven button counts, 29,030 reviewer tokens and a sample API estimate of $0.1636.](docs/screenshots/clicks.png)

**Your plan may cover this at no extra cost.** The dollar figure estimates what the reported usage would cost through the API. Cached input is already included in the input total. If the plugin can only price some requests, it tells you how many. [The math](INSPECTION.md#token-accounting)

## What it remembers

Clicking **Side chat** once is a pretty small sample size.

- Successfully putting a finding into a draft or sharing it counts as a hint. It takes two different findings to establish a preference. Clicking the same one six times still counts once.
- **Not useful** carries twice the weight in the other direction. A clear request like “Always flag rollout gaps” can also set a priority.
- The plugin keeps at most five priorities across your local profile. The preference file holds scores, ages and counts. It contains no names, quotes, code or chat history. Saved evidence lives separately and expires after seven days.
- Preferences fade every ten days and expire after 30 without reinforcement. After 12 suggestions shown to you, the next quiet model review with enough time can check for stale or conflicting guesses. The cleanup prompt gets category scores, ages and counts, plus Codex’s usual environment context. Empty memory skips the extra request.

Send `did-you-though memory` to see what it’s picked up. Send `did-you-though memory off` to clear it and stop learning. [Scoring and cleanup](INSPECTION.md#preference-memory)

## Install

You’ll need a recent Codex CLI. Already have a copy? [Upgrade it](MIGRATING.md) so you don’t end up with two plugins pointing out the same thing. One seems plenty.

### macOS and Linux

Download the [latest release](https://github.com/Akrabut/did-you-though/releases/latest), extract it somewhere permanent and open the directory containing this README.

| Machine | Archive name contains |
| --- | --- |
| Apple silicon | `macos-arm64` |
| Linux ARM64 with glibc | `linux-arm64` |
| Linux x86-64 with glibc | `linux-x86_64` |

The Mac executable is ad hoc signed. Apple hasn’t notarized it.

If you’d rather build from source, use Rust 1.91 or newer.

```sh
git clone https://github.com/Akrabut/did-you-though.git
cd did-you-though
./build.sh
```

From the extracted or built directory, register the plugin.

```sh
codex plugin marketplace add "$PWD"
codex plugin add did-you-though@did-you-though-local
```

Start a fresh chat. Review the [four commands](plugin/hooks/hooks.json) in `/hooks` in the CLI or **Settings → Hooks** on desktop. Trust the ones you’re comfortable running. The full set handles tracking, local checks, background review and the final check.

Send `did-you-though status` as its own message. A fresh install should say **Local checks only**. If you already use Full Width on macOS, you can [add the card](desktop/README.md#install-or-remove).

### Windows x64 (experimental)

**This build hasn’t been tested on a live Windows machine.** The executable ran under Wine and the [installer checks](EVALUATION.md#windows) used PowerShell on Linux. The unsigned Windows build gives you text warnings. The interactive card requires macOS.

1. Download `did-you-though-v0.5.1-windows-x86_64.zip` from [Releases](https://github.com/Akrabut/did-you-though/releases/latest) and extract the whole archive somewhere permanent.
2. Open PowerShell there and run `.\install.ps1`. For a source checkout, install Rust 1.91 or newer and the Windows build tools, then run `.\install.ps1 -FromSource`.
3. Start a fresh session. Review the four hooks in `/hooks` or **Settings → Hooks**, then send `did-you-though status`.

If you use Codex inside WSL, follow the Linux instructions there.

### Turn on the independent reviewer

This is optional. **Model review sends selected chat text, tool inputs and results to your configured provider.** It uses your account. It can also add a wait at the end of a turn. Read [provider routing](INSPECTION.md#provider-routing) first if you use a gateway, profile or custom URL. The hook can’t see every flag you launched Codex with.

For a direct OpenAI account, run the command for your OS once in the package directory.

**macOS or Linux**

```sh
./plugin/did-you-though setup openai
```

**Windows PowerShell** — replace the example path with the absolute path to your `codex.exe`.

```powershell
.\plugin\did-you-though.exe setup openai 'C:\Tools\Codex\codex.exe'
```

Setup uses your Codex login and leaves existing settings alone. On macOS or Linux, you can also supply a trusted absolute CLI path as the final argument.

The reviewer uses the session’s model when available. It requests **High** effort for suggestions and confirmation, **Medium** for occasional memory cleanup. Your main chat keeps its own effort setting. Send `did-you-though status` to check the mode and request count. If a review fails, Codex carries on.

## Chat commands

Send one of these on its own. You can still reply `1` to Codex without accidentally teaching a plugin about yourself.

| Message | What happens |
| --- | --- |
| `did-you-though why` | Show the latest open finding. Model findings include the original excerpts. |
| `did-you-though share` | Ask Codex to recheck it. This starts a normal model turn. |
| `did-you-though known` | “Yes, I know.” Leave this topic alone in this chat. |
| `did-you-though dismiss` | Close it. Repeated dismissals slow down routine interruptions. |
| `did-you-though off` or `did-you-though on` | Mute or resume checks in this chat. |
| `did-you-though status` | Show this chat’s mode, effort, counts, tokens, estimated API cost and last result. |
| `did-you-though usage` | Show token and cost totals across the profile. |
| `did-you-though memory` | See the priorities the reviewer picked up. |
| `did-you-though memory clear` | Forget those priorities and their feedback counts. |
| `did-you-though memory off` or `did-you-though memory on` | Clear and stop learning, or start again from scratch. |

Closing the latest finding won’t make `share` pick an older one. Codex gets a finding meant for you only if you share it or send its draft. Quiet reminders can ask Codex to check something. They grant no permissions. The plugin can’t undo edits, block tools or rewrite an answer.

### Tell it what you care about

You can put a few lines in `$CODEX_HOME/did-you-though/focus.md`. For example,

> If I’m about to promise something to a customer, tell me which part we actually verified. I care whether the customer can use it, even when the deploy was green.

That file applies across the profile. Leave out private details. It must be a regular file you own, at most 8 KiB, with no group or public write access.

### How often will it speak?

A model warning needs exact quotes from at least two sources and a second pass that tries to disprove it. If Codex fixed the problem or already told you about it, the reviewer should let it go.

- Normally you get at most one model warning per turn. A separate urgent issue or local contradiction can bring the total to two. The usual two-minute cooldown rises to ten after repeated dismissals.
- Codex can get up to two quiet reminders per turn, at least four tool calls apart.
- To skip the wait at the end of a turn, add `"skip_final_review": true` to your [settings](INSPECTION.md#settings). Local checks and background review still run.

## Data and limitations

The reviewer uses a selection of visible messages from this thread, including earlier requirements across working directories. It skips hidden reasoning, developer messages and raw tool results that haven’t appeared in the transcript. Secret filtering can miss things. **Muting a chat doesn’t redact it.** If you resume review, earlier messages can still be included. Keep sensitive work in a separate chat that stays local-only.

State lives under `$CODEX_HOME/did-you-though/`. The usual home is `~/.codex` or `%USERPROFILE%\.codex` on Windows. The plugin stores usage totals, preferences, hashes and up to 16 findings with evidence per chat. It prunes expired findings on later activity. Muting survives cleanup.

Logs can be incomplete, tools change their output, and a second model can confidently agree with the first one. Silence means you didn’t get a warning. That’s the entire guarantee.

## Remove or update

```sh
codex plugin remove did-you-though@did-you-though-local
codex plugin marketplace remove did-you-though-local
```

Your settings and notes stay on disk. If you installed the [desktop card](desktop/README.md#install-or-remove), remove it separately. See [upgrading](MIGRATING.md) to keep your settings across versions.

## Development

```sh
./build.sh
python3 -B tests/engine_smoke.py
```

The build runs the Rust tests. The integration tests use real Codex engines, temporary profiles and scripted responses from a local server. Set `TEST_CLI` to choose the CLI. The [desktop tests](desktop/README.md#tests) use an offline browser.

[Verification results](EVALUATION.md) · [Design and settings](INSPECTION.md) · [Reviewer prompt](src/judge.md) · [MIT license](LICENSE) · [Dependency notices](THIRD_PARTY_NOTICES.txt)

Inspired by [Claude Code’s You should know](https://code.claude.com/docs/en/interactive-mode#you-should-know-suggestions) and [iliaal’s Codex port](https://github.com/iliaal/codex-you-should-know).
