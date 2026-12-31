# How Did You Though? decides to interrupt

A failed build while Codex is fixing the build is a fairly normal afternoon. A failed build followed by “ready to ship” is worth a word.

Most of the work here goes into telling those two situations apart. The [local checks](src/local.rs) compare a few specific claims against tool results. The optional [model reviewer](src/judge.md) can catch subtler mistakes, like measuring the speed of a [search index that handled zero searches](EVALUATION.md#live-handoff-check).

## What informed this design

[Claude Code’s You should know](https://code.claude.com/docs/en/interactive-mode#you-should-know-suggestions) periodically looks for one consequential thing a person might have missed. It uses the current model, lets a person inspect or dismiss a note, and shares it with the main conversation only on request.

The original comparison used the signed macOS [Claude Code 2.1.358 distribution](https://github.com/anthropics/claude-code/releases/tag/v2.1.358), its built-in plugin inventory, the published documentation and the [extension API at that tag](https://github.com/anthropics/claude-code/blob/ff48a07d3757af172f872b73df0d97143f0330d9/mods/types/claude-code.d.ts#L3685-L3717). The built-in reviewer’s implementation is absent from [the published mods](https://github.com/anthropics/claude-code/tree/ff48a07d3757af172f872b73df0d97143f0330d9/mods). Its exact prompt and internal thresholds are unknown.

Three entries in the [changelog](https://github.com/anthropics/claude-code/blob/ff48a07d3757af172f872b73df0d97143f0330d9/CHANGELOG.md) stood out. Version 2.1.333 revisited how topics get suppressed across sessions. Version 2.1.340 cut back on dismissal questionnaires. Version 2.1.341 reduced the frequency of notes. Asking someone to explain why they’d like fewer interruptions does seem a bit rich.

| Decision | Did You Though? |
| --- | --- |
| Who gets a note? | If Codex can still check something itself, it can get a quiet reminder. If the answer could mislead you about a decision that still matters, you get the warning. |
| Haven’t I seen this already? | The plugin compares the topic, subject, category and wording within each chat. Fresh evidence of a different urgent consequence can justify another warning about the same thing. |
| What if I’ve heard enough? | `known` mutes a topic. Repeated dismissals slow things down. A chat stays muted after old notes expire. Commands use the full plugin name so a reply like `1` still goes to Codex. |
| Why believe it? | Ask `did-you-though why` for the excerpts and who said what. A model warning needs distinct sources and a second pass. A correction or a tradeoff you already accepted usually ends the matter. |

The [community Codex port](https://github.com/iliaal/codex-you-should-know/tree/dbbe3c3ec96b54630ef8d218fff761448509bb85) demonstrates quote validation, review cadence and candidate confirmation. We also consulted [a community Claude implementation](https://github.com/kenryu42/just-so-you-know). Did You Though? has its own Rust implementation, [review instructions](src/judge.md) and [delivery rules](src/policy.rs).

## Provider routing

**Using the same model doesn’t guarantee the same account or endpoint.** The [Codex hooks](https://learn.chatgpt.com/docs/hooks) give the plugin a model and a transcript path. It uses that model or the matching turn’s model. Session metadata supplies the provider ID. Neither tells the plugin about every URL override in the original process.

The local plugin opens a separate [Codex app-server](https://learn.chatgpt.com/docs/app-server) with the same Codex home. It requires a configured destination, verifies the provider ID and base URL in the reviewer configuration, then checks the model, provider, ephemeral thread and read-only sandbox returned by the server. A mismatch suppresses review. An unavailable CLI, unsupported provider or missing log also leaves only the local checks.

**The destination you select governs review traffic across this Codex home.** One-off CLI flags and project-specific account, gateway, region or profile settings may differ from the reviewer’s. The hook cannot prove that both processes share an account or endpoint. Use a dedicated Codex home or local checks if these vary within a profile. Never enable direct OpenAI review for projects whose policy requires a gateway.

Standard `setup openai` selects the normal OpenAI configuration. It looks for the bundled CLI in fixed application locations, then common system installation paths. Pass the absolute path of a trusted CLI as the last argument if needed. Hook execution ignores repository PATH entries. A package manager shim may need a system Node install or an adjacent Node executable.

A custom gateway must already work with the CLI’s home configuration. Configure `review_provider` to the exact provider ID and `review_base_url` to the exact base URL. The reviewer does not copy arbitrary API key environment variables or project configuration. Additional authentication schemes may not work.

```json
{
  "review_provider": "my-gateway",
  "review_base_url": "https://gateway.example.org/v1",
  "codex": "/usr/local/bin/codex"
}
```

## Settings

There’s no reason for your laptop to announce that the reviewer has finished thinking. The reviewer runs in a separate temporary process with hooks, completion callbacks, terminal alerts, desktop notifications and saved history disabled. It checks those settings before every review and skips the review if it can’t confirm them. A finding goes back through the original chat’s hook. Your normal Codex notifications stay on their usual settings. Sending `did-you-though share` starts an ordinary turn in that chat.

Settings live in `$CODEX_HOME/did-you-though/config.json`. Without `CODEX_HOME` the default directory is `~/.codex/did-you-though/`. `setup openai` creates the file without replacing existing settings. If you have an existing config, merge the intended settings by hand. Use private permissions and keep credentials out of this file.

```json
{
  "review_provider": "openai",
  "local_only": false,
  "skip_final_review": false,
  "skip_background_review": false
}
```

- `local_only` disables both model hooks. The presence of `DID_YOU_THOUGH_LOCAL_ONLY` or its [pre-rename equivalent](MIGRATING.md) in the host environment has the same effect. Remove both variables to restore normal operation. Missing, invalid or untrusted settings default to local checks.
- `skip_final_review` keeps automatic local checks and quiet background review. The completed answer can contain a new unsupported claim, so this setting trades coverage for speed.
- `skip_background_review` disables the in-progress review and its quiet reminders. Final model checks can still run.
- `codex` can specify an absolute, trusted executable. `review_base_url` pins an explicit endpoint. Do not put secrets in URLs.
- `./plugin/did-you-though status THREAD_ID` prints thread counters, the last selected model, reported token usage and the last outcome. With no argument, it uses `CODEX_THREAD_ID` if available.

To disable model review during a task, set `local_only` or submit `did-you-though off`. Changes are checked before each inference request and again before delivery. A request already sent cannot be recalled. These settings pause checks. Resuming later can include material from muted turns in the same chat.

## What the reviewer sees

For shell commands inside `exec` without an explicit parent ID, the plugin uses the matching command completion in the same thread and turn to identify a single open `exec` call. The reviewer can see only the recorded, visible result of that call. It skips this background check if the parent is ambiguous or the visible result is missing.

The [reader](src/evidence.rs) checks that the transcript belongs to the current local session and turn. It prioritizes the initial goal, recent directions and earlier constraints. It selects roughly 100 KB of visible text from the user, assistant and tools, plus focus preferences, previous notes and instructions. It reads older records for user goals and boundaries, and retains more detail from the most recent 8 MiB of the log. If a nested tool is represented by its parent shell command, the reader uses that recorded result. It never substitutes the raw unflushed tool response.

Long records can get clipped or skipped. The filter catches common credential formats and can miss private content. An exact quote tells you where the text came from. The tool, the reviewer or both can still be wrong.

A human-facing proposal needs two or three distinct, verified excerpts from at least two different records. Two lines in one tool result count as a single witness. The same reviewer attempts to disprove its first assessment. It can confirm the wording, lower urgency, drop the optional task context or withdraw the finding. A replacement finding is rejected. Both passes can make the same error. A model-facing hint should point at something Codex can still check.

Local contradiction checks use narrow English patterns and specific result formats. They do not need model calls. The checker remembers the latest failure per recognized test runner and up to 32 unmerged PRs by number. It discards ambiguous PR evidence when a command changes directories, supplies a different repository or leaves the affected PR unclear. A later run of the same runner replaces its observation even when it covers only a subset. An explicit Jest or Vitest package-script header identifies the runner. If a script hides the runner, older JavaScript results may be superseded conservatively. A caveat without a clear subject can suppress a local warning for that category. Use model review for evidence that needs finer interpretation.

The plugin asks for a read-only, ephemeral thread with approvals disabled. It turns off plugins, hooks, configured MCP servers, shell, apps, web search and delegation, checks the effective configuration and rejects unexpected tool events or requests. A host may still advertise some built-in operations. Only run trusted Codex binaries. Hook text marked as untrusted still depends on how the receiving model interprets it.

## Timing and cache behavior

The plugin checks occasionally while Codex works and can take one more look at the final answer. If waiting for that last check drives you up the wall, set `skip_final_review` to `true`.

After a first change, a high-impact event or six tools, the background reviewer becomes eligible. Further ordinary reviews generally need another six operations and 45 seconds, or three operations and two minutes. Important events can trigger earlier. Repeated negative feedback slows routine reviews. A completed turn, revised request, replacement result for a recent operation or a new edit can invalidate a pending finding.

Tool-backed answers and consequential decisions can receive a final check at `Stop`. The model deadlines are 62 seconds in the background and 30 seconds at completion. The outer hooks allow 75 and 40 seconds respectively. Standard human warnings have a two-minute cooldown. A distinct urgent event or a local contradiction can still surface. The reviewer never schedules a recurring job.

Claude’s published `model.fork` contract supports reusing the session request prefix. Codex hooks do not expose that exact prefix. [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching) depends on matching prefixes. Did You Though? follows the session model and requests High effort for both assessment and confirmation. A challenge continues the same short-lived reviewer thread. Preference maintenance requests Medium in a separate thread. These settings are independent of the main chat’s effort. Reported cache hits apply to the reviewer. No main-chat cache savings are assumed.

## New chat context

“This seems wrong” is a fairly mysterious opening line in an empty chat. The reviewer gets a chance to explain what you were doing while it still has the evidence in front of it.

For a human finding the reviewer can supply one task sentence of up to 180 characters in the same assessment. It cites a user block and a short phrase shared by that block and the sentence. Rust checks the match, rejects unsafe formatting and common secrets, and validates the source again before delivery. The anchor establishes a connection to the request but cannot prove the whole paraphrase. The confirmation pass can drop an uncertain sentence without discarding a valid finding.

The short sentence travels with that finding in the native warning and temporary thread record. The desktop menu shows it before a fresh chat opens. It stays out of preference memory, private reminders, the quoted finding copied to the clipboard and subsequent reviewer history summaries. The renderer never requests an introduction from a different conversation. No model runs on click.

For a fork, the card uses a native control in the current thread’s title menu. It compares conversation and history identifiers in memory, waits for an empty destination editor and pastes only the finding. It does not request a new Git worktree, send a turn, or export the transcript through the launcher. Codex itself manages the fork and its history. An app update or an unavailable control can prevent insertion.

## Preference memory

Copying a warning might mean you found it useful. It might also mean you’re about to send someone a screenshot of how wrong it was. A copy earns zero points.

The local profile is shared across chats, including projects. `memory.json` stores up to five of seven general categories (scope, verification, release, architecture, decisions, assumptions and side effects), a score and age for each, and bounded counters for maintenance. No raw task text enters that file. Temporary evidence remains subject to the separate seven-day thread policy. `focus.md` is an independent file you control.

A **Not useful** rating subtracts two points. Preparing a complete draft or explicitly sharing a note adds one. A later negative rating replaces the handoff on the same note. The helper looks for a digest match among recent local notes, checking up to 128 thread files. Opening the panel, copying, ordinary dismissal, incomplete drafts and mere silence carry no preference signal. A short, unambiguous standing request like “Always flag rollout gaps” can add two points. The parser skips long or quoted input and requests spanning several categories.

Scores stay within −4 to +4. One point of strength fades every ten days. A priority needs two points of strength to reach the reviewer. Entries disappear after 30 days without reinforcement at the latest. Cleanup happens on activity. The main reviewer receives general category labels and directions only. Preferences can break ties and never authorize a tool or override stronger evidence.

After 12 delivered human findings, a quiet model review with enough time left can reserve one memory check for the profile. This uses the active model in a fresh temporary thread with the same destination checks and tool restrictions. The additional prompt contains general categories, age, score and signal counts. Codex can supply its usual environment context. No chat excerpts or focus file are included in the maintenance prompt. The check runs within the normal hook deadline and gets at most 12 seconds. When memory is empty it skips the model entirely. Disabled memory and local-only operation do not run model checks.

The model may propose softening or forgetting a priority. Rust rejects arbitrary text, unknown categories, duplicate changes and attempts to strengthen a preference. It applies changes only to stale or conflicted inferences, protects direct signals in the current window, and discards results if consent, session or memory changed while the request was running. Failures leave the scores intact and back off for an hour. `did-you-though memory clear` clears the profile and its maintenance counters. `did-you-though memory off` also disables future learning. The independent button counts remain.

## Token accounting

**An API estimate isn’t a bill.** Your plan may already cover the review. Silent checks can still use tokens, so the plugin counts those too.

`did-you-though status` reports this chat. `did-you-though usage` and Hook stats report the profile. The latter includes quiet assessments, challenges, memory checks and reviews that never surface a warning. Local rules and button feedback add no model tokens. The profile file `usage.json` contains numeric aggregates only. It is independent of the seven-day note cleanup.

The reviewer reads each completed turn’s last usage report. Total tokens are input plus output. Cached input is a subset of input, and reasoning tokens are already part of output. A missing report leaves the request unpriced. The dollar calculation for each request is

```text
((input − cached) × input rate + cached × cached rate + output × output rate) / 1,000,000
```

Rates are standard USD per million tokens, checked on 31 December 2026. See [OpenAI pricing](https://developers.openai.com/api/docs/pricing/), the [Astra](https://developers.openai.com/api/docs/models/gpt-6-astra), [Sol](https://developers.openai.com/api/docs/models/gpt-6-sol) and [GPT-5.4](https://developers.openai.com/api/docs/models/gpt-5.4) model pages and the [exact table](src/usage.rs). Where applicable, a request above 272,000 input tokens uses the long-context rate. The estimate excludes separate cache writes, speed tiers, discounts and taxes. Plans may include usage at no extra cost.

For unknown models or custom providers the tool still reports tokens and labels the price unavailable or partial. Imported data has a [separate caveat](MIGRATING.md). Future pricing changes require updating the table. The plugin makes no network request to look up prices.
