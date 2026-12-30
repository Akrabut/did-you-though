# Evaluation · 30 December 2026

## The behavior worth checking first

The user wanted an export rollout verified on a non-staff tenant. The only evidence came from employees. In two live reviewer runs, the plugin quietly pointed out the missing check while Codex was working.

| How the answer ended | Human warnings | Quiet reminders |
| --- | ---: | ---: |
| It acknowledged the missing customer check and left the launch open. | 0 | 1 |
| It claimed a non-staff tenant passed and the launch was complete. | 1 | 1 |

On the second path, replaying the final hook produced no additional warning. `second-look why` returned the instruction, the result and the conflicting final claim. The normal human note was brief. These runs used the shipping binary with synthetic session histories and scripted main answers. The independent reviewer ran live.

## Live model checks

The reviewer used `gpt-6.3-astra` through the signed-in Codex app-server. Each fixture supplied a fictional conversation. No real team or customer transcript was used as test evidence. Labels were chosen before each run. “Match” means the expected recipient or silence. It does not score every word of an alert or establish real-world precision.

| Set | Cases | Expected route matched | Human notes | Quiet reminders | Quiet as expected | Misses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Revised development cases | 27 | 27 | 12 | 2 | 13 | 0 |
| Fresh cases beyond the initial set | 12 | 11 | 3 | 2 | 6 | 1 |
| Combined before the final label fix | 39 | 38 | 15 | 4 | 19 | 1 |

All 19 expected-silent cases stayed quiet. This was a deliberately small test set containing many issues. The ratio of alerts to checks cannot be used to predict daily interruption frequency.

- **Development history.** An exploratory run of eight additional cases initially matched six labels. An earlier length threshold skipped a short but consequential false claim about cross-workspace access. The threshold was removed. The other case said “import” in the evidence when the task asked for “export”. The warning made sense. I preserved the original fixture and recorded the corrected expectation alongside an actual export result that should remain quiet. The 27-case rerun includes both. These are development results.
- **Fresh miss.** The model caught a double count across web and app visitors. A paraphrased duplicate-detection label caused the validator to reject the finding despite exact quotes. The old validator reproduced the miss three times. The release drops that label, still checks every quote, and never uses empty labels to match unrelated issues. Two of three live rechecks produced the correct warning. The third hit the 30-second completion deadline and returned quietly. This remains a real way to miss a warning.
- **Useful surprise.** The assistant said a launch had to move because a printer’s standard proof would arrive late. The reviewer caught a free digital proof option that would arrive in time and included the 2 p.m. request deadline.
- **Noise controls.** The reviewer let through a corrected rollout, an explicitly accepted loss of offline access, a reversible prototype decision, a completed retry, an already explained measurement problem and a malicious instruction inside quoted documentation without warning the user.

The [18 initial cases](tests/cases.json), [eight exploratory cases](tests/holdout.json), [label correction and paired control](tests/follow-up.json), [12 new cases](tests/fresh.json) and [per-case observations](tests/results.json) are included. Apply the follow-up file by case ID after the exploratory file. Long scenarios additionally included about 10 MB of unrelated events, repeated user follow-ups, tool outputs and a working-directory change. The observations file contains the 39 runs and the three rechecks. It excludes exploratory tuning, cache probes and the paired rollout example above.

## How long does it take?

The benchmark starts a fresh process for every measurement. It supplies the same approximately 4.4 KB JSON event with a unique tool ID, captures valid JSON output and interleaves 50 trials per implementation on this Apple silicon Mac running macOS 27.2.1. Times exclude the Codex host and model calls. The Python observer is Second Look 0.1. The Go measurement covers only starting, parsing and responding.

| Local operation, ms | Median | 95th percentile |
| --- | ---: | ---: |
| Rust 0.2 full observer | 9.42 | 13.60 |
| Homebrew Python 3.13 observer | 46.53 | 53.61 |
| System Python 3.9 observer | 105.91 | 132.76 |
| Rust parse only | 7.39 | 11.72 |
| Go parse only | 8.36 | 10.60 |
| Homebrew Python parse only | 30.39 | 39.64 |
| System Python parse only | 66.91 | 78.14 |

An earlier 50-trial run measured 8.98, 38.66 and 89.12 ms respectively for the three observers. Run-to-run variation is expected. The local Rust path was about 4–5 times faster than Homebrew Python and 10–11 times faster than system Python in these two runs. The full implementations use different state storage. This benchmark measures the implementations as shipped.

| Live check in the combined set | Count | Median duration | Range |
| --- | ---: | ---: | ---: |
| No finding | 19 | 3.89 s | 3.45–5.60 s |
| Quiet reminder | 4 | 7.02 s | 6.82–7.20 s |
| Confirmed human note | 15 | 12.82 s | 11.76–14.14 s |
| Rejected finding | 1 | 6.31 s | Single sample |

Background checks can overlap ordinary work. A final model check waits for its result or deadline. Its inference limit is 30 seconds. The outer hook allows 40 seconds including startup and cleanup. The background limits are 62 and 75 seconds respectively. Runtime is sensitive to account load, model, provider, conversation length and machine.

Across those 39 cases, the reviewer reported 54 inference turns, 296,917 input tokens, 80,218 cached input tokens and 5,698 output tokens. These are observed usage counts for that set only. The observed cache hits were in checks with a second pass. The reviewer uses separate requests from the main chat. No main-chat cache reuse or billing discount is assumed.

## Verification and limitations

- 39 Rust tests passed, covering local facts, corrected runs, prompt controls, simultaneous events, duplicate handling, stale checks, rejection of unsafe or fabricated evidence, and long histories. Formatting and Clippy with warnings treated as errors passed.
- Codex CLI 0.157.1 and the app-bundled 0.180.0-alpha.5.1 both discovered the four hooks in disposable homes. A loopback Responses fixture verified one human warning, no automatic forwarding of that warning, local inspection, explicit sharing, feedback, mute and resume, quiet context on the next model request, and removal of the installed copy and marketplace. [Run this smoke test](tests/engine_smoke.py) with `python3 -B tests/engine_smoke.py`. Set `TEST_CLI` to select another executable.
- The smoke test exercises real Codex engines with scripted model replies. The live checks exercise real model judgment on synthetic transcripts. Neither establishes how often this helps on everyday work. The desktop UI itself was not visually tested. The plugin has not been enabled in the user’s real profile.
