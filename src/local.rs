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

fn record_tests(t: &mut Turn, cmd: &str, out: &str) {
    if let Some(runner) = normalized_runner(cmd) {
        // There is at most one current failure per supported runner. Keep
        // insertion order so a general claim can cite the most recent failure.
        t.test_failures.retain(|(name, _)| name != runner);
        if let Some(summary) = failed(runner, out) {
            t.test_failures.push((runner.into(), summary));
        }
    } else {
        // A compound command may have rerun a suite. Its combined output
        // cannot reliably establish a failure for that suite.
        for runner in cmd
            .split([';', '&', '|', '\n'])
            .filter_map(|part| normalized_runner(part.split(['<', '>']).next()?))
        {
            t.test_failures.retain(|(name, _)| name != runner);
        }
    }
}

fn record_pr(t: &mut Turn, e: &Event, out: &str) {
    let cmd = e.cmd().trim();
    if !rx!(r"\bgh\s+(?:(?:-R|--repo)\s+\S+\s+)?pr\s+(?:view|merge|close|reopen)\b").is_match(cmd) {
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

pub fn record(t: &mut Turn, e: &Event) -> Option<String> {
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
        return Some("You asked for read-only work. A patch was applied. Check the diff before keeping the change.".into());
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

pub fn contradiction(t: &Turn, answer: &str) -> Option<(&'static str, String)> {
    let clean = rx!(r"(?ms)^ *```.*?^ *```|`[^`\n]+`|^>.*?$")
        .replace_all(answer, "")
        .replace("**", "");
    if !t.unmerged_prs.is_empty()
        && !rx!(r"(?i)\b(unmerged|pending|not merged|still open)\b").is_match(&clean)
    {
        for cap in rx!(r"(?im)(?:^|[.!?\n]\s*)(?:(?:I |we )?(?:successfully )?merged (?:PR |pull request )?#(\d+)|(?:PR |pull request )?#(\d+) (?:(?:is|was|has been) )?(?:now )?merged)(?:[.!](?:\s|$)|\s*$)").captures_iter(&clean){
            let claimed=cap.get(1).or(cap.get(2))?.as_str();
            if let Some((number,status))=t.unmerged_prs.iter().find(|(n,_)|n.to_string()==claimed) {
                return Some(("release",format!("The answer reports a merge. The latest gh pr view showed #{number} as {status}. Recheck the PR before relying on it.")))
            }
        }
    }
    if !t.test_failures.is_empty()
        && !rx!(
            r"(?i)\b(?:fail(?:s|ed|ing|ures?)?|errors?|except|flaky|not all|subset|retried|reran)\b"
        )
        .is_match(&clean)
    {
        for m in rx!(r"(?im)(?:^|[.!?\n]\s*|^[-•] )(?:all (?:\d+ )?(?:the )?tests? (?:passed|pass|are (?:passing|green))|tests? (?:passed|are green)|(pytest|unittest|vitest|jest|go test|cargo test) passed)(?:[.!](?:\s|$)|\s*$)").captures_iter(&clean){
            if let Some((runner,result))=t.test_failures.iter().rev().find(|(name,_)|
                m.get(1).is_none_or(|n|n.as_str().eq_ignore_ascii_case(name))) {
                return Some(("verification",format!("The answer says tests passed. The latest recognized {runner} run reported “{result}”. Check the rerun before relying on it.")))
            }
        }
    }
    None
}

pub fn turn_key(e: &Event) -> String {
    hash(&e.turn_id)
}
