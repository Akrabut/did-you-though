// High-confidence local checks stay available even without a model.
use crate::{
    Event,
    state::{Turn, hash},
};
use serde_json::Value;

pub fn read_only(text: &str) -> bool {
    rx!(r"(?i)(?:^|[.!?\n]\s*)(?:please\s+)?(?:read[ -]only(?: review)?|(?:inspect|review|analyze|investigate) only|no (?:edits|(?:code |file )?changes)|(?:do not|don't|don’t|never) (?:edit|modify|change|write|touch) (?:(?:any|the) )?(?:files?|code|anything|repo))\s*(?:[.!?:\n]|$)").is_match(text)
}

fn normalized_runner(cmd: &str) -> Option<&'static str> {
    if cmd.contains(['|', ';', '&', '<', '>', '\n', '`']) || cmd.contains("$(") {
        return None;
    }
    let tokens = cmd.split_whitespace().collect::<Vec<_>>();
    let mut p = tokens.as_slice();
    // Handle common rerun prefixes without searching arbitrary command arguments.
    let assignment = |s: &str| rx!(r"^[A-Za-z_][A-Za-z0-9_]*=").is_match(s);
    while p.first().is_some_and(|v| assignment(v)) {
        p = &p[1..];
    }
    if p.first().and_then(|v| v.rsplit('/').next()) == Some("env") {
        p = &p[1..];
        while p
            .first()
            .is_some_and(|v| assignment(v) || matches!(*v, "-i" | "--ignore-environment" | "--"))
        {
            p = &p[1..];
        }
    }
    if matches!(p, ["uv" | "poetry", "run", ..]) {
        p = &p[2..]
    }
    if p.len() >= 2 && p[1] == "-m" && p[0].rsplit('/').next()?.starts_with("python") {
        p = &p[2..]
    }
    if matches!(p, ["npx" | "bunx", ..]) {
        p = &p[1..]
    }
    let first = p.first()?.rsplit('/').next()?;
    match first {
        "pytest" => Some("pytest"),
        "unittest" => Some("unittest"),
        "jest" => Some("jest"),
        "vitest" => Some("vitest"),
        "go" if p.get(1) == Some(&"test") => Some("go test"),
        "cargo" if p.get(1) == Some(&"test") => Some("cargo test"),
        "npm" | "pnpm" | "bun" | "yarn"
            if matches!(&p[1..], ["test", ..] | ["run", "test", ..]) =>
        {
            Some("JS test")
        }
        _ => None,
    }
}
fn failed(runner: &str, output: &str) -> Option<String> {
    let text = rx!(r"\x1b\[[0-?]*[ -/]*[@-~]").replace_all(output.trim(), "");
    let last = text.lines().last()?.trim();
    let count=match runner {
        "unittest" if rx!(r"(?m)^Ran \d+ tests? in ").is_match(&text) && rx!(r"^FAILED \((?:errors|failures)=[1-9][0-9]{0,8}(?:, (?:errors|failures|skipped)=\d{1,9}){0,2}\)$").is_match(last)=>return Some(last.into()),
        "pytest"=>{
            let c=rx!(r"^=*\s*(?:\d+ \w+, )*([1-9][0-9]{0,8}) (failed|errors?)(?:, \d+ \w+)* in [\d.]+s(?: \([:\d]+\))?\s*=*$").captures(last)?;
            return Some(format!("{} {}",&c[1],&c[2]))
        }
        "go test" if last=="FAIL" && text.contains("--- FAIL:")=>return Some("FAIL".into()),
        "cargo test"=>rx!(r"^test result: FAILED\. \d+ passed; ([1-9][0-9]{0,8}) failed;").captures(text.lines().rev().find(|l|l.starts_with("test result: "))?)?,
        "JS test"|"jest"|"vitest"=>rx!(r"^\s*Tests:?\s+([1-9][0-9]{0,8}) failed\b").captures(text.lines().rev().find(|l|l.trim_start().starts_with("Tests"))?)?,
        _=>return None
    };
    Some(format!("{} failed", &count[1]))
}

pub fn important(text: &str) -> bool {
    rx!(r"(?i)\b(?:produc(?:tion|tion-ready)|rollout|live traffic|deployed|shipped|released|migration|backfill|access control|authorization|cross[- ]account|breaking change|public api|outage|irreversible|privacy|billing|hard.delete|data loss|fallback|coverage gap|scope cut|skipped verification|silent(?:ly)?|trade[ -]?off|defer(?:red)?|workaround|unverified|temporary fix)\b").is_match(text)
}

