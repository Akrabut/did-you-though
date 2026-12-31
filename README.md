# Did You Though?

**Codex says “All tests passed.” The test runner begs to differ.**

![An expanded finding shows the failing unittest result, a suggested rerun and four actions.](docs/screenshots/expanded.png)

A second pair of eyes for Codex, inspired by [Claude Code’s You should know](https://code.claude.com/docs/en/interactive-mode#you-should-know-suggestions). The plugin checks what Codex says against what happened in the chat. A finding appears in the conversation where it happened. The reviewer has its own completion notifications turned off.

[Download a build](https://github.com/Akrabut/did-you-though/releases/latest) · [Install](#install) · [Upgrade from 0.3](MIGRATING.md) · [Desktop card](desktop/README.md) · [How it works](INSPECTION.md)

## What it catches

**Local checks** run by default. They can flag a failed test described as a pass, a PR called merged while it’s still open, or a successful edit after you asked for a read-only review. They run in Rust without a model request.

**Optional model review** looks for things that could change your decision. Say Codex verified a rollout with a staff account. While it’s working, a private reminder can prompt it to check customer access. If it already explains the gap, the reviewer should stay quiet. If it says customers are live despite evidence to the contrary, you can see why that matters.

![A light theme finding explains that revision 817 is live but the flag is off for customers.](docs/screenshots/release-640.png)

## In the chat

The CLI and standard desktop app show a text warning. The **optional macOS card** pictured here requires [Codex Full Width](desktop/README.md) and a separate install. It starts with just the summary.

![Collapsed warning showing one failed test, with expand, copy and close controls.](docs/screenshots/collapsed.png)

Expand the card for up to three supporting points. **Chat in this session**, **New chat** and **Side chat** put an editable quote in the chosen composer. You decide whether to send it. **Not useful** closes that finding and adds one local count. The × dismisses without rating it.

<details>
<summary>See button counts in Hook stats</summary>

![Sample Hook stats with two expansions, one Not useful click and one stats view.](docs/screenshots/clicks.png)

The nine totals are local to your Codex app profile. They contain no chat text, timestamps or thread IDs. The rating does not train a model or change future reviews. These screenshots use test conversations and sample counts.

</details>

## Install

Use a recent Codex CLI on macOS or Linux. If you installed the previous release, [migrate it first](MIGRATING.md) to avoid running both plugins.

**With a prebuilt package**, download the matching archive from [Releases](https://github.com/Akrabut/did-you-though/releases/latest), extract it and open the directory that contains this README. Choose `macos-arm64` for Apple silicon or `linux-arm64` or `linux-x86_64` for Linux with glibc. The Apple silicon executable is ad hoc signed and has no Apple notarization.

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

### Turn on the independent reviewer

**Model review is opt-in.** It uses the active model when available and sends selected visible conversation text, including tool inputs and results, to a separate Codex request. It uses your account and can add several seconds at the end of a turn. Enable it only for conversations you can send to the selected destination.

For a standard direct OpenAI setup, run this once in the package directory.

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
| `did-you-though status` | Show mode, counts and the latest review outcome. |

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

Local state under `$CODEX_HOME/did-you-though/` includes counters, hashes, and up to 16 notes with evidence per thread. Expired notes are pruned on later activity after seven days. A mute survives expiry. Incomplete logs, changed tool formats, timeouts and incorrect model judgments can cause misses or false alerts. Silence is no guarantee of correctness.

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
