# Second Look for Codex

Second Look watches for the missing fact that could change your decision. It can give Codex a quiet chance to correct the work, or show you a short warning when a consequential problem remains.

> **Second Look** · Customers still can’t use the new export.
>
> - The release is healthy, but `export_v2` is off for customer accounts.
> - Check access with a customer account before announcing the rollout.

Each human warning has a one-line summary and up to three short supporting points. The [optional desktop card](desktop/README.md) starts collapsed. Expand it to read the details and prepare an editable draft in the current chat, a new chat, or a side chat. Standard Codex clients show the same information as text.

If Codex is already verifying customer access, the reviewer should stay quiet. If it starts closing the ticket after an employee-only test, it can get a private reminder. If the final answer still claims customer verification passed, you can see the conflicting evidence.

It also looks for a decision you reserved for yourself, a requirement that went missing, a comparison that double-counts people, or an option that would save a deadline.

## Install

Use a recent Codex CLI on macOS or Linux. The plugin uses a Rust executable. Python is only needed for the optional integration test.

**With a prebuilt package**, download the matching archive from [Releases](https://github.com/Akrabut/codex-second-look/releases/latest), extract it and open the directory that contains this README. The Apple silicon executable is ad hoc signed and has no Apple notarization. Building locally is an alternative.

**From source**, use Rust 1.91 or newer. The Git checkout needs this build step.

```sh
git clone https://github.com/Akrabut/codex-second-look.git
cd codex-second-look
./build.sh
```

**Register the local plugin** from the extracted or built directory. Keep that directory in a stable location.

```sh
codex plugin marketplace add "$PWD"
codex plugin add second-look@second-look-local
```

Start a new session. In `/hooks` in the CLI or **Settings → Hooks** in the desktop app, inspect the [four commands](plugin/hooks/hooks.json) and trust the ones you want. All four are needed for full functionality. Submit `second-look status` as its own chat message to verify that the prompt hook is active.

### Turn on the independent reviewer

**Local checks work by default.** They catch a successful patch after an explicit read-only instruction, a recognized test failure called a pass, and a claim that a specific PR merged when the latest recognized status showed it open or closed.

**Model review is opt-in.** It sends selected visible conversation text, including tool inputs and results, to a separate Codex request. It uses your account and can add several seconds at the end of a turn. Enable it only for conversations you can send to the selected destination.

For a standard direct OpenAI setup, run this once in the package directory.

```sh
./plugin/second-look setup openai
```

This selects the normal OpenAI service using your Codex login. You can supply a trusted absolute CLI path as a final argument. Setup never replaces an existing config. If you use a profile, gateway or one-off URL override, read [provider routing](INSPECTION.md#provider-routing) first. The hook cannot see all the original CLI flags.

The installed hooks read the configuration on subsequent events. `second-look status` reports the mode and latest outcome. After a tool-backed task, a nonzero request count shows that a model review started. A model failure leaves ordinary Codex work running.

## Talk to Second Look

Use these exact messages in the chat. Ordinary replies, including bare numbers, stay with Codex.

| Message | Effect |
| --- | --- |
| `second-look why` | Inspect the newest human note while it is open. Model findings include excerpts. Local checks describe the observation directly. |
| `second-look share` | Ask Codex to recheck the note and evidence. This starts a model turn. |
| `second-look known` | Mark the topic as understood. |
| `second-look dismiss` | Close the note without a survey. Repeated dismissals slow down ordinary interruptions. |
| `second-look off` or `second-look on` | Mute or resume checks for this conversation. |
| `second-look status` | Show mode, counts and the latest review outcome. |

Closing the newest note never selects an older one for sharing. The main Codex model only receives a human note if you explicitly share it or send a draft containing it. The independent reviewer may see earlier notes in the same conversation. A quiet reminder goes to Codex as untrusted context to check. It cannot authorize an action. Second Look never undoes edits, blocks tools or rewrites the answer.

### Make it useful to you

Optionally put a few priorities in `$CODEX_HOME/second-look/focus.md`. The usual home is `~/.codex`. For example,

> Flag anything that would change what I can promise a customer. Distinguish deployment, rollout and acceptance. Let Codex quietly handle missing checks while there’s still time to do them.

This text applies across the profile. Keep it free of private details. It must be a regular file you own, at most 8 KiB, with no group or public write access.

### How often will it speak?

- A routine turn gets at most one model-generated human warning. A distinct urgent issue or a local contradiction can bring the total to two. Ordinary warnings have a two-minute cooldown, extended to ten minutes after repeated dismissals.
- A human warning from the model needs two or three exact, distinct source excerpts and a second pass that tries to disprove it. The reviewer should suppress resolved problems, accepted tradeoffs and limitations already explained.
- Codex can receive up to two quiet reminders in a turn, at least four tool calls apart. The host chooses when to deliver them.
- Background checks run after meaningful changes, high-impact signals or sustained activity. A synchronous final review can catch a misleading conclusion. To avoid that wait, add `"skip_final_review": true` to your existing [settings](INSPECTION.md#settings).

## Data and limitations

The plugin uses a bounded selection from the local thread, including earlier requirements across working directories. It skips hidden reasoning, developer messages and raw unpublished hook payloads. Filtering common secrets is best effort. Turning review on again can include earlier messages from this chat, including text written while muted. Use a separate chat that stays local-only for material that must never enter a later review.

Local state under `$CODEX_HOME/second-look/` includes counters, hashes, and up to 16 notes with evidence per thread. Expired notes are pruned on later activity after seven days. A mute survives expiry. Incomplete logs, changed tool formats, timeouts and incorrect model judgments can cause misses or false alerts. Silence is no guarantee of correctness.

## Remove or update

```sh
codex plugin remove second-look@second-look-local
codex plugin marketplace remove second-look-local
```

Uninstalling leaves your local settings and notes in place. If you installed the optional desktop card, [remove it separately](desktop/README.md). To update, remove the installed copy, build or extract the new version, register it and review hook trust again. Version 0.3 and later require an explicit review destination.

## Development

```sh
cargo test --locked
./build.sh
python3 -B tests/engine_smoke.py
```

The integration test uses temporary homes, real Codex engines, and a loopback model fixture. Set `TEST_CLI` to the CLI path you want to check.

[Evidence and measurements](EVALUATION.md) · [Design and configuration](INSPECTION.md) · [Review instructions](src/judge.md) · [MIT license](LICENSE) · [Dependency notices](THIRD_PARTY_NOTICES.txt)

Independent project inspired by [Claude Code’s You should know](https://code.claude.com/docs/en/interactive-mode#you-should-know-suggestions) and [iliaal’s Codex port](https://github.com/iliaal/codex-you-should-know).