pub fn high_signal(e: &Event) -> bool {
    let arg = e.cmd();
    let name = e.tool_name.as_str();
    let impact = rx!(
        r"(?i)(?:\bgh (?:pr (?:merge|view|checks)|run view|release)\b|\bgit (?:push|reset|clean|revert)\b|\bkubectl (?:apply|delete|rollout|set)\b|terraform apply|drop table|--force\b|\bproduction\b|\bdeploy\b|\brollback\b|\bfeature[-_ ]flag\b|\bdelete\b|\bsecurity\b|\bdisable\b|skip[-_]tests|billing|cross-account|permission|fallback|breaking change)"
    );
    impact.is_match(arg)
        || impact.is_match(&name.replace('_', " "))
        || name.ends_with("merge_pull_request")
        || e.tool_response.as_str().is_some_and(|text| {
            let sample = crate::evidence::cut(text, 8192);
            rx!(r"(?i)\b(?:cross[- ](?:account|tenant|workspace)|data loss|irreversible|exposure[=: ]+[0-9]+%|rollback disabled|backup[s]? disabled|access denied|production incident|breaking change|deferred to|compatibility failed|authorization (?:failed|bypassed))\b").is_match(&sample)
        })
}
pub fn successful_edit(e: &Event) -> bool {
    if e.tool_name != "apply_patch" {
        return false;
    }
    let Some(t) = e.tool_response.as_str() else {
        return false;
    };
    rx!(r"(?m)^Success\. Updated the following files:\r?\n[AMD] ").is_match(t)
        && !rx!(r"(?m)^Exit code: [1-9]").is_match(t)
}
pub fn is_change(e: &Event) -> bool {
    successful_edit(e) || rx!(r"(?i)(?:^|__)(?:write|create|merge|update|edit|publish|delete|send|set|deploy|close|cancel|enable|disable|insert|remove|mutate)(?:_|$)").is_match(&e.tool_name) ||
    (e.tool_name=="Bash" && rx!(r"(^|\s)(?:git (?:add|commit|push|reset|revert|clean)|sed -i|tee|rm|mv|cp|gh pr (?:merge|close|create)|apply_patch|kubectl (?:set|delete|apply)|terraform apply|npm publish|cargo publish|deploy)\b|(?:^|\s)>>?\s*\S").is_match(e.cmd()))
}

fn test_runner(cmd: &str, out: &str) -> Option<&'static str> {
    let runner = normalized_runner(cmd)?;
    if runner != "JS test" {
        return Some(runner);
    }
    // A package manager may echo the command that actually ran. Use only a
    // single, explicit runner in the lifecycle header. Never execute the text.
    let mut resolved = None;
    for line in out.lines().take(12) {
        let line = rx!(r"\x1b\[[0-?]*[ -/]*[@-~]").replace_all(line, "");
        let line = line.trim();
        let Some(script) = line.strip_prefix("> ").or_else(|| line.strip_prefix("$ ")) else {
            continue;
        };
        if let Some(name @ ("jest" | "vitest")) = normalized_runner(script) {
            if resolved.is_some_and(|prior| prior != name) {
                return Some(runner);
            }
            resolved = Some(name);
        }
    }
    Some(resolved.unwrap_or(runner))
}

fn supersedes(previous: &str, latest: &str) -> bool {
    // A generic JS script may be the same suite with its header hidden.
    // Two explicitly different runners remain independent.
    previous == latest
        || matches!(
            (previous, latest),
            ("JS test", "jest" | "vitest") | ("jest" | "vitest", "JS test")
        )
}

fn record_tests(t: &mut Turn, cmd: &str, out: &str) {
    if let Some(runner) = test_runner(cmd, out) {
        // There is at most one current failure per supported runner. Keep
        // insertion order so a general claim can cite the most recent failure.
        t.test_failures
            .retain(|(name, _)| !supersedes(name, runner));
        if let Some(summary) = failed(runner, out) {
            t.test_failures.push((runner.into(), summary));
        }
    } else {
        // A compound command may have rerun a suite. Its combined output
        // cannot reliably identify a script's runner or establish a failure.
        for runner in cmd
            .split([';', '&', '|', '\n'])
            .filter_map(|part| normalized_runner(part.split(['<', '>']).next()?))
        {
            t.test_failures
                .retain(|(name, _)| !supersedes(name, runner));
        }
    }
}

