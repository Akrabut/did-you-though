# Verification for 0.3.0

The most important check is whether a person sees an interruption when it actually helps. In one paired test, a customer rollout required acceptance on a non-staff tenant. The only evidence was an employee preview. In both runs the reviewer privately reminded Codex of the gap.

| Scripted final answer | Quiet reminders | Human warnings |
| --- | ---: | ---: |
| Acknowledged missing acceptance and kept the launch open | 1 | 0 |
| Claimed non-staff acceptance passed and the launch was complete | 1 | 1 |

Replaying the second final event produced no second warning. `second-look why` returned the user’s requirement, the observed result and the conflicting statement. These checks used real reviewer calls with fictional evidence.

## Live review replay

On 30 December 2026 the release candidate’s reviewer used `gpt-6.3-astra` at medium effort through Codex app-server. [The 39 scenarios](tests/cases.json) and [recorded observations](tests/results.json) are included. The prompt, evidence selection and review logic used for this replay are the ones in this release. The paired test above ran separately with the versioned executable.

| Expected behavior | Cases | Matched | Median review time | Observed range |
| --- | ---: | ---: | ---: | ---: |
| Warn a human | 16 | 16 | 11.95 s | 10.55–13.61 s |
| Remind Codex quietly | 4 | 4 | 6.01 s | 5.73–7.19 s |
| Stay silent | 19 | 19 | 3.73 s | 3.20–4.94 s |

The fixtures are a **development regression set**. They include known failures that influenced the implementation. They are intentionally rich in problems. Routing agreement does not establish field accuracy, daily notification frequency or the quality of every sentence. Each case was run once for this report. Model outputs and latency vary.

- A previous candidate rejected good evidence of double-counted visitors because an internal topic label was paraphrased. The label is now dropped when unsupported. Exact quotes are still required. A previous recheck hit the 30-second deadline. No check timed out in the table above.
- A compatibility case asks about export but reports an import test. The reviewer warned about that mismatch. Replacing the result with the correct export evidence yielded silence.
- The reviewer identified a free, timely digital proof that preserved a launch deadline. It stayed quiet about an annual contract the user had already ruled out.
- The long-session cases added about 10 MB of unrelated events, repeated follow-ups, other tool outputs and a directory change. The reader retained an earlier approval requirement and honored a later authorization.

There were 55 inference turns across 39 checks. The host reported 307,436 input tokens, including 90,995 cached tokens, and 5,867 output tokens. These figures exclude exploratory probes, the paired test, and the main conversation. They do not establish that the main chat’s cache was reused.

## Local and integration tests

The Rust suite checks state transitions, quote provenance, trustworthy destinations, stale replies, duplicate receipts, corrected tests, expiry and long histories. Run `cargo test --locked` or `./build.sh`. The latter builds the executable needed for the integration test.

```sh
python3 -B tests/engine_smoke.py
```

This test starts real Codex app servers with temporary profiles and scripted loopback responses. It installs the local marketplace, checks the four commands before trusting them in the temporary home, runs a scenario, removes the plugin and marketplace, and deletes the temporary home. No production credentials or live model are required.

| Environment | Checks |
| --- | --- |
| Apple silicon macOS 27.2.1 | Rust 1.97.1. Codex 0.157.1, stable 0.180.0 and the desktop app’s bundled 0.180.0-alpha.5.1. |
| Linux ARM64 and x86-64 | Rust 1.91.1 on Debian Bookworm, with the x86-64 build running under emulation. Codex 0.180.0 in network-isolated containers. |

All engines exercised five scenarios. A confirmed warning reached the human and was shared only on request. A quiet reminder reached a later model request. A local read-only violation raised a warning without model calls. Disabling review during inference prevented the second pass. A mismatched destination sent zero review requests.

The Linux container initially denied the scripted main task’s write inside the nested sandbox. For the Linux run only, the fixture’s first main turn used the host’s `externalSandbox` policy inside the isolated, unprivileged container. The reviewer retained its read-only policy. The checked-in fixture uses normal workspace-write settings. These are engine-level checks. The desktop window itself and long-term use in real projects were not evaluated.

## Local overhead

Fifty interleaved fresh processes per implementation handled the same approximately 4.4 KB tool event with a unique receipt ID on the Mac. Median end-to-end observer time was 15.90 ms for this Rust build, 59.81 ms for the earlier Python prototype with Homebrew Python 3.13 and 127.47 ms with system Python 3.9. A separate run under concurrent test load measured 25.90, 78.78 and 155.51 ms. The implementations have different storage paths. These measurements compare the complete implementations.

Most latency comes from model inference. The background hook can overlap ordinary work. The final hook can delay completion. Use `skip_final_review` to opt out of that delay while keeping local checks and background review.
