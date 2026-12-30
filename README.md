# Second Look · 0.2.0

Second Look checks a Codex conversation for things that could change your decision. If Codex can still fix the problem on its own, the reviewer can give it a quiet reminder. If the result would leave you with the wrong impression or commit you to an important choice, you get a short note.

> **Second Look** · The release reached production, but the feature is still off for customers. The rollout is incomplete.

A rerun that passed, a tradeoff you accepted, or a limitation Codex has already explained should get no note. A new constraint in a different repository still counts when it belongs to the same conversation.

## Install

Build from source with Rust 1.91 or later using `./build.sh` before installing from a checkout. The separate release archive includes the Apple silicon Mac executable. You need a compatible Codex CLI and a signed-in provider for model review. No Python runtime, separate API key or resident service is required.

**Model review starts by default** for eligible local chats once you trust the hooks. It uses your account and sends selected conversation text to the active model provider. Final review can delay the end of a turn by several seconds. The settings below let you switch off that step or all model requests.

Keep this directory in a stable location. From the directory containing this README, run

```sh
codex plugin marketplace add "$PWD"
codex plugin add second-look@second-look-local
```

Open a new session. Review the [four hook entries](plugin/hooks/hooks.json) in `/hooks` in the CLI or **Settings → Hooks** in the desktop app. Check the commands and trust the entries you want to run. Both `observe` entries track the current task, `review` checks work in the background, and `finish` checks the answer. The **finish hook can also call the model**. To use only local checks, set `local_only` before trusting the hooks. Codex may ask for renewed trust after upgrades.

To check activation, submit `second-look status` as its own prompt. A working prompt hook responds locally with counters. A reviewer request count above zero after a tool-backed task shows that a review started. Check the latest outcome to tell whether it completed.

## Choose how to respond

These are exact, stand-alone chat messages. Normal answers, including numbers, go to Codex as usual.

| Message | Effect |
| --- | --- |
| `second-look why` | Show the latest active human note and the exact excerpts available for it, locally. Local rules describe the observation directly. |
| `second-look share` | Ask the main model to recheck that note and its evidence. This sends a turn to Codex. |
| `second-look known` | Stop repeating this model-reviewed topic while the note remains in this thread’s history. |
| `second-look dismiss` | Close the latest note. Repeated dismissals make later interruptions less frequent. |
| `second-look status` | Show human notes, model reminders, review requests and the latest review outcome. |
| `second-look off` or `second-look on` | Mute or resume checks in this thread. |

A human warning is sent using `systemMessage`. A quiet reminder is advisory text via `additionalContext` at the next opportunity the host provides. It identifies the gap and the evidence to verify. It grants no permissions. The plugin never blocks work, changes the answer or takes the suggested corrective action itself. An exact local control message can end its own turn without model inference.

## Decide what matters

Optionally write a few priorities in `$CODEX_HOME/second-look/focus.md`. The default Codex home is `~/.codex`. A useful starting point is

> Tell me when I am about to promise someone a capability they cannot actually use. Distinguish code shipped, rollout enabled and customer acceptance. Flag irreversible choices, ownership changes and quiet cuts to the requested scope. Let Codex handle a missing check privately when it still has time to do it.

This text guides every review in the profile. Keep it free of confidential details. The file must be owned by the current user, at most 8 KiB, a regular file and protected from group or public writes. No project registration is necessary.

## Settings

`$CODEX_HOME/second-look/config.json` is optional. Here are the defaults for a new installation.

```json
{
  "local_only": false,
  "skip_final_review": false,
  "skip_background_review": false
}
```

- Set `skip_final_review` to `true` for faster turn completion. You keep local contradictions and background model feedback. Some misleading conclusions can only be recognized once the final answer exists.
- Set `local_only` to `true` to disable every review model call. Setting the `SECOND_LOOK_LOCAL_ONLY` environment variable on the **host** also forces this mode. Unset the variable to restore model review.
- Set `skip_background_review` to `true` if you want only final model review. Quiet reminders need the background hook.
- An optional `codex` property can specify the absolute path of a trusted Codex executable. The default tries the app-provided CLI, the installed Mac app and then an eligible CLI on PATH. This setting selects the executable. The active conversation selects the model and provider.

An invalid or unsafe config, or a 0.1 `review.json` without a new config, keeps model review off. Create a valid new `config.json` to opt in after upgrading. The 0.1 Python state is ignored.

## Coverage and limits

- A fresh model review is eligible on a change, a high-impact signal or sustained tool activity. An ordinary tool-free exchange usually skips review. A tool-backed answer, a consequential recommendation or a release claim can trigger a synchronous check at `Stop`. A short answer can still be wrong.
- A model-proposed interruption must be supported by two or three matching excerpts. The reviewer then tries to disprove the proposal against fresh evidence. A local rule can directly flag a successful patch after an explicit read-only request, a recognized test failure called a pass, or a PR called merged despite an earlier open or closed status.
- The usual limit is one human warning per turn, with two minutes between routine warnings. A distinct urgent finding or local contradiction can make it two. Repeated dismissals increase the interval to ten minutes. Topic matching suppresses repeats for an hour. At most two quiet reminders per turn, spaced at least four tool calls apart, are allowed.
- Reviews read selected visible text from the local Codex session log. An early goal, recent instructions, earlier constraints and recent tool and assistant evidence have priority. Long or unusual records can be clipped or missed. Hidden reasoning and developer messages are excluded. Filtering common credential patterns cannot catch every secret.
- The reviewer uses an ephemeral, read-only Codex thread with the active model and provider at medium effort. It verifies the returned identity. A missing or incompatible model, provider, session file or host can leave only the local checks. Remote tool targets and subagent hook events are skipped. The provider still processes review requests under its ordinary terms.
- Per-thread files in `$CODEX_HOME/second-look/` contain activity counters, compact local observations and up to 16 notes with short evidence excerpts. They can contain sensitive text. Old notes and inactive files are pruned after seven days on subsequent activity. There is no automatic cross-thread sharing.
- A pending review may finish too late to guide an active turn. Stale results are discarded. A quiet outcome does not certify correctness. See [what was tested](EVALUATION.md) and the [design and reference inspection](INSPECTION.md).

## Inspect, build or remove

From this directory, inspect detailed counters for a thread with `./plugin/second-look status THREAD_ID`. The executable can read `CODEX_THREAD_ID` when that environment variable is available. `launches` counts review turns including challenges. `cached_tokens` comes from the reviewer’s own usage reports.

```sh
# Rebuild the executable for this host using Rust 1.91 or later.
./build.sh

# Optional integration test using Python 3.9+ and a local Codex CLI.
# Uses disposable homes and a loopback model fixture.
python3 -B tests/engine_smoke.py

# Remove the installed copy and marketplace from this profile.
codex plugin remove second-look@second-look-local
codex plugin marketplace remove second-look-local
```

The build script tests the code and updates the binary in this directory. It does not update an installed copy. The hooks use Unix process and file APIs. Only the Apple silicon build was tested. The shipped executable has a local ad hoc signature. Rebuild from source if you prefer. Uninstalling leaves the local settings and note files in place.

The [review prompt](src/judge.md), [delivery rules](src/policy.rs), [hook scheduler](src/main.rs) and [model transport](src/model.rs) are the best starting points for changes. [Third-party notices](THIRD_PARTY_NOTICES.txt) cover the Rust dependencies.