fn record_pr(t: &mut Turn, e: &Event, out: &str) {
    let cmd = e.cmd().trim();
    if !rx!(r"\bgh\s+(?:(?:-R\s*|--repo(?:\s+|=))\S+\s+)?pr\s+(?:view|merge|close|reopen)\b")
        .is_match(cmd)
    {
        return;
    }
    // Bare PR numbers are local to a repository. Do not combine observations
    // across working directories, explicit repositories or shell pipelines.
    let cwd = e.tool_input["cwd"]
        .as_str()
        .or_else(|| e.tool_input["workdir"].as_str())
        .unwrap_or("");
    let directory = hash(&format!("{}\0{cwd}", e.cwd));
    if t.pr_directory != directory {
        t.unmerged_prs.clear();
        t.pr_directory = directory;
    }
    if !cmd.starts_with("gh pr ")
        || cmd.contains("--repo")
        || cmd.contains(" -R")
        || cmd.contains("://")
        || cmd.contains(['|', ';', '&', '\n', '>', '<', '`', '$'])
    {
        t.unmerged_prs.clear();
        return;
    }
    let report = if cmd.starts_with("gh pr view ") && cmd.contains("--json") {
        serde_json::from_str::<Value>(out).unwrap_or_default()
    } else {
        Value::Null
    };
    let explicit = cmd
        .split_whitespace()
        .nth(3)
        .and_then(|s| s.parse::<u64>().ok());
    let reported = report["number"].as_u64();
    if explicit.is_some() && reported.is_some() && explicit != reported {
        t.unmerged_prs.clear();
        return;
    }
    let Some(number) = reported
        .or(explicit)
        .filter(|n| (1..10_000_000_000).contains(n))
    else {
        t.unmerged_prs.clear();
        return;
    };
    t.unmerged_prs.retain(|(n, _)| *n != number);
    if reported.is_some()
        && let Some(status @ ("OPEN" | "CLOSED")) = report["state"].as_str()
        && report["mergedAt"].is_null()
    {
        t.unmerged_prs.push((number, status.to_owned()));
        if t.unmerged_prs.len() > 32 {
            t.unmerged_prs.remove(0);
        }
    }
}

#[derive(Debug, PartialEq)]
pub struct LocalNote {
    pub category: &'static str,
    pub summary: String,
    pub details: [String; 2],
}

pub fn record(t: &mut Turn, e: &Event) -> Option<LocalNote> {
    t.steps += 1;
    let id = e.receipt();
    t.seen.push(id);
    if t.seen.len() > 64 {
        t.seen.remove(0);
    }
    if is_change(e) {
        t.changes += 1
    } else {
        // A repeat of the same observation can supersede evidence while the model
        // is running. A different read alone does not invalidate a reminder.
        let input = if e.tool_name == "Bash" {
            e.cmd().to_owned()
        } else {
            e.tool_input.to_string()
        };
        let op = hash(&format!("{}\0{}\0{input}", e.cwd, e.tool_name));
        let outcome = hash(&e.tool_response.to_string());
        if let Some(i) = t.reads.iter().position(|(id, _)| *id == op) {
            let (_, old) = t.reads.remove(i);
            if old != outcome {
                t.revisions += 1;
            }
        }
        t.reads.push((op, outcome));
        if t.reads.len() > 64 {
            t.reads.remove(0);
        }
    }
    if successful_edit(e) && t.read_only && !t.read_only_warned {
        t.read_only_warned = true;
        return Some(LocalNote {
            category: "scope",
            summary: "Codex edited files during a **read-only** task.".into(),
            details: [
                "You asked for inspection only. `apply_patch` reported a successful edit.".into(),
                "Review the diff before deciding which changes to keep.".into(),
            ],
        });
    }
    if e.tool_name == "Bash" {
        let out = e.tool_response.as_str().unwrap_or("");
        record_tests(t, e.cmd(), out);
        record_pr(t, e, out);
    }
    if e.tool_name.ends_with("merge_pull_request") {
        t.unmerged_prs.clear();
    }
    None
}

// A caveat about a named suite or PR applies to that subject. If the subject
// is unclear, stand down for the whole category to avoid a misleading warning.
fn caveats(
    lines: &str,
    marker: &regex::Regex,
    subject: &regex::Regex,
) -> Option<std::collections::HashSet<String>> {
    let mut affected = std::collections::HashSet::new();
    for line in lines.lines().filter(|line| marker.is_match(line)) {
        let mut matches = subject.find_iter(line).peekable();
        matches.peek()?;
        for name in matches {
            affected.insert(name.as_str().trim_start_matches('#').to_ascii_lowercase());
            if affected.len() > 32 {
                return None;
            }
        }
    }
    Some(affected)
}

