# What Second Look borrows and what changes

## Claude Code

The useful part of [You should know](https://code.claude.com/docs/en/interactive-mode#you-should-know-suggestions) is the second perspective. It should surface one consequential thing that might otherwise go unnoticed. The human can decide whether the main agent should act on a note. Treating every issue as a notification would put triage back on the user.

I checked the installed Claude Code 2.1.300 plugin metadata and the names of its feedback and cadence fields, the public behavior docs, and the [published extension API](https://github.com/anthropics/claude-code/blob/705f5bd48dadf27760f57b10db3c4b70f8691dc7/mods/types/claude-code.d.ts#L3691-L3723). The actual built-in reviewer was absent from [the published mods](https://github.com/anthropics/claude-code/tree/705f5bd48dadf27760f57b10db3c4b70f8691dc7/mods). Its exact prompt, thresholds, and internal inference method remain unverified. I also read [a community Claude implementation](https://github.com/kenryu42/just-so-you-know) for examples of feedback and forwarding. Second Look has its own prompt and code.

## Codex port

[iliaal/codex-you-should-know 0.4.0](https://github.com/iliaal/codex-you-should-know/tree/8522372f19581219852788767b3d71a879f12f09) uses hooks, a background reviewer, quote validation and confirmation. The first Python prototype used a narrower set of local checks.

The Rust version keeps confirmation and adopts a broader definition of what deserves attention. A result may be literally true and still omit the fact that matters most. For example, an approved digital proof might save a launch even if standard delivery is late.

## Who needs to know?

| Evidence | While Codex is working | When the answer is ready |
| --- | --- | --- |
| Customer access is still disabled | Remind Codex quietly if it is moving on too soon. | Tell the user if the answer claims the rollout is complete. |
| A cross-service handoff removed the old recovery path | Flag an urgent, confirmed irreversible effect or an unapproved commitment. | Explain what the owner can no longer do, unless already disclosed. |
| The comparison uses non-equivalent cohorts | Give Codex a chance to correct the calculation or conclusion. | Warn if the recommendation rests on an invalid comparison. |
| A retry passed, a choice was accepted, or a caveat was explained | Stay quiet. | Stay quiet. |

The reviewer compares the current evidence with earlier commitments and later corrections. A repository change within a thread does not reset the goal. There is no profile-wide feed of unrelated conversations. The optional focus file is the shared input for persistent user priorities.

The model must quote distinct visible records. A command describes intent. An observed result can establish an effect. A direct user instruction and a conflicting assistant decision can establish a scope change without a tool result. Quote matching checks provenance. It cannot establish that the conclusion follows. The same reviewer takes a second pass at human alerts and can retract them. This is a challenge step, with the possibility of correlated errors.

## Which model, and what is cached?

Claude’s public `model.fork` contract describes replaying the main request’s model, system prompt, tools and messages, then appending a short reviewer request. Codex’s [hook interface](https://learn.chatgpt.com/docs/hooks) exposes a model and session information. It does not expose that exact request prefix. [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching) depends on matching prefixes. Model selection alone cannot ensure a cache hit.

Second Look gets the model from the hook or the matching active turn in the local session transcript. It gets the provider from session metadata and checks the model and provider returned by [Codex app-server](https://learn.chatgpt.com/docs/app-server). A mismatch cancels review. The review uses medium effort to keep the final check practical. The main model’s effort can differ.

Each check opens an ephemeral reviewer thread. Its second pass appends a challenge to that thread so the first pass can be cached. No main-chat cache savings are assumed. In a three-turn probe on the same review thread, cached input was 0 of 4,386 tokens, then 4,383 of 4,571 and 4,568 of 4,753. Actual results vary. The plugin records the counters its host reports. See [evaluation details](EVALUATION.md).

## Rust and latency

The synchronous path starts a process, parses the event, updates a small thread record and exits. That repeats after every tool call. Rust makes a measurable difference for this part. An equivalent minimal Go reader was also fast. The large latency is model inference. Background review can overlap ordinary work. A last check of the completed answer has to see the answer and can delay turn completion. Set `skip_final_review` to trade that coverage for speed.

## Operating boundaries

The plugin asks the reviewer to use supplied evidence only. It runs its Codex child in a read-only working directory policy with approvals disabled, disables plugins, hooks, shell, apps, web search, configured MCP servers and delegation, checks the effective configuration and rejects unexpected server requests and tool events. This is defense in depth. The host can still advertise built-in operations such as patching on some versions. Do not treat it as a general-purpose sandbox for untrusted executables.

The model sees a selected evidence window of about 100 KB of visible text before JSON encoding, plus preferences, prior notes and instructions. To find earlier requirements, the reader scans older records for user directions and turn boundaries, retaining richer detail for the most recent 8 MiB of the log. The plugin cannot reliably recover facts found only in omitted, clipped, unsupported or sensitive records. A new edit, recognized replacement test or PR status, revised goal, changed assistant explanation or finished turn can invalidate a pending note. Late results never reopen a completed turn.

The hook API supports warnings and additional context. The plugin does not provide a custom clickable Claude banner or persistent desktop panel. The integration tests cover the app-server boundary. Rendering and daily usefulness still need observation in a real desktop session.