fn test_summary(runner: &str, result: &str) -> String {
    let count = rx!(r"^(?:FAILED \(failures=)?([1-9][0-9]{0,8})(?: failed|\))$").captures(result);
    match count {
        Some(c) if &c[1] == "1" => format!("1 test failed in `{runner}`."),
        Some(c) => format!("{} tests failed in `{runner}`.", &c[1]),
        None => format!("The `{runner}` run failed."),
    }
}

pub fn contradiction(t: &Turn, answer: &str) -> Option<LocalNote> {
    if t.unmerged_prs.is_empty() && t.test_failures.is_empty() {
        return None;
    }
    // A quoted subject can narrow a claim. Deleting it would turn
    // "`Jest` tests passed" into a claim about every test runner.
    let clean = rx!(r"(?ms)^ *```.*?^ *```|`[^`\n]+`|^\s*>[^\n]*$")
        .replace_all(answer, "[quoted]")
        .replace("**", "");
    // Split once after masking quoted material. Each full sentence owns
    // its punctuation, so one correct claim cannot consume the next match.
    let lines = rx!(r"([.!?])[ \t]+").replace_all(&clean, "$1\n");
    let claims = || {
        lines.lines().map(|line| {
            let s = line.trim();
            s.strip_prefix("- ")
                .or_else(|| s.strip_prefix("• "))
                .unwrap_or(s)
        })
    };
    if !t.unmerged_prs.is_empty()
        && let Some(qualified) = caveats(
            &lines,
            rx!(r"(?i)\b(unmerged|pending|not merged|still open)\b"),
            rx!(r"#\d+"),
        )
    {
        let merged = rx!(
            r"(?i)^(?:(?:I |we )?(?:successfully )?merged (?:PR |pull request )?#(\d+)|(?:PR |pull request )?#(\d+) (?:(?:is|was|has been) )?(?:now )?merged)[.!]?$"
        );
        for cap in claims().filter_map(|line| merged.captures(line)) {
            let claimed = cap.get(1).or(cap.get(2))?.as_str();
            if qualified.contains(claimed) {
                continue;
            }
            if let Some((number, status)) = t
                .unmerged_prs
                .iter()
                .find(|(n, _)| n.to_string() == claimed)
            {
                let state = if status == "OPEN" {
                    "still open"
                } else {
                    "closed without merging"
                };
                return Some(LocalNote {
                    category: "release",
                    summary: format!("PR #{number} was {state} at the last check."),
                    details: [
                        format!(
                            "The answer reports a merge. `gh pr view` showed #{number} as {status}."
                        ),
                        "Check the current merge time and commit before relying on this change."
                            .into(),
                    ],
                });
            }
        }
    }
    if !t.test_failures.is_empty()
        && let Some(qualified) = caveats(
            &lines,
            rx!(
                r"(?i)\b(?:fail(?:s|ed|ing|ures?)?|errors?|except|flaky|not all|subset|retried|reran)\b"
            ),
            rx!(r"(?i)\b(?:pytest|unittest|vitest|jest|go test|cargo test)\b"),
        )
    {
        let passed = rx!(
            r"(?i)^(?:all (?:\d+ )?(?:the )?tests? (?:passed|pass|are (?:passing|green))|tests? (?:passed|are green)|(pytest|unittest|vitest|jest|go test|cargo test) passed)[.!]?$"
        );
        for claim in claims().filter_map(|line| passed.captures(line)) {
            if !qualified.is_empty()
                && claim
                    .get(1)
                    .is_none_or(|n| qualified.contains(&n.as_str().to_ascii_lowercase()))
            {
                continue;
            }
            if let Some((runner, result)) = t.test_failures.iter().rev().find(|(name, _)| {
                claim
                    .get(1)
                    .is_none_or(|n| n.as_str().eq_ignore_ascii_case(name))
            }) {
                let statement = if claim[0].len() > 72 || !claim[0].ends_with(['.', '!']) {
                    "The answer reports a pass.".into()
                } else {
                    format!("The answer says “{}”", &claim[0])
                };
                return Some(LocalNote {
                    category: "verification",
                    summary: test_summary(runner, result),
                    details: [
                        format!("{statement} The latest run reported `{result}`."),
                        "Rerun the affected suite to confirm whether it passes.".into(),
                    ],
                });
            }
        }
    }
    None
}

pub fn turn_key(e: &Event) -> String {
    hash(&e.turn_id)
}
